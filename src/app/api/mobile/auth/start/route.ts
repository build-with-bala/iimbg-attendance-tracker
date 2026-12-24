import { cookies } from "next/headers";
import { auth, signIn } from "@/auth";
import { isAllowedRedirect, isCodeChallenge, jsonError } from "@/lib/mobile-auth";

export const dynamic = "force-dynamic";

// Step 1 of the app's sign-in: the app opens this in an in-app browser with
// ?redirect_uri=iimbgattendance://auth&code_challenge=<S256>. We run the ordinary
// web Google flow (same OAuth client, same hd check in src/auth.ts) and land on
// /complete. Not wrapped in withErrors: signIn() redirects by throwing.
export async function GET(req: Request) {
  const query = new URL(req.url).searchParams;
  const redirectUri = query.get("redirect_uri");
  const challenge = query.get("code_challenge");
  if (!isAllowedRedirect(redirectUri)) return jsonError(400, "redirect_uri not allowed");
  if (!isCodeChallenge(challenge)) return jsonError(400, "code_challenge (S256) required");

  const options = {
    httpOnly: true,
    secure: process.env.NODE_ENV === "production",
    sameSite: "lax" as const, // must survive the top-level redirect back from Google
    path: "/api/mobile/auth",
    maxAge: 600,
  };
  cookies().set("mobile_redirect", redirectUri, options);
  cookies().set("mobile_challenge", challenge, options);

  const complete = "/api/mobile/auth/complete";
  // Already signed in on the web in this browser — skip straight to the code.
  // Relative on purpose: behind the proxy req.url is the container's own address.
  if ((await auth())?.user?.email) return new Response(null, { status: 302, headers: { Location: complete } });
  if (!process.env.GOOGLE_CLIENT_ID) return jsonError(501, "Google sign-in is not configured on this server");
  await signIn("google", { redirectTo: complete }); // throws the redirect to Google
  return jsonError(500, "sign-in did not redirect");
}
