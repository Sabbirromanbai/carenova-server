import { Router, Response } from "express";
import { User, publicUser } from "../models/User";
import { Doctor, publicDoctor } from "../models/Doctor";
import { Department } from "../models/Department";
import { Appointment, publicAppointment } from "../models/Appointment";
import { Transaction, publicTransaction } from "../models/Transaction";
import { AuthRequest, requireAuth } from "../middleware/auth";
import { asyncHandler, fail, isObjectIdString, strParam } from "../utils/helpers";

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
    const roleQ = strParam(req.query.role, 20);
    if (roleQ && ["admin", "operator", "patient"].includes(roleQ)) filter.role = roleQ;
    const searchQ = strParam(req.query.search);
    if (searchQ) {
      const rx = new RegExp(searchQ.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), "i");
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
    if (!isObjectIdString(req.params.id)) return fail(res, 404, "User not found.");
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
    // Keep Doctor profile in sync with account role/status.
    const profile = await Doctor.findOne({ userId: user._id });
    if (profile) {
      if (user.status === "suspended" || user.role !== "operator") {
        profile.status = "suspended";
        profile.verified = false;
        await profile.save();
      } else if (status === "active" && profile.status === "suspended") {
        profile.status = "pending"; // admin re-verifies via Doctor Verification
        await profile.save();
      }
    } else if (user.role === "operator") {
      await Doctor.create({
        userId: user._id,
        name: user.name.startsWith("Dr.") ? user.name : `Dr. ${user.name}`,
        department: "General Medicine",
        fee: 0,
        image: user.image || "",
        verified: false,
        status: "pending",
      });
    }
    return res.json({ user: publicUser(user) });
  })
);

/** GET /api/admin/doctors?status=pending|all — includes BMDC/license fields */
router.get(
  "/doctors",
  asyncHandler(async (req, res: Response) => {
    const status = strParam(req.query.status, 20) || "all";
    const filter: Record<string, unknown> =
      status === "all" ||
      !["pending", "approved", "active", "rejected", "suspended"].includes(status)
        ? {}
        : { status };
    const doctors = await Doctor.find(filter).sort({ createdAt: -1 });
    return res.json({
      doctors: doctors.map((d) => ({
        ...publicDoctor(d, null),
        status: d.status,
        license: d.bmdc,
        licenseDocUrl: d.licenseDocUrl || "",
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
    if (!isObjectIdString(req.params.id)) return fail(res, 404, "Doctor not found.");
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
    if (!isObjectIdString(req.params.id)) return fail(res, 404, "Department not found.");
    const department = await Department.findById(req.params.id);
    if (!department) return fail(res, 404, "Department not found.");
    const { name, description, icon } = req.body || {};
    const oldName = department.name;
    if (typeof name === "string" && name.trim()) department.name = name.trim();
    if (typeof description === "string") department.description = description;
    if (typeof icon === "string") department.icon = icon;
    await department.save();
    if (department.name !== oldName) {
      // Doctors/appointments store department as a string — cascade rename.
      await Doctor.updateMany({ department: oldName }, { $set: { department: department.name } });
      await Appointment.updateMany(
        { department: oldName },
        { $set: { department: department.name } }
      );
    }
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
    if (!isObjectIdString(req.params.id)) return fail(res, 404, "Department not found.");
    const department = await Department.findById(req.params.id);
    if (!department) return fail(res, 404, "Department not found.");
    const inUse = await Doctor.countDocuments({ department: department.name });
    if (inUse > 0) {
      return fail(
        res,
        409,
        `${inUse} doctor(s) still belong to this department. Move them first.`
      );
    }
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
    const searchQ = strParam(req.query.search);
    if (searchQ) {
      const rx = new RegExp(searchQ.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), "i");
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
    const statusQ = strParam(req.query.status, 30);
    if (statusQ && ["Pending", "Paid", "Failed", "Cancelled"].includes(statusQ))
      filter.status = statusQ;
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
