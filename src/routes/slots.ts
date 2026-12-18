import { Router, Response } from "express";
import { Slot, publicSlot } from "../models/Slot";
import { AuthRequest, requireAuth } from "../middleware/auth";
import { asyncHandler, fail, timeToMinutes, todayStr } from "../utils/helpers";
import { findDoctorByUser, isVerifiedDoctor } from "../utils/doctorShape";
import { withLock } from "../utils/lock";

const router = Router();

// All slot management is operator-only; doctor identity comes from the token.
router.use(requireAuth("operator"));

async function myDoctor(req: AuthRequest, res: Response, requireVerified = false) {
  const doctor = await findDoctorByUser(req.user!._id.toString());
  if (!doctor) {
    fail(res, 404, "Doctor profile not found for this account.");
    return null;
  }
  if (requireVerified && !isVerifiedDoctor(doctor)) {
    fail(
      res,
      403,
      "Your doctor profile must be verified and approved before managing slots."
    );
    return null;
  }
  return doctor;
}

function validateSlotInput(body: any): string | null {
  const { date, startTime, endTime, fee, mode } = body || {};
  if (!date || !/^\d{4}-\d{2}-\d{2}$/.test(date)) return "A valid date (YYYY-MM-DD) is required.";
  const parsed = new Date(`${date}T00:00:00Z`);
  if (Number.isNaN(parsed.getTime()) || parsed.toISOString().slice(0, 10) !== date) {
    return "A valid calendar date is required.";
  }
  if (date < todayStr()) return "Slot date cannot be in the past.";
  const start = timeToMinutes(startTime);
  const end = timeToMinutes(endTime);
  if (start === null || end === null) return "Valid startTime and endTime (HH:MM) are required.";
  if (end <= start) return "endTime must be after startTime.";
  if (fee === undefined || fee === null || Number.isNaN(Number(fee)) || Number(fee) <= 0) {
    return "Please set a valid consultation fee (more than ৳0).";
  }
  if (Number(fee) > 100000) return "Consultation fee looks too large — please check it.";
  if (mode !== undefined && mode !== "Online" && mode !== "In-Person") {
    return "Mode must be 'Online' or 'In-Person'.";
  }
  return null;
}

/**
 * Technical Challenge 2 (part 1): slot collision prevention.
 * Same doctor + same date + overlapping time window -> 409 clean error.
 */
async function hasCollision(
  doctorId: string,
  date: string,
  startTime: string,
  endTime: string,
  excludeSlotId?: string
): Promise<boolean> {
  const start = timeToMinutes(startTime)!;
  const end = timeToMinutes(endTime)!;
  const sameDay = await Slot.find({ doctorId, date });
  return sameDay.some((s) => {
    if (excludeSlotId && s._id.toString() === excludeSlotId) return false;
    const sStart = timeToMinutes(s.startTime)!;
    const sEnd = timeToMinutes(s.endTime)!;
    return start < sEnd && sStart < end; // time-window overlap
  });
}

/** POST /api/slots { date, startTime, endTime, fee, mode } */
router.post(
  "/",
  asyncHandler(async (req: AuthRequest, res: Response) => {
    const doctor = await myDoctor(req, res, true);
    if (!doctor) return;
    const error = validateSlotInput(req.body);
    if (error) return fail(res, 400, error);
    const { date, startTime, endTime, fee, mode } = req.body;

    // Serialized per doctor+date: concurrent overlapping creates cannot
    // both pass the collision check (read-then-create race).
    return withLock(`slot:${doctor._id}:${date}`, async () => {
      if (await hasCollision(doctor._id.toString(), date, startTime, endTime)) {
        return fail(res, 409, "Slot collision: you already have a slot overlapping this time on that date.");
      }
      try {
        const slot = await Slot.create({
          doctorId: doctor._id, date, startTime, endTime,
          fee: Number(fee), mode: mode || "Online", status: "available",
        });
        return res.status(201).json({ slot: publicSlot(slot) });
      } catch (err: any) {
        if (err?.code === 11000) return fail(res, 409, "Slot collision: a slot already starts at this time on that date.");
        throw err;
      }
    });
  })
);

/** GET /api/slots/mine */
router.get(
  "/mine",
  asyncHandler(async (req: AuthRequest, res: Response) => {
    const doctor = await myDoctor(req, res);
    if (!doctor) return;
    const slots = await Slot.find({ doctorId: doctor._id }).sort({ date: 1, startTime: 1 });
    return res.json({ slots: slots.map(publicSlot) });
  })
);

/** PATCH /api/slots/:id */
router.patch(
  "/:id",
  asyncHandler(async (req: AuthRequest, res: Response) => {
    const doctor = await myDoctor(req, res, true);
    if (!doctor) return;
    const slot = await Slot.findOne({ _id: req.params.id, doctorId: doctor._id });
    if (!slot) return fail(res, 404, "Slot not found.");
    if (slot.status === "booked") {
      return fail(res, 409, "A booked slot cannot be edited. Cancel the appointment first.");
    }
    const merged = {
      date: req.body?.date ?? slot.date,
      startTime: req.body?.startTime ?? slot.startTime,
      endTime: req.body?.endTime ?? slot.endTime,
      fee: req.body?.fee ?? slot.fee,
      mode: req.body?.mode ?? slot.mode,
    };
    const error = validateSlotInput(merged);
    if (error) return fail(res, 400, error);
    return withLock(`slot:${doctor._id}:${merged.date}`, async () => {
      if (await hasCollision(doctor._id.toString(), merged.date, merged.startTime, merged.endTime, slot._id.toString())) {
        return fail(res, 409, "Slot collision: you already have a slot overlapping this time on that date.");
      }
      Object.assign(slot, { ...merged, fee: Number(merged.fee) });
      try { await slot.save(); } catch (err: any) {
        if (err?.code === 11000) return fail(res, 409, "Slot collision: a slot already starts at this time on that date.");
        throw err;
      }
      return res.json({ slot: publicSlot(slot) });
    });
  })
);

/** DELETE /api/slots/:id */
router.delete(
  "/:id",
  asyncHandler(async (req: AuthRequest, res: Response) => {
    const doctor = await myDoctor(req, res, true);
    if (!doctor) return;
    const slot = await Slot.findOne({ _id: req.params.id, doctorId: doctor._id });
    if (!slot) return fail(res, 404, "Slot not found.");
    if (slot.status === "booked") {
      return fail(res, 409, "A booked slot cannot be deleted. Cancel the appointment first.");
    }
    await slot.deleteOne();
    return res.json({ message: "Slot deleted successfully." });
  })
);

export default router;
