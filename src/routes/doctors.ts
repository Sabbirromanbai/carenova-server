import { Router, Response } from "express";
import { Doctor, PUBLIC_DOCTOR_FILTER } from "../models/Doctor";
import { Department } from "../models/Department";
import { Slot, publicSlot } from "../models/Slot";
import { asyncHandler, fail, isObjectIdString, strParam, todayStr } from "../utils/helpers";
import { shapeDoctor, shapeDoctors } from "../utils/doctorShape";
import { Appointment } from "../models/Appointment";
import { Review } from "../models/Review";
import { config, sslcommerzEnabled, stripeEnabled } from "../config";
import { expireStalePending } from "../utils/expirePending";

const router = Router();

function escapeRegex(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

/**
 * GET /api/doctors?search=&department=&city=&minFee=&maxFee=
 *                  &sort=rating|feeAsc|feeDesc|experience&page=1&limit=9
 *
 * Technical Challenge 4: compound query + filtering + sorting + pagination
 * (skip/limit). Only verified + approved/active doctors are public.
 */
router.get(
  "/doctors",
  asyncHandler(async (req, res: Response) => {
    const search = strParam(req.query.search);
    const department = strParam(req.query.department, 80);
    const city = strParam(req.query.city, 80);
    const minFee = strParam(req.query.minFee, 20);
    const maxFee = strParam(req.query.maxFee, 20);
    const sort = strParam(req.query.sort, 30);
    const mode = strParam(req.query.mode, 20);
    const page = Math.min(1000, Math.max(1, Math.floor(Number(req.query.page)) || 1));
    const limit = Math.min(50, Math.max(1, Math.floor(Number(req.query.limit)) || 9)); // hard cap

    const filter: Record<string, unknown> = { ...PUBLIC_DOCTOR_FILTER };
    if (department) filter.department = department;
    if (city) filter.city = city;
    const fee: Record<string, number> = {};
    if (minFee !== undefined && minFee !== "" && !Number.isNaN(Number(minFee))) {
      fee.$gte = Number(minFee);
    }
    if (maxFee !== undefined && maxFee !== "" && !Number.isNaN(Number(maxFee))) {
      fee.$lte = Number(maxFee);
    }
    if (Object.keys(fee).length) filter.fee = fee;
    if (search && search.trim()) {
      const rx = new RegExp(escapeRegex(search.trim()), "i");
      filter.$or = [
        { name: rx },
        { specialty: rx },
        { department: rx },
        { clinic: rx },
        { city: rx },
      ];
    }

    const sortMap: Record<string, Record<string, 1 | -1>> = {
      rating: { rating: -1, reviews: -1 },
      feeAsc: { fee: 1 },
      feeDesc: { fee: -1 },
      experience: { experience: -1 },
    };
    const sortBy = sortMap[sort || "rating"] || sortMap.rating;
    if (mode === "Online" || mode === "In-Person") {
      const ids = await Slot.distinct("doctorId", {
        mode,
        status: "available",
        date: { $gte: todayStr() },
      });
      filter._id = { $in: ids };
    }

    const total = await Doctor.countDocuments(filter);
    const doctors = await Doctor.find(filter)
      .sort(sortBy)
      .skip((page - 1) * limit) // pagination: skip + limit
      .limit(limit);

    return res.json({
      doctors: await shapeDoctors(doctors),
      total,
      page,
      pages: Math.max(1, Math.ceil(total / limit)),
    });
  })
);

/** GET /api/doctors/:id -> { doctor } (public doctors only) */
router.get(
  "/doctors/:id",
  asyncHandler(async (req, res: Response) => {
    if (!isObjectIdString(req.params.id)) return fail(res, 404, "Doctor not found.");
    const doctor = await Doctor.findOne({ _id: req.params.id, ...PUBLIC_DOCTOR_FILTER });
    if (!doctor) return fail(res, 404, "Doctor not found.");
    return res.json({ doctor: await shapeDoctor(doctor) });
  })
);

/** GET /api/doctors/:id/slots -> upcoming slots only */
router.get(
  "/doctors/:id/slots",
  asyncHandler(async (req, res: Response) => {
    if (!isObjectIdString(req.params.id)) return fail(res, 404, "Doctor not found.");
    const doctor = await Doctor.findOne({ _id: req.params.id, ...PUBLIC_DOCTOR_FILTER });
    if (!doctor) return fail(res, 404, "Doctor not found.");
    await expireStalePending({ doctorId: doctor._id });
    const slots = await Slot.find({ doctorId: doctor._id, date: { $gte: todayStr() } }).sort({
      date: 1,
      startTime: 1,
    });
    return res.json({ slots: slots.map(publicSlot) });
  })
);

/** GET /api/departments -> departments with live public doctor counts */
router.get(
  "/departments",
  asyncHandler(async (_req, res: Response) => {
    const departments = await Department.find().sort({ name: 1 });
    const counts = await Doctor.aggregate([
      { $match: PUBLIC_DOCTOR_FILTER },
      { $group: { _id: "$department", count: { $sum: 1 } } },
    ]);
    const countMap = new Map(counts.map((c: any) => [c._id, c.count]));
    return res.json({
      departments: departments.map((d) => ({
        _id: d._id.toString(),
        name: d.name,
        description: d.description,
        icon: d.icon,
        doctorCount: countMap.get(d.name) || 0,
      })),
    });
  })
);

export default router;

/** GET /api/stats -> real platform counts for homepage trust metrics (no invented numbers) */
router.get("/stats", asyncHandler(async (_req, res: Response) => {
  const [verifiedDoctors, departments, completedConsultations, ratingAgg] = await Promise.all([
    Doctor.countDocuments(PUBLIC_DOCTOR_FILTER),
    Department.countDocuments(),
    Appointment.countDocuments({ status: "Completed" }),
    Review.aggregate([{ $group: { _id: null, avg: { $avg: "$rating" }, count: { $sum: 1 },
      satisfied: { $sum: { $cond: [{ $gte: ["$rating", 4] }, 1, 0] } } } }]),
  ]);
  const r = ratingAgg[0];
  return res.json({
    verifiedDoctors, departments, completedConsultations,
    averageRating: r ? Math.round(r.avg * 10) / 10 : null,
    reviewCount: r?.count || 0,
    satisfactionPercent: r?.count ? Math.round((r.satisfied / r.count) * 1000) / 10 : null,
  });
}));

/** GET /api/config/status -> which integrations are configured (booleans only, no secrets) */
router.get("/config/status", asyncHandler(async (_req, res: Response) => {
  return res.json({
    sslcommerz: sslcommerzEnabled,
    sslcommerzLive: config.sslcommerz.isLive,
    googleOAuth: Boolean(config.googleClientId),
    imgbb: Boolean(config.imgbbApiKey),
    gemini: Boolean(config.geminiApiKey),
    stripe: stripeEnabled,
    paymentMode: stripeEnabled ? "stripe" : sslcommerzEnabled ? "sslcommerz" : "demo-checkout",
  });
}));
