/**
 * API-level tests for Google sign-in role selection.
 * Run: npm run test:google   (sets NODE_ENV=test + dummy config)
 *
 * Google ID-token verification is stubbed via setGoogleVerifierForTests —
 * a real Google token cannot be minted locally. Production verification
 * (google-auth-library vs GOOGLE_CLIENT_ID) is untouched and the stub hook
 * throws outside NODE_ENV=test.
 */
import jwt from "jsonwebtoken";
import bcrypt from "bcryptjs";
import app from "../src/app";
import { config } from "../src/config";
import { connectDb, disconnectDb } from "../src/db";
import { User } from "../src/models/User";
import { Doctor } from "../src/models/Doctor";
import { Department } from "../src/models/Department";
import { setGoogleVerifierForTests, GoogleProfile } from "../src/utils/googleAuth";

const PROFILES: Record<string, GoogleProfile> = {
  "cred-operator": { sub: "g-op-1", email: "doctor@demo.carenova", name: "Demo Doctor", picture: "https://example.com/doc.png" },
  "cred-admin": { sub: "g-ad-1", email: "admin@demo.carenova", name: "Demo Admin", picture: "" },
  "cred-new-patient": { sub: "g-new-1", email: "new.patient@example.com", name: "New Patient", picture: "https://example.com/p.png" },
  "cred-new-doctor": { sub: "g-new-2", email: "new.doctor@example.com", name: "New Doctor", picture: "" },
  "cred-direct": { sub: "g-new-3", email: "direct@example.com", name: "Direct User", picture: "" },
  "cred-admin-attempt": { sub: "g-new-4", email: "sneaky@example.com", name: "Sneaky", picture: "" },
};

let passed = 0;
let failed = 0;
function check(label: string, cond: boolean, extra?: unknown) {
  if (cond) { passed++; console.log(`  PASS ${label}`); }
  else { failed++; console.log(`  FAIL ${label}`, extra !== undefined ? JSON.stringify(extra) : ""); }
}

