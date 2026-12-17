import { Router, Response } from "express";
import { Doctor, PUBLIC_DOCTOR_FILTER } from "../models/Doctor";
import { Wishlist } from "../models/Wishlist";
import { SupportTicket } from "../models/SupportTicket";
import { Review } from "../models/Review";
import { AuthRequest, requireAuth } from "../middleware/auth";
import { Appointment } from "../models/Appointment";
import { rateLimit } from "../middleware/rateLimit";
import { asyncHandler, fail, isObjectIdString, isValidEmail } from "../utils/helpers";
import { shapeDoctors } from "../utils/doctorShape";

const router = Router();

/* ---------------- Saved Specialists / Wishlist (patient) ---------------- */

/** GET /api/wishlist -> { doctors } */
router.get(
  "/wishlist",
  requireAuth("patient"),
  asyncHandler(async (req: AuthRequest, res: Response) => {
    const items = await Wishlist.find({ patientId: req.user!._id }).sort({ createdAt: -1 });
    const doctors = await Doctor.find({
      _id: { $in: items.map((i) => i.doctorId) },
      ...PUBLIC_DOCTOR_FILTER,
    });
    const order = new Map(items.map((i, idx) => [i.doctorId.toString(), idx]));
    doctors.sort(
      (a, b) => (order.get(a._id.toString()) ?? 0) - (order.get(b._id.toString()) ?? 0)
    );
    return res.json({ doctors: await shapeDoctors(doctors) });
  })
);

/** POST /api/wishlist/:doctorId */
router.post(
  "/wishlist/:doctorId",
  requireAuth("patient"),
  asyncHandler(async (req: AuthRequest, res: Response) => {
    const doctor = await Doctor.findOne({
      _id: req.params.doctorId,
      ...PUBLIC_DOCTOR_FILTER,
    });
    if (!doctor) return fail(res, 404, "Doctor not found.");
    await Wishlist.updateOne(
      { patientId: req.user!._id, doctorId: doctor._id },
      { $setOnInsert: { patientId: req.user!._id, doctorId: doctor._id } },
      { upsert: true }
    );
    return res.status(201).json({ message: "Specialist saved to your wishlist." });
  })
);

/** DELETE /api/wishlist/:doctorId */
router.delete(
  "/wishlist/:doctorId",
  requireAuth("patient"),
  asyncHandler(async (req: AuthRequest, res: Response) => {
    await Wishlist.deleteOne({ patientId: req.user!._id, doctorId: req.params.doctorId });
    return res.json({ message: "Specialist removed from your wishlist." });
  })
);

/* ---------------- Support tickets (public contact form) ---------------- */

/** POST /api/support { name, email, subject, message } -> 201 ticket */
router.post(
  "/support",
  rateLimit({ windowMs: 60 * 60 * 1000, max: 10, message: "Too many support messages. Please try again later." }),
  asyncHandler(async (req, res: Response) => {
    const { name, email, subject, message } = req.body || {};
    if (!name || !String(name).trim()) return fail(res, 400, "Name is required.");
    if (!isValidEmail(email)) return fail(res, 400, "A valid email is required.");
    if (!subject || !String(subject).trim()) return fail(res, 400, "Subject is required.");
    if (!message || typeof message !== "string" || !message.trim() || message.length > 3000)
      return fail(res, 400, "Message is required (max 3000 characters).");
    if (String(name).length > 100 || String(subject).length > 200)
      return fail(res, 400, "Name or subject is too long.");
    const ticket = await SupportTicket.create({
      name: String(name).trim(),
      email,
      subject: String(subject).trim(),
      message: String(message).trim(),
    });
    return res.status(201).json({
      ticket: {
        _id: ticket._id.toString(),
        name: ticket.name,
        email: ticket.email,
        subject: ticket.subject,
        message: ticket.message,
        status: ticket.status,
        createdAt: ticket.createdAt,
      },
    });
  })
);

/* ---------------- Reviews (patient) ---------------- */

/** POST /api/reviews { doctorId, rating, comment } — updates doctor rating/reviews */
router.post(
  "/reviews",
  requireAuth("patient"),
  asyncHandler(async (req: AuthRequest, res: Response) => {
    const { doctorId, rating, comment } = req.body || {};
    if (!isObjectIdString(doctorId)) return fail(res, 400, "A valid doctorId is required.");
    const value = Number(rating);
    if (Number.isNaN(value) || !Number.isInteger(value) || value < 1 || value > 5) {
      return fail(res, 400, "Rating must be a whole number between 1 and 5.");
    }
    if (!comment || typeof comment !== "string" || !comment.trim() || comment.length > 1000) {
      return fail(res, 400, "Please write a short review first (max 1000 characters).");
    }
    const doctor = await Doctor.findOne({ _id: doctorId, ...PUBLIC_DOCTOR_FILTER });
    if (!doctor) return fail(res, 404, "Doctor not found.");
    const completed = await Appointment.exists({
      patientId: req.user!._id,
      doctorId: doctor._id,
      status: "Completed",
    });
    if (!completed) {
      return fail(
        res,
        403,
        "You can review a specialist after a completed consultation with them."
      );
    }
    const already = await Review.exists({ patientId: req.user!._id, doctorId: doctor._id });
    if (already) return fail(res, 409, "You have already reviewed this specialist.");

    const review = await Review.create({
      doctorId: doctor._id,
      patientId: req.user!._id,
      patientName: req.user!.name,
      rating: value,
      comment: String(comment).trim(),
    });

    // Recompute the doctor's public rating from all stored reviews,
    // blended with the seeded historical review count.
    const [agg] = await Review.aggregate([
      { $match: { doctorId: doctor._id } },
      { $group: { _id: null, avg: { $avg: "$rating" }, count: { $sum: 1 } } },
    ]);
    const seededCount = Math.max(0, doctor.reviews - ((agg?.count || 1) - 1));
    const totalCount = seededCount + (agg?.count || 0);
    const blended =
      totalCount > 0
        ? (doctor.rating * seededCount + (agg?.avg || value) * (agg?.count || 0)) / totalCount
        : value;
    doctor.rating = Math.round(blended * 10) / 10;
    doctor.reviews = totalCount;
    await doctor.save();

    return res.status(201).json({
      review: {
        _id: review._id.toString(),
        doctorId: doctor._id.toString(),
        patientName: review.patientName,
        rating: review.rating,
        comment: review.comment,
        createdAt: review.createdAt,
      },
      doctorRating: doctor.rating,
      doctorReviews: doctor.reviews,
    });
  })
);

export default router;
