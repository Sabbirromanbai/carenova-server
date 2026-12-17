import { Router, Response } from "express";
import bcrypt from "bcryptjs";
import crypto from "crypto";
import jwt from "jsonwebtoken";
import { config } from "../config";
import { verifyGoogleCredential, GoogleProfile } from "../utils/googleAuth";
import { User, publicUser } from "../models/User";
import { Doctor } from "../models/Doctor";
import { Department } from "../models/Department";
import { AuthRequest, requireAuth, signToken } from "../middleware/auth";
import { rateLimit } from "../middleware/rateLimit";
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
  rateLimit({ windowMs: 15 * 60 * 1000, max: 20, keyByEmail: true }),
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
    const docError = await doctorInputError(finalRole, doctor);
    if (docError) return fail(res, 400, docError);
    if (phone !== undefined && phone !== "" && !isValidPhone(phone)) {
      return fail(res, 400, "Enter a valid mobile number (01XXXXXXXXX).");
    }
    if (image !== undefined && image !== "" && !isValidImageUrl(image)) {
      return fail(res, 400, "Profile image must be a valid http(s) URL.");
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
        licenseDocUrl: doctor.licenseDocUrl || "",
      });
    }

    return res.status(201).json({ token: signToken(user), user: publicUser(user) });
  })
);

/** POST /api/auth/login { email, password } -> { token, user } */
router.post(
  "/login",
  rateLimit({
    windowMs: 15 * 60 * 1000,
    max: 15,
    keyByEmail: true,
    message: "Too many login attempts. Please wait 15 minutes and try again.",
  }),
  asyncHandler(async (req, res: Response) => {
    const { email, password } = req.body || {};
    if (!isValidEmail(email) || typeof password !== "string" || !password) {
      return fail(res, 400, "Email and password are required.");
    }
    const user = await User.findOne({ email: email.toLowerCase() });
    if (!user) {
      // Dummy compare keeps timing similar to the wrong-password path.
      await bcrypt.compare(password, "$2a$10$invalidinvalidinvalidinvalidinvalidinvalidinvalidinv");
      return fail(res, 401, "Invalid email or password.");
    }
    const ok = await bcrypt.compare(password, user.password);
    if (!ok) return fail(res, 401, "Invalid email or password.");
    if (user.status === "suspended") {
      return fail(res, 403, "Your account is suspended. Please contact support.");
    }
    return res.json({ token: signToken(user), user: publicUser(user) });
  })
);

/**
 * Google sign-in with explicit role choice for new users.
 *
 * POST /api/auth/google { credential, role?, doctor?, image? }
 *   - Existing account (matched by googleId or email): logs in as that
 *     account. The stored role is always preserved — a doctor/admin who
 *     signs in with Google is never downgraded to patient.
 *   - New user WITH a role: account is created immediately (operator gets a
 *     pending-verification Doctor profile, same as email registration).
 *   - New user WITHOUT a role: nothing is created. Returns
 *     { needsRole: true, profile: { name, email, image }, roleToken } where
 *     roleToken is a short-lived (10 min) signed JWT (purpose=google-role)
 *     carrying the verified Google profile, so the client can ask
 *     Patient vs Doctor and finish via /google/complete without
 *     re-verifying the Google ID token.
 *
 * POST /api/auth/google/complete { roleToken, role, doctor?, image?, phone? }
 *   Verifies the role token, creates the account with the chosen role and
 *   returns the normal { token, user }. The role token is single-purpose:
 *   requireAuth rejects it as an auth token.
 */

interface DoctorInput {
  department?: string;
  specialty?: string;
  bmdc?: string;
  fee?: number | string;
  clinic?: string;
  city?: string;
  experience?: number | string;
  licenseDocUrl?: string;
}

/** BD mobile (01XXXXXXXXX, optional +880) or international +number. */
export function isValidPhone(phone: unknown): boolean {
  if (typeof phone !== "string") return false;
  const p = phone.replace(/[\s-]/g, "");
  return /^(\+?880|0)1[3-9]\d{8}$/.test(p) || /^\+[1-9]\d{7,14}$/.test(p);
}

export function isValidImageUrl(image: unknown): boolean {
  return typeof image === "string" && /^https?:\/\/\S+$/.test(image.trim());
}

/**
 * Operator (doctor) registration rules — mirrors the client forms so the
 * API cannot be used to create fee-less / fake-department doctors.
 */
async function doctorInputError(
  role: string,
  doctor: DoctorInput | undefined
): Promise<string | null> {
  if (role !== "operator") return null;
  if (!doctor || !doctor.department || !String(doctor.department).trim()) {
    return "Doctors: please choose your department.";
  }
  const dept = await Department.findOne({ name: String(doctor.department).trim() });
  if (!dept) return "Doctors: please choose a valid department from the list.";
  if (!doctor.specialty || !String(doctor.specialty).trim()) {
    return "Doctors: please add your specialty title.";
  }
  if (!doctor.bmdc || !String(doctor.bmdc).trim()) {
    return "Doctors: BMDC / license number is required for verification.";
  }
  const fee = Number(doctor.fee);
  if (doctor.fee === undefined || doctor.fee === null || Number.isNaN(fee) || fee <= 0) {
    return "Doctors: please set a valid consultation fee.";
  }
  if (!doctor.clinic || !String(doctor.clinic).trim()) {
    return "Doctors: please add your clinic / hospital affiliation.";
  }
  return null;
}