async function main() {
  setGoogleVerifierForTests(async (credential) => {
    const p = PROFILES[credential];
    if (!p) throw new Error("invalid token");
    return p;
  });

  await connectDb();
  const pw = await bcrypt.hash("Demo1234", 10);
  await Department.create({ name: "Cardiology", description: "Heart care" });
  await User.create([
    { name: "Demo Doctor", email: "doctor@demo.carenova", password: pw, role: "operator", status: "active" },
    { name: "Demo Admin", email: "admin@demo.carenova", password: pw, role: "admin", status: "active" },
  ]);

  const server = app.listen(0);
  const port = (server.address() as { port: number }).port;
  const base = `http://127.0.0.1:${port}`;
  const post = async (path: string, body: unknown, token?: string) => {
    const res = await fetch(base + path, {
      method: "POST",
      headers: { "Content-Type": "application/json", ...(token ? { Authorization: `Bearer ${token}` } : {}) },
      body: JSON.stringify(body),
    });
    return { status: res.status, data: (await res.json().catch(() => ({}))) as Record<string, any> };
  };
  const me = async (token: string) => {
    const res = await fetch(base + "/api/auth/me", { headers: { Authorization: `Bearer ${token}` } });
    return { status: res.status, data: (await res.json().catch(() => ({}))) as Record<string, any> };
  };

  console.log("Existing accounts keep their role");
  let r = await post("/api/auth/google", { credential: "cred-operator" });
  check("existing operator logs in", r.status === 200 && Boolean(r.data.token), r);
  check("operator role preserved (no downgrade)", r.data.user?.role === "operator", r.data.user);
  r = await post("/api/auth/google", { credential: "cred-admin" });
  check("admin role preserved", r.status === 200 && r.data.user?.role === "admin", r.data.user);

  console.log("New user without role -> needsRole, nothing created");
  r = await post("/api/auth/google", { credential: "cred-new-patient" });
  check("needsRole response", r.status === 200 && r.data.needsRole === true, r);
  check("verified profile returned", r.data.profile?.email === "new.patient@example.com" && r.data.profile?.name === "New Patient", r.data.profile);
  check("roleToken returned, no auth token", typeof r.data.roleToken === "string" && !r.data.token, Object.keys(r.data));
  check("user NOT created yet", (await User.countDocuments({ email: "new.patient@example.com" })) === 0);
  const patientRoleToken = r.data.roleToken as string;

  console.log("Role token is not an auth token");
  const meWithRole = await me(patientRoleToken);
  check("GET /me with roleToken -> 401", meWithRole.status === 401, meWithRole);

  console.log("Complete as patient");
  r = await post("/api/auth/google/complete", { roleToken: patientRoleToken, role: "patient" });
  check("201 + token + patient role", r.status === 201 && Boolean(r.data.token) && r.data.user?.role === "patient", r);
  const mePatient = await me(r.data.token);
  check("auth token works on /me", mePatient.status === 200 && mePatient.data.user?.email === "new.patient@example.com", mePatient);
  const again = await post("/api/auth/google/complete", { roleToken: patientRoleToken, role: "operator", doctor: { department: "Cardiology", fee: 1000 } });
  check("re-complete logs into existing account, role unchanged", again.status === 200 && again.data.user?.role === "patient", again);
  check("still exactly one account", (await User.countDocuments({ email: "new.patient@example.com" })) === 1);

  console.log("Complete as doctor -> pending verification");
  r = await post("/api/auth/google", { credential: "cred-new-doctor" });
  const doctorRoleToken = r.data.roleToken as string;
  const missing = await post("/api/auth/google/complete", { roleToken: doctorRoleToken, role: "operator" });
  check("operator without doctor details -> 400", missing.status === 400, missing);
  r = await post("/api/auth/google/complete", {
    roleToken: doctorRoleToken,
    role: "operator",
    image: "https://i.ibb.co/example/doc.jpg",
    doctor: { department: "Cardiology", specialty: "Cardiologist", bmdc: "A-12345", fee: 1200, clinic: "City Hospital", city: "Dhaka", experience: 8 },
  });
  check("201 + operator role", r.status === 201 && r.data.user?.role === "operator", r);
  const docByUser = await Doctor.findOne({ userId: r.data.user?._id }).lean();
  check("Doctor profile pending + unverified", docByUser?.status === "pending" && docByUser?.verified === false, docByUser);
  check("Doctor fields saved", docByUser?.department === "Cardiology" && docByUser?.fee === 1200 && docByUser?.bmdc === "A-12345", docByUser);

  console.log("Bad / expired / wrong-purpose tokens rejected");
  const expired = jwt.sign(
    { purpose: "google-role", sub: "g-x", email: "x@example.com", name: "X", picture: "" },
    config.jwtSecret,
    { expiresIn: -10 }
  );
  check("expired roleToken -> 401", (await post("/api/auth/google/complete", { roleToken: expired, role: "patient" })).status === 401);
  check("garbage roleToken -> 401", (await post("/api/auth/google/complete", { roleToken: "not.a.token", role: "patient" })).status === 401);
  const authAsRole = await post("/api/auth/google/complete", { roleToken: mePatient.data.token || (await post("/api/auth/google", { credential: "cred-new-patient" })).data.token, role: "patient" });
  check("auth token as roleToken -> 401", authAsRole.status === 401, authAsRole);
  check("role=admin via complete -> 400", (await post("/api/auth/google/complete", { roleToken: doctorRoleToken, role: "admin" })).status === 400);

  console.log("Direct role + input validation");
  r = await post("/api/auth/google", { credential: "cred-direct", role: "patient" });
  check("new user with role supplied created directly", r.status === 201 && r.data.user?.role === "patient", r);
  check("role=admin via google -> 400", (await post("/api/auth/google", { credential: "cred-admin-attempt", role: "admin" })).status === 400);
  check("missing credential -> 400", (await post("/api/auth/google", {})).status === 400);
  check("unverifiable credential -> 401", (await post("/api/auth/google", { credential: "bogus" })).status === 401);

  server.close();
  await disconnectDb();
  console.log(`\n${passed} passed, ${failed} failed`);
  process.exit(failed ? 1 : 0);
}

main().catch((err) => { console.error(err); process.exit(1); });
