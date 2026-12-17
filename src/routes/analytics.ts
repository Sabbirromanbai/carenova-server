import { Router, Response } from "express";
import mongoose from "mongoose";
import { Appointment } from "../models/Appointment";
import { Review } from "../models/Review";
import { AuthRequest, requireAuth } from "../middleware/auth";
import { asyncHandler, fail } from "../utils/helpers";
import { findDoctorByUser, isVerifiedDoctor } from "../utils/doctorShape";

const router = Router();

/**
 * GET /api/analytics/operator (operator only)
 *
 * Technical Challenge 1: MongoDB aggregation pipeline with
 * $match / $group / $project / $sort — total revenue, monthly
 * appointment volume, status breakdown and average rating.
 */
router.get(
  "/operator",
  requireAuth("operator"),
  asyncHandler(async (req: AuthRequest, res: Response) => {
    const doctor = await findDoctorByUser(req.user!._id.toString());
    if (!doctor) return fail(res, 404, "Doctor profile not found for this account.");
    if (!isVerifiedDoctor(doctor))
      return fail(res, 403, "Your doctor profile is not verified/active yet.");
    const doctorId = new mongoose.Types.ObjectId(doctor._id.toString());

    // 1) Headline totals: revenue counts Paid appointments only.
    const [totals] = await Appointment.aggregate([
      { $match: { doctorId } },
      {
        $group: {
          _id: null,
          totalAppointments: { $sum: 1 },
          completedAppointments: {
            $sum: { $cond: [{ $eq: ["$status", "Completed"] }, 1, 0] },
          },
          totalRevenue: {
            $sum: { $cond: [{ $eq: ["$paymentStatus", "Paid"] }, "$fee", 0] },
          },
        },
      },
      {
        $project: {
          _id: 0,
          totalAppointments: 1,
          completedAppointments: 1,
          totalRevenue: 1,
        },
      },
    ]);

    // 2) Monthly volume + revenue (grouped by appointment month).
    const monthlyVolume = await Appointment.aggregate([
      { $match: { doctorId } },
      {
        $group: {
          _id: { $substr: ["$date", 0, 7] }, // "YYYY-MM" from the slot date
          count: { $sum: 1 },
          revenue: {
            $sum: { $cond: [{ $eq: ["$paymentStatus", "Paid"] }, "$fee", 0] },
          },
        },
      },
      { $project: { _id: 0, month: "$_id", count: 1, revenue: 1 } },
      { $sort: { month: 1 } },
    ]);

    // 3) Status breakdown for the queue chart.
    const statusRows = await Appointment.aggregate([
      { $match: { doctorId } },
      { $group: { _id: "$status", count: { $sum: 1 } } },
      { $project: { _id: 0, status: "$_id", count: 1 } },
    ]);
    const statusBreakdown: Record<string, number> = {
      Pending: 0,
      Confirmed: 0,
      "In-Progress": 0,
      Completed: 0,
      Cancelled: 0,
    };
    for (const row of statusRows) statusBreakdown[row.status] = row.count;

    // 4) Average patient rating from reviews (falls back to profile rating).
    const [ratingAgg] = await Review.aggregate([
      { $match: { doctorId } },
      { $group: { _id: null, averageRating: { $avg: "$rating" }, reviewCount: { $sum: 1 } } },
      { $project: { _id: 0, averageRating: { $round: ["$averageRating", 2] }, reviewCount: 1 } },
    ]);

    return res.json({
      totalRevenue: totals?.totalRevenue || 0,
      totalAppointments: totals?.totalAppointments || 0,
      completedAppointments: totals?.completedAppointments || 0,
      averageRating: ratingAgg?.averageRating ?? doctor.rating,
      monthlyVolume,
      statusBreakdown,
    });
  })
);

export default router;
