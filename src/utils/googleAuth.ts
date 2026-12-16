import { OAuth2Client } from "google-auth-library";
import { config } from "../config";

export interface GoogleProfile {
  /** Google account id (`sub` claim). */
  sub: string;
  email: string;
  name: string;
  picture: string;
}

export type GoogleVerifier = (credential: string) => Promise<GoogleProfile>;

/**
 * Production verifier: validates a Google Identity Services ID token against
 * GOOGLE_CLIENT_ID (signature, audience and expiry via google-auth-library).
 * Throws on any verification failure; callers turn that into a 401.
 */
const verifyWithGoogle: GoogleVerifier = async (credential) => {
  const client = new OAuth2Client(config.googleClientId);
  const ticket = await client.verifyIdToken({
    idToken: credential,
    audience: config.googleClientId,
  });
  const payload = ticket.getPayload();
  if (!payload?.sub || !payload.email || !payload.email_verified) {
    throw new Error("Google email is not verified.");
  }
  const email = payload.email.toLowerCase();
  return {
    sub: payload.sub,
    email,
    name: payload.name?.trim() || email.split("@")[0],
    picture: payload.picture || "",
  };
};

let activeVerifier: GoogleVerifier = verifyWithGoogle;

export function verifyGoogleCredential(credential: string): Promise<GoogleProfile> {
  return activeVerifier(credential);
}

/**
 * Test seam only: lets API tests stub Google verification (a real Google ID
 * token cannot be minted in CI). Hard-disabled outside NODE_ENV=test so
 * production verification can never be weakened through this hook.
 */
export function setGoogleVerifierForTests(verifier: GoogleVerifier | null): void {
  if (process.env.NODE_ENV !== "test") {
    throw new Error("setGoogleVerifierForTests is only available when NODE_ENV=test.");
  }
  activeVerifier = verifier ?? verifyWithGoogle;
}