async function createGoogleAccount(
  profile: GoogleProfile,
  role: "patient" | "operator",
  doctor: DoctorInput | undefined,
  image: string
) {
  // Random unusable password: Google users sign in with Google only.
  const hashed = await bcrypt.hash(crypto.randomBytes(32).toString("hex"), 10);
  const user = await User.create({
    name: profile.name,
    email: profile.email,
    password: hashed,
    role,
    image: image || profile.picture || "",
    status: "active",
    googleId: profile.sub,
    authProvider: "google",
  });
  if (role === "operator" && doctor) {
    await Doctor.create({
      userId: user._id,
      name: user.name.startsWith("Dr.") ? user.name : `Dr. ${user.name}`,
      department: doctor.department,
      specialty: doctor.specialty || "",
      bmdc: doctor.bmdc || "",
      fee: Number(doctor.fee) || 0,
      clinic: doctor.clinic || "",
      city: doctor.city || "",
      image: image || profile.picture || "",
      experience: Number(doctor.experience) || 0,
      verified: false,
      status: "pending",
      bio: "",
      licenseDocUrl: doctor.licenseDocUrl || "",
    });
  }
  return user;
}

/** Existing-account Google login: link googleId/photo, never touch the role. */
async function loginExistingGoogleUser(res: Response, user: InstanceType<typeof User>, profile: GoogleProfile) {
  if (user.status === "suspended") {
    return fail(res, 403, "Your account is suspended. Please contact support.");
  }
  let dirty = false;
  if (!user.googleId) { user.googleId = profile.sub; dirty = true; }
  if (!user.image && profile.picture) { user.image = profile.picture; dirty = true; }
  if (dirty) await user.save();
  return res.json({ token: signToken(user), user: publicUser(user) });
}

router.post(
  "/google",
  asyncHandler(async (req, res: Response) => {
    if (!config.googleClientId) {
      return fail(res, 503, "Google sign-in is not configured on the server yet. Please use email login.");
    }
    const credential = req.body?.credential || req.body?.idToken;
    if (!credential || typeof credential !== "string") {
      return fail(res, 400, "Google credential is required.");
    }

    let profile: GoogleProfile;
    try {
      profile = await verifyGoogleCredential(credential);
    } catch {
      return fail(res, 401, "Google sign-in could not be verified. Please try again.");
    }

    const existing = await User.findOne({ $or: [{ googleId: profile.sub }, { email: profile.email }] });
    if (existing) return loginExistingGoogleUser(res, existing, profile);

    // New user: create only when a role was explicitly supplied.
    const { role, doctor, image } = req.body || {};
    if (role !== undefined) {
      if (role !== "patient" && role !== "operator") {
        return fail(res, 400, "Role must be 'patient' or 'operator'.");
      }
      const docError = await doctorInputError(role, doctor);
      if (docError) return fail(res, 400, docError);
      const user = await createGoogleAccount(profile, role, doctor, typeof image === "string" ? image : "");
      return res.status(201).json({ token: signToken(user), user: publicUser(user) });
    }

    const roleToken = jwt.sign(
      {
        purpose: "google-role",
        sub: profile.sub,
        email: profile.email,
        name: profile.name,
        picture: profile.picture,
      },
      config.jwtSecret,
      { expiresIn: "10m" }
    );
    return res.json({
      needsRole: true,
      profile: { name: profile.name, email: profile.email, image: profile.picture },
      roleToken,
    });
  })
);

router.post(
  "/google/complete",
  asyncHandler(async (req, res: Response) => {
    const { roleToken, role, doctor, image } = req.body || {};
    if (!roleToken || typeof roleToken !== "string") {
      return fail(res, 400, "Role token is required. Please sign in with Google again.");
    }
    let payload: { purpose?: string; sub?: string; email?: string; name?: string; picture?: string };
    try {
      payload = jwt.verify(roleToken, config.jwtSecret) as typeof payload;
    } catch {
      return fail(res, 401, "Your Google sign-up session expired. Please sign in with Google again.");
    }
    if (payload.purpose !== "google-role" || !payload.sub || !payload.email) {
      return fail(res, 401, "Invalid sign-up token. Please sign in with Google again.");
    }
    if (role !== "patient" && role !== "operator") {
      return fail(res, 400, "Role must be 'patient' or 'operator'.");
    }

    const profile: GoogleProfile = {
      sub: payload.sub,
      email: payload.email.toLowerCase(),
      name: payload.name?.trim() || payload.email.split("@")[0],
      picture: payload.picture || "",
    };

    // Double-submit / account created meanwhile: log in as the existing
    // account instead of erroring or changing its role. Checked before
    // doctor-input validation so a retry never blocks the login.
    const existing = await User.findOne({ $or: [{ googleId: profile.sub }, { email: profile.email }] });
    if (existing) return loginExistingGoogleUser(res, existing, profile);

    const docError = await doctorInputError(role, doctor);
    if (docError) return fail(res, 400, docError);

    const user = await createGoogleAccount(profile, role, doctor, typeof image === "string" ? image : "");
    return res.status(201).json({ token: signToken(user), user: publicUser(user) });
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
    if (name !== undefined && (typeof name !== "string" || !name.trim())) {
      return fail(res, 400, "Your name cannot be empty.");
    }
    if (typeof phone === "string" && phone.trim() && !isValidPhone(phone)) {
      return fail(res, 400, "Enter a valid mobile number (01XXXXXXXXX).");
    }
    if (typeof image === "string" && image.trim() && !isValidImageUrl(image)) {
      return fail(res, 400, "Profile image must be a valid http(s) URL.");
    }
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
