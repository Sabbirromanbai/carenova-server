import { Router, Response } from "express";
import { User, publicUser } from "../models/User";
import { Doctor, publicDoctor } from "../models/Doctor";
import { Department } from "../models/Department";
import { Appointment, publicAppointment } from "../models/Appointment";
import { Transaction, publicTransaction } from "../models/Transaction";
import { AuthRequest, requireAuth } from "../middleware/auth";
import { asyncHandler, fail } from "../utils/helpers";

const router = Router();

// Every /api/admin/* route is admin-only (401 no token, 403 wrong role).
router.use(requireAuth("admin"));

function paging(req: any) {
  const page = Math.max(1, Number(req.query.page) || 1);
  const limit = Math.min(100, Math.max(1, Number(req.query.limit) || 10));
  return { page, limit, skip: (page - 1) * limit };
}

/** GET /api/admin/analytics — global overview */
router.get(
  "/analytics",
  asyncHandler(async (_req, res: Response) => {
    const [revenueAgg] = await Transaction.aggregate([
      { $match: { status: "Paid" } },
      { $group: { _id: null, totalRevenue: { $sum: "$amount" } } },
      { $project: { _id: 0, totalRevenue: 1 } },
    ]);
    const [totalUsers, totalDoctors, totalAppointments, activeAppointments] =
      await Promise.all([
        User.countDocuments(),
        Doctor.countDocuments(),
        Appointment.countDocuments(),
        Appointment.countDocuments({
          status: { $in: ["Pending", "Confirmed", "In-Progress"] },
        }),
      ]);
    const topSpecialties = await Appointment.aggregate([
      { $match: { status: { $ne: "Cancelled" } } },
      { $group: { _id: "$department", count: { $sum: 1 }, revenue: { $sum: "$fee" } } },
      { $project: { _id: 0, department: "$_id", count: 1, revenue: 1 } },
      { $sort: { count: -1 } },
      { $limit: 6 },
    ]);
    const monthlyRevenue = await Transaction.aggregate([
      { $match: { status: "Paid" } },
      {
        $group: {
          _id: { $dateToString: { format: "%Y-%m", date: "$createdAt" } },
          revenue: { $sum: "$amount" },
          count: { $sum: 1 },
        },
      },
      { $project: { _id: 0, month: "$_id", revenue: 1, count: 1 } },
      { $sort: { month: 1 } },
    ]);
    return res.json({
      totalRevenue: revenueAgg?.totalRevenue || 0,
      totalUsers,
      totalDoctors,
      totalAppointments,
      activeAppointments,
      topSpecialties,
      monthlyRevenue,
    });
  })
);

/** GET /api/admin/users?page&limit&search&role */
router.get(
  "/users",
  asyncHandler(async (req, res: Response) => {
    const { page, limit, skip } = paging(req);
    const filter: Record<string, unknown> = {};
    if (req.query.role) filter.role = req.query.role;
    if (req.query.search) {
      const rx = new RegExp(String(req.query.search).replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), "i");
      filter.$or = [{ name: rx }, { email: rx }];
    }
    const total = await User.countDocuments(filter);
    const users = await User.find(filter).sort({ createdAt: -1 }).skip(skip).limit(limit);
    return res.json({
      users: users.map(publicUser),
      total,
      page,
      pages: Math.max(1, Math.ceil(total / limit)),
    });
  })
);

/** PATCH /api/admin/users/:id { role?, status? } */
router.patch(
  "/users/:id",
  asyncHandler(async (req: AuthRequest, res: Response) => {
    const { role, status } = req.body || {};
    if (role === undefined && status === undefined) {
      return fail(res, 400, "Nothing to update — send a role or a status.");
    }
    if (req.user && req.user._id.toString() === req.params.id) {
      return fail(res, 403, "You cannot change your own role or suspend your own account.");
    }
    const user = await User.findById(req.params.id);
    if (!user) return fail(res, 404, "User not found.");
    if (role !== undefined) {
      if (!["admin", "operator", "patient"].includes(role)) {
        return fail(res, 400, "Role must be 'admin', 'operator' or 'patient'.");
      }
      user.role = role;
    }
    if (status !== undefined) {
      if (!["active", "suspended"].includes(status)) {
        return fail(res, 400, "Status must be 'active' or 'suspended'.");
      }
      user.status = status;
    }
    await user.save();
    return res.json({ user: publicUser(user) });
  })
);

