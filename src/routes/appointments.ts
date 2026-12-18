import { Router, Response } from "express";
import { Appointment, publicAppointment } from "../models/Appointment";
import { Doctor, PUBLIC_DOCTOR_FILTER } from "../models/Doctor";
import { Slot } from "../models/Slot";
import { AuthRequest, requireAuth } from "../middleware/auth";
import { asyncHandler, fail, isObjectIdString, makeBookingRef, timeToMinutes, todayStr } from "../utils/helpers";
import { withLock } from "../utils/lock";
import { expireStalePending } from "../utils/expirePending";
import { findDoctorByUser, isVerifiedDoctor } from "../utils/doctorShape";

const router = Router();

/**
 * POST /api/appointments { doctorId, slotId, symptoms?, history? } (patient only)
 *
 * Technical Challenge 2 (part 2): double-booking prevention.
 * The slot is claimed atomically (findOneAndUpdate on status='available'),
 * so two patients racing for the same slot can never both succeed —
 * the loser gets a clean 409.
 */
router.post(
  "/",
  requireAuth("patient"),
  asyncHandler(async (req: AuthRequest, res: Response) => {
    const { doctorId, slotId, symptoms, history } = req.body || {};
    if (!isObjectIdString(doctorId) || !isObjectIdString(slotId))
      return fail(res, 400, "Valid doctorId and slotId are required.");
    if (typeof symptoms !== "string" || !symptoms.trim() || symptoms.length > 2000) {
      return fail(res, 400, "Please briefly describe your symptoms for the doctor.");
    }

    // Only verified, approved doctors can be booked (never pending/suspended).
    const doctor = await Doctor.findOne({ _id: doctorId, ...PUBLIC_DOCTOR_FILTER });
    if (!doctor) return fail(res, 404, "Doctor not found.");

    const slot = await Slot.findById(slotId);
    if (!slot) return fail(res, 404, "Slot not found.");
    if (slot.doctorId.toString() !== doctor._id.toString()) {
      return fail(res, 400, "This slot does not belong to the selected doctor.");
    }
    if (slot.date < todayStr()) {
      return fail(res, 409, "This slot is in the past. Please choose an upcoming slot.");
    }

    return withLock(`book:${doctor._id}:${slot.date}`, async () => {
    await expireStalePending({ doctorId: doctor._id, date: slot.date });
    // Final overlap guard across ALL slots: no live appointment for this
    // doctor+date may overlap the requested time window.
    const start = timeToMinutes(slot.startTime)!;
    const end = timeToMinutes(slot.endTime)!;
    const sameDay = await Appointment.find({
      doctorId: doctor._id, date: slot.date,
      status: { $in: ["Pending", "Confirmed", "In-Progress"] },
    }).select("startTime endTime slotId");
    const overlap = sameDay.some((a) => start < timeToMinutes(a.endTime)! && timeToMinutes(a.startTime)! < end);
    if (overlap) {
      return fail(res, 409, "This time overlaps an existing appointment for this doctor. Please choose another slot.");
    }
    // Atomic claim: only succeeds while the slot is still available.
    const claimed = await Slot.findOneAndUpdate(
      { _id: slot._id, status: "available" },
      { $set: { status: "booked" } },
      { new: true }
    );
    if (!claimed) {
      return fail(
        res,
        409,
        "This slot has already been booked by another patient. Please choose another slot."
      );
    }

    // Extra guard: no other live appointment may exist for this slot.
    const clash = await Appointment.findOne({
      slotId: slot._id,
      status: { $in: ["Pending", "Confirmed", "In-Progress"] },
    });
    if (clash) {
      await Slot.updateOne({ _id: slot._id }, { $set: { status: "available" } });
      return fail(
        res,
        409,
        "This slot already has a confirmed appointment. Please choose another slot."
      );
    }

    let bookingRef = makeBookingRef();
    while (await Appointment.exists({ bookingRef })) bookingRef = makeBookingRef();

    let appointment;
    try {
      appointment = await Appointment.create({
      bookingRef,
      patientId: req.user!._id,
      patientName: req.user!.name,
      doctorId: doctor._id,
      doctorName: doctor.name,
      department: doctor.department,
      slotId: slot._id,
      date: slot.date,
      startTime: slot.startTime,
      endTime: slot.endTime,
      mode: slot.mode,
      fee: slot.fee,
      status: "Pending",
      paymentStatus: "Unpaid",
      symptoms: symptoms.trim(),
      history: typeof history === "string" ? history.slice(0, 2000) : "",
      });
    } catch (err) {
      // Release the claimed slot if appointment creation fails.
      await Slot.updateOne({ _id: slot._id }, { $set: { status: "available" } });
      throw err;
    }
    return res.status(201).json({ appointment: publicAppointment(appointment) });
    });
  })
);

