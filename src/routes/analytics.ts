import { Router, Response } from "express";
import mongoose from "mongoose";
import { Appointment } from "../models/Appointment";
import { Review } from "../models/Review";
import { Transaction } from "../models/Transaction";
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
    if (!doctor || !isVerifiedDoctor(doctor))
      return res.json({ totalRevenue:0,totalAppointments:0,completedAppointments:0,averageRating:0,monthlyVolume:[],statusBreakdown:[],profilePending:true });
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

    // 2) Monthly volume by appointment month; revenue by PAYMENT date
    // (Transaction.paidAt) so earnings land in the month money was received.
    const volumeRows = await Appointment.aggregate([
      { $match: { doctorId } },
      { $group: { _id: { $substr: ["$date", 0, 7] }, count: { $sum: 1 } } },
      { $project: { _id: 0, month: "$_id", count: 1 } },
    ]);
    const revenueRows = await Transaction.aggregate([
      { $match: { status: "Paid" } },
      { $lookup: { from: "appointments", localField: "appointmentId", foreignField: "_id", as: "appt" } },
      { $unwind: "$appt" },
      { $match: { "appt.doctorId": doctorId } },
      { $group: { _id: { $dateToString: { format: "%Y-%m", date: { $ifNull: ["$paidAt", "$createdAt"] } } },
          revenue: { $sum: "$amount" } } },
      { $project: { _id: 0, month: "$_id", revenue: 1 } },
    ]);
    const monthMap = new Map<string, { month: string; count: number; revenue: number }>();
    for (const v of volumeRows) monthMap.set(v.month, { month: v.month, count: v.count, revenue: 0 });
    for (const r of revenueRows) {
      const row = monthMap.get(r.month) || { month: r.month, count: 0, revenue: 0 };
      row.revenue = r.revenue; monthMap.set(r.month, row);
    }
    const monthlyVolume = [...monthMap.values()].sort((a, b) => a.month.localeCompare(b.month));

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