/** GET /api/admin/doctors?status=pending|all — includes BMDC/license fields */
router.get(
  "/doctors",
  asyncHandler(async (req, res: Response) => {
    const status = String(req.query.status || "all");
    const filter: Record<string, unknown> =
      status === "all" ? {} : { status };
    const doctors = await Doctor.find(filter).sort({ createdAt: -1 });
    return res.json({
      doctors: doctors.map((d) => ({
        ...publicDoctor(d, null),
        status: d.status,
        license: d.bmdc,
        createdAt: d.createdAt,
      })),
    });
  })
);

/** PATCH /api/admin/doctors/:id/verify { verified, status? } */
router.patch(
  "/doctors/:id/verify",
  asyncHandler(async (req, res: Response) => {
    const { verified, status } = req.body || {};
    if (typeof verified !== "boolean" && status === undefined) {
      return fail(res, 400, "Nothing to update — send verified or a status.");
    }
    const doctor = await Doctor.findById(req.params.id);
    if (!doctor) return fail(res, 404, "Doctor not found.");
    if (typeof verified === "boolean") doctor.verified = verified;
    if (status !== undefined) {
      if (!["approved", "rejected", "suspended", "active", "pending"].includes(status)) {
        return fail(res, 400, "Invalid doctor status.");
      }
      doctor.status = status;
      if (status === "approved" || status === "active") doctor.verified = true;
      if (status === "rejected" || status === "suspended") doctor.verified = false;
    } else if (typeof verified === "boolean") {
      // Verification toggle alone also moves pending doctors to approved.
      doctor.status = verified ? "approved" : "suspended";
    }
    await doctor.save();
    return res.json({
      doctor: { ...publicDoctor(doctor, null), status: doctor.status, license: doctor.bmdc },
    });
  })
);

/** POST /api/admin/departments { name, description, icon } */
router.post(
  "/departments",
  asyncHandler(async (req, res: Response) => {
    const { name, description, icon } = req.body || {};
    if (!name || !String(name).trim()) return fail(res, 400, "Department name is required.");
    const exists = await Department.findOne({ name: String(name).trim() });
    if (exists) return fail(res, 409, "A department with this name already exists.");
    const department = await Department.create({
      name: String(name).trim(),
      description: description || "",
      icon: icon || "Stethoscope",
    });
    return res.status(201).json({
      department: {
        _id: department._id.toString(),
        name: department.name,
        description: department.description,
        icon: department.icon,
        doctorCount: 0,
      },
    });
  })
);

/** PATCH /api/admin/departments/:id */
router.patch(
  "/departments/:id",
  asyncHandler(async (req, res: Response) => {
    const department = await Department.findById(req.params.id);
    if (!department) return fail(res, 404, "Department not found.");
    const { name, description, icon } = req.body || {};
    if (typeof name === "string" && name.trim()) department.name = name.trim();
    if (typeof description === "string") department.description = description;
    if (typeof icon === "string") department.icon = icon;
    await department.save();
    return res.json({
      department: {
        _id: department._id.toString(),
        name: department.name,
        description: department.description,
        icon: department.icon,
      },
    });
  })
);

/** DELETE /api/admin/departments/:id */
router.delete(
  "/departments/:id",
  asyncHandler(async (req, res: Response) => {
    const department = await Department.findById(req.params.id);
    if (!department) return fail(res, 404, "Department not found.");
    await department.deleteOne();
    return res.json({ message: "Department deleted successfully." });
  })
);

/** GET /api/admin/bookings?page&limit&status&search */
router.get(
  "/bookings",
  asyncHandler(async (req, res: Response) => {
    const { page, limit, skip } = paging(req);
    const filter: Record<string, unknown> = {};
    if (req.query.status) filter.status = req.query.status;
    if (req.query.search) {
      const rx = new RegExp(String(req.query.search).replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), "i");
      filter.$or = [{ patientName: rx }, { doctorName: rx }, { bookingRef: rx }, { department: rx }];
    }
    const total = await Appointment.countDocuments(filter);
    const bookings = await Appointment.find(filter).sort({ createdAt: -1 }).skip(skip).limit(limit);
    return res.json({
      bookings: bookings.map(publicAppointment),
      total,
      page,
      pages: Math.max(1, Math.ceil(total / limit)),
    });
  })
);

/** GET /api/admin/transactions?page&limit — transaction audit */
router.get(
  "/transactions",
  asyncHandler(async (req, res: Response) => {
    const { page, limit, skip } = paging(req);
    const filter: Record<string, unknown> = {};
    if (req.query.status) filter.status = req.query.status;
    const total = await Transaction.countDocuments(filter);
    const transactions = await Transaction.find(filter)
      .sort({ createdAt: -1 })
      .skip(skip)
      .limit(limit);
    return res.json({
      transactions: transactions.map(publicTransaction),
      total,
      page,
      pages: Math.max(1, Math.ceil(total / limit)),
    });
  })
);

export default router;