/** GET /api/appointments/mine (patient) — includes doctor clinic via populate */
router.get(
  "/mine",
  requireAuth("patient"),
  asyncHandler(async (req: AuthRequest, res: Response) => {
    const appointments = await Appointment.find({ patientId: req.user!._id })
      .sort({ createdAt: -1 })
      .populate("doctorId", "name department clinic city image");
    return res.json({
      appointments: appointments.map((a) => {
        const base = publicAppointment(a);
        const doc: any = a.doctorId;
        return {
          ...base,
          doctorId: doc?._id?.toString() || base.doctorId,
          clinic: doc?.clinic || "",
          city: doc?.city || "",
          doctorImage: doc?.image || "",
        };
      }),
    });
  })
);

/** PATCH /api/appointments/:id/cancel (patient, own, Pending only) — frees the slot */
router.patch(
  "/:id/cancel",
  requireAuth("patient"),
  asyncHandler(async (req: AuthRequest, res: Response) => {
    const appointment = await Appointment.findOne({
      _id: req.params.id,
      patientId: req.user!._id,
    });
    if (!appointment) return fail(res, 404, "Appointment not found.");
    if (appointment.status !== "Pending") {
      return fail(
        res,
        409,
        `Only a Pending appointment can be cancelled (current status: ${appointment.status}).`
      );
    }
    appointment.status = "Cancelled";
    await appointment.save();
    await Slot.updateOne({ _id: appointment.slotId }, { $set: { status: "available" } });
    return res.json({ appointment: publicAppointment(appointment) });
  })
);

/** GET /api/appointments/queue (operator) — own patients with symptoms/history */
router.get(
  "/queue",
  requireAuth("operator"),
  asyncHandler(async (req: AuthRequest, res: Response) => {
    const doctor = await findDoctorByUser(req.user!._id.toString());
    if (!doctor) return fail(res, 404, "Doctor profile not found for this account.");
    if (!isVerifiedDoctor(doctor))
      return fail(res, 403, "Your doctor profile is not verified/active yet.");
    const appointments = await Appointment.find({ doctorId: doctor._id }).sort({
      date: 1,
      startTime: 1,
    });
    return res.json({ appointments: appointments.map(publicAppointment) });
  })
);

