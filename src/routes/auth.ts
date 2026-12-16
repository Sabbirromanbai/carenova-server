import { Router, Response } from "express";
import bcrypt from "bcryptjs";
import { User, publicUser } from "../models/User";
import { Doctor } from "../models/Doctor";
import { AuthRequest, requireAuth, signToken } from "../middleware/auth";
import { asyncHandler, fail, isValidEmail, validatePassword } from "../utils/helpers";

const router = Router();

/**
 * POST /api/auth/register
 * Body: { name, email, password, role: 'patient'|'operator', image?, phone?, bio?,
 *         doctor?: { department, specialty, bmdc, fee, clinic, city, experience } }
 * Operator registration also creates a Doctor profile (verified=false, status='pending')
 * that an admin must approve before it appears publicly.
 */
router.post(
  "/register",
  asyncHandler(async (req, res: Response) => {
    const { name, email, password, role, image, phone, bio, doctor } = req.body || {};

    if (!name || typeof name !== "string" || !name.trim()) {
      return fail(res, 400, "Name is required.");
    }
    if (!isValidEmail(email)) return fail(res, 400, "A valid email is required.");
    const pwError = validatePassword(password);
    if (pwError) return fail(res, 400, pwError);

    const finalRole = role === "operator" ? "operator" : "patient";
    if (role !== undefined && role !== "patient" && role !== "operator") {
      return fail(res, 400, "Role must be 'patient' or 'operator'.");
    }
    if (finalRole === "operator") {
      if (!doctor || !doctor.department || doctor.fee === undefined || doctor.fee === null) {
        return fail(
          res,
          400,
          "Doctor details (department and consultation fee) are required for operator registration."
        );
      }
    }

    const existing = await User.findOne({ email: email.toLowerCase() });
    if (existing) return fail(res, 409, "An account with this email already exists.");

    const hashed = await bcrypt.hash(password, 10);
    const user = await User.create({
      name: name.trim(),
      email: email.toLowerCase(),
      password: hashed,
      role: finalRole,
      image: image || "",
      phone: phone || "",
      bio: bio || "",
      status: "active",
    });

    if (finalRole === "operator") {
      await Doctor.create({
        userId: user._id,
        name: user.name.startsWith("Dr.") ? user.name : `Dr. ${user.name}`,
        department: doctor.department,
        specialty: doctor.specialty || "",
        bmdc: doctor.bmdc || "",
        fee: Number(doctor.fee) || 0,
        clinic: doctor.clinic || "",
        city: doctor.city || "",
        image: image || "",
        experience: Number(doctor.experience) || 0,
        verified: false,
        status: "pending",
        bio: bio || "",
      });
    }

    return res.status(201).json({ token: signToken(user), user: publicUser(user) });
  })
);

/** POST /api/auth/login { email, password } -> { token, user } */
router.post(
  "/login",
  asyncHandler(async (req, res: Response) => {
    const { email, password } = req.body || {};
    if (!isValidEmail(email) || typeof password !== "string" || !password) {
      return fail(res, 400, "Email and password are required.");
    }
    const user = await User.findOne({ email: email.toLowerCase() });
    if (!user) return fail(res, 401, "Invalid email or password.");
    const ok = await bcrypt.compare(password, user.password);
    if (!ok) return fail(res, 401, "Invalid email or password.");
    if (user.status === "suspended") {
      return fail(res, 403, "Your account is suspended. Please contact support.");
    }
    return res.json({ token: signToken(user), user: publicUser(user) });
  })
);

/** GET /api/auth/me (Bearer) -> { user } */
router.get(
  "/me",
  requireAuth(),
  asyncHandler(async (req: AuthRequest, res: Response) => {
    return res.json({ user: publicUser(req.user!) });
  })
);

/** PATCH /api/auth/profile { name, phone, bio, image } -> { user } */
router.patch(
  "/profile",
  requireAuth(),
  asyncHandler(async (req: AuthRequest, res: Response) => {
    const { name, phone, bio, image } = req.body || {};
    const user = req.user!;
    if (typeof name === "string" && name.trim()) user.name = name.trim();
    if (typeof phone === "string") user.phone = phone;
    if (typeof bio === "string") user.bio = bio;
    if (typeof image === "string") user.image = image;
    await user.save();

    // Keep the linked doctor profile in sync for operators.
    if (user.role === "operator") {
      await Doctor.updateOne(
        { userId: user._id },
        { ...(typeof image === "string" ? { image } : {}), ...(typeof bio === "string" ? { bio } : {}) }
      );
    }
    return res.json({ user: publicUser(user) });
  })
);

export default router;
