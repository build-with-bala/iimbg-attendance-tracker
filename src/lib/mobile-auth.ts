import { createHash } from "node:crypto";
import { SignJWT, jwtVerify } from "jose";
import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { isAdminEmail } from "@/lib/admins";
import type { Viewer } from "@/lib/viewer";

// Bearer tokens for the native app (build-with-bala/iimbg-attendance-mobile).
// The web keeps its NextAuth cookie; the app can't carry that, so after the
// same Google sign-in we mint a separate, audience-scoped JWT for it.
const ISSUER = "iimbg-attendance";
const AUDIENCE = "iimbg-mobile";
const TTL = "30d";
// One-time-style sign-in code (see mintSignInCode). Its own audience, so a code
// is never accepted as a bearer token and a token is never accepted as a code.
const CODE_AUDIENCE = "iimbg-mobile-code";
const CODE_TTL = "2m";

export const ALLOWED_HD = (process.env.ALLOWED_HD || "iimbg.ac.in").toLowerCase();

function secret() {
  const s = process.env.MOBILE_JWT_SECRET || process.env.AUTH_SECRET;
  if (!s) throw new Error("MOBILE_JWT_SECRET or AUTH_SECRET must be set");
  return new TextEncoder().encode(s);
}

export async function mintMobileToken(email: string, name: string) {
  return new SignJWT({ name })
    .setProtectedHeader({ alg: "HS256" })
    .setSubject(email.toLowerCase())
    .setIssuer(ISSUER)
    .setAudience(AUDIENCE)
    .setIssuedAt()
    .setExpirationTime(TTL)
    .sign(secret());
}

// ---- Sign-in code + PKCE ----
// Any Android app can register our URL scheme, so whatever /auth/complete puts in
// the redirect may be read by another app. It therefore carries a two-minute code
// bound to a secret only the app that started the sign-in holds (RFC 7636, S256);
// the 30-day token is returned in a POST body and never appears in a URL.
export const isCodeChallenge = (v: unknown): v is string => typeof v === "string" && /^[A-Za-z0-9_-]{43}$/.test(v);
const isCodeVerifier = (v: unknown): v is string => typeof v === "string" && /^[A-Za-z0-9._~-]{43,128}$/.test(v);

export async function mintSignInCode(email: string, name: string, challenge: string) {
  return new SignJWT({ name, challenge })
    .setProtectedHeader({ alg: "HS256" })
    .setSubject(email.toLowerCase())
    .setIssuer(ISSUER)
    .setAudience(CODE_AUDIENCE)
    .setIssuedAt()
    .setExpirationTime(CODE_TTL)
    .sign(secret());
}

/** The signed-in identity behind a code, or null if it is expired, forged, or the verifier is not the one it was issued for. */
export async function redeemSignInCode(code: unknown, verifier: unknown): Promise<{ email: string; name: string } | null> {
  if (typeof code !== "string" || !isCodeVerifier(verifier)) return null;
  const claims = await readJwt(code, CODE_AUDIENCE);
  if (!claims || claims.challenge !== createHash("sha256").update(verifier).digest("base64url")) return null;
  return { email: claims.email, name: claims.name };
}

async function readJwt(jwt: string, audience: string) {
  const key = secret(); // outside the try: a server with no secret is a 500, not "bad token"
  try {
    const { payload } = await jwtVerify(jwt, key, { issuer: ISSUER, audience, algorithms: ["HS256"] });
    const email = String(payload.sub || "");
    if (!email.endsWith("@" + ALLOWED_HD)) return null;
    return { email, name: String(payload.name || email), challenge: payload.challenge };
  } catch {
    return null; // expired, tampered, or signed with a rotated secret
  }
}

/** Resolve a signed-in email the same way getViewer() resolves a web session —
 *  admin and student are independent. */
export async function viewerFor(email: string, name: string): Promise<Viewer> {
  const [student, isAdmin] = await Promise.all([
    prisma.student.findUnique({ where: { email } }),
    isAdminEmail(email),
  ]);
  return { email, name, isAdmin, student };
}

export async function getMobileViewer(req: Request): Promise<Viewer | null> {
  const token = /^Bearer (\S+)$/i.exec(req.headers.get("authorization") || "")?.[1];
  const claims = token ? await readJwt(token, AUDIENCE) : null;
  // Database errors are deliberately not caught here: the app drops its token on
  // a 401, so an outage reported as "unauthorized" would sign every phone out.
  return claims ? viewerFor(claims.email, claims.name) : null;
}

export const jsonError = (status: number, error: string) =>
  NextResponse.json({ error }, { status, headers: { "Cache-Control": "no-store" } });

/** Personal data: never stored by a browser or proxy cache. */
export const jsonOk = (body: unknown) => NextResponse.json(body, { headers: { "Cache-Control": "no-store" } });

/** JSON 500 for anything unexpected, so the app always gets the documented error shape. */
export function withErrors(handler: (req: Request) => Promise<Response>) {
  return async (req: Request) => {
    try {
      return await handler(req);
    } catch (e) {
      console.error("[mobile-api]", new URL(req.url).pathname, e);
      return jsonError(500, "server error");
    }
  };
}

/** Wraps a handler that needs a signed-in caller; 401 lets the app drop its token. */
export function withViewer(handler: (req: Request, viewer: Viewer) => Promise<Response>) {
  return withErrors(async (req) => {
    const viewer = await getMobileViewer(req);
    if (!viewer) return jsonError(401, "unauthorized");
    return handler(req, viewer);
  });
}

export function meJson(v: Viewer) {
  const s = v.student;
  return {
    email: v.email,
    name: v.name,
    isAdmin: v.isAdmin,
    student: s ? { id: s.id, studentId: s.studentId, name: s.name, email: s.email, program: s.program, batch: s.batch } : null,
  };
}

// ---- Sign-in handoff: where the finished code may be sent ----
// Only the app's own scheme, so a crafted link can't ship a sign-in code to a website.
// exp:// (Expo Go) points at a dev server host, so it is opt-in for development.
const APP_SCHEME = "iimbgattendance:";

export function isAllowedRedirect(uri: string | null): uri is string {
  if (!uri) return false;
  try {
    const u = new URL(uri);
    if (u.protocol === APP_SCHEME) return true;
    return u.protocol === "exp:" && process.env.MOBILE_ALLOW_EXPO_GO === "true";
  } catch {
    return false;
  }
}