/** PATCH /api/appointments/:id/status { status } (operator) */
router.patch(
  "/:id/status",
  requireAuth("operator"),
  asyncHandler(async (req: AuthRequest, res: Response) => {
    const { status } = req.body || {};
    const allowed = ["Confirmed", "In-Progress", "Completed", "Cancelled"];
    if (!allowed.includes(status)) {
      return fail(res, 400, `Status must be one of: ${allowed.join(", ")}.`);
    }
    const doctor = await findDoctorByUser(req.user!._id.toString());
    if (!doctor) return fail(res, 404, "Doctor profile not found for this account.");
    if (!isVerifiedDoctor(doctor))
      return fail(res, 403, "Your doctor profile is not verified/active yet.");
    if (!isObjectIdString(req.params.id)) return fail(res, 400, "Invalid appointment id.");
    const appointment = await Appointment.findOne({
      _id: req.params.id,
      doctorId: doctor._id,
    });
    if (!appointment) return fail(res, 404, "Appointment not found in your queue.");
    const transitions: Record<string, string[]> = {
      Pending: ["Confirmed", "Cancelled"],
      Confirmed: ["In-Progress", "Cancelled"],
      "In-Progress": ["Completed", "Cancelled"],
      Completed: [],
      Cancelled: [],
    };
    if (!transitions[appointment.status]?.includes(status)) {
      return fail(
        res,
        409,
        `Cannot move appointment from ${appointment.status} to ${status}.`
      );
    }
    if (status === "Confirmed" && appointment.paymentStatus !== "Paid") {
      return fail(res, 409, "Only a paid appointment can be confirmed.");
    }
    appointment.status = status;
    await appointment.save();
    if (status === "Cancelled") {
      await Slot.updateOne({ _id: appointment.slotId }, { $set: { status: "available" } });
    }
    return res.json({ appointment: publicAppointment(appointment) });
  })
);

/** POST /api/appointments/:id/prescription { diagnosis, medicines, notes } (operator) */
router.post(
  "/:id/prescription",
  requireAuth("operator"),
  asyncHandler(async (req: AuthRequest, res: Response) => {
    const { diagnosis, medicines, notes } = req.body || {};
    if (
      [diagnosis, medicines, notes].some(
        (v) => v !== undefined && (typeof v !== "string" || v.length > 3000)
      )
    ) {
      return fail(res, 400, "Prescription fields must be text (max 3000 characters).");
    }
    if (!diagnosis && !medicines) {
      return fail(res, 400, "Diagnosis or medicines are required for a prescription.");
    }
    const doctor = await findDoctorByUser(req.user!._id.toString());
    if (!doctor) return fail(res, 404, "Doctor profile not found for this account.");
    if (!isVerifiedDoctor(doctor))
      return fail(res, 403, "Your doctor profile is not verified/active yet.");
    if (!isObjectIdString(req.params.id)) return fail(res, 400, "Invalid appointment id.");
    const appointment = await Appointment.findOne({
      _id: req.params.id,
      doctorId: doctor._id,
    });
    if (!appointment) return fail(res, 404, "Appointment not found in your queue.");
    if (!["In-Progress", "Completed"].includes(appointment.status)) {
      return fail(
        res,
        409,
        "Prescription can be written during or after the consultation (In-Progress/Completed)."
      );
    }
    appointment.prescription = {
      diagnosis: diagnosis || "",
      medicines: medicines || "",
      notes: notes || "",
      createdAt: new Date(),
    } as any;
    await appointment.save();
    return res.json({ appointment: publicAppointment(appointment) });
  })
);

/** PATCH /api/appointments/:id/attendance { attendance } (operator) */
router.patch(
  "/:id/attendance",
  requireAuth("operator"),
  asyncHandler(async (req: AuthRequest, res: Response) => {
    const { attendance } = req.body || {};
    if (!["Present", "Absent", ""].includes(attendance)) {
      return fail(res, 400, "Attendance must be Present or Absent.");
    }
    const doctor = await findDoctorByUser(req.user!._id.toString());
    if (!doctor) return fail(res, 404, "Doctor profile not found for this account.");
    if (!isVerifiedDoctor(doctor))
      return fail(res, 403, "Your doctor profile is not verified/active yet.");
    if (!isObjectIdString(req.params.id)) return fail(res, 400, "Invalid appointment id.");
    const appointment = await Appointment.findOneAndUpdate(
      { _id: req.params.id, doctorId: doctor._id },
      { $set: { attendance } },
      { new: true }
    );
    if (!appointment) return fail(res, 404, "Appointment not found in your queue.");
    return res.json({ appointment: publicAppointment(appointment) });
  })
);

export default router;
