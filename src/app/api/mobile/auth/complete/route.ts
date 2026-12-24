import { cookies } from "next/headers";
import { auth } from "@/auth";
import { isAllowedRedirect, isCodeChallenge, jsonError, mintSignInCode, withErrors } from "@/lib/mobile-auth";

export const dynamic = "force-dynamic";

// Step 2: the web session now exists; hand the app a short-lived code through
// its own URL scheme. The app swaps it for a bearer token at /auth/token.
export const GET = withErrors(async () => {
  const jar = cookies();
  const redirectUri = jar.get("mobile_redirect")?.value ?? null;
  const challenge = jar.get("mobile_challenge")?.value;
  if (!isAllowedRedirect(redirectUri) || !isCodeChallenge(challenge)) return jsonError(400, "sign-in expired — start again from the app");
  jar.delete({ name: "mobile_redirect", path: "/api/mobile/auth" });
  jar.delete({ name: "mobile_challenge", path: "/api/mobile/auth" });

  const back = new URL(redirectUri);
  const user = (await auth())?.user;
  if (!user?.email) {
    back.searchParams.set("error", "not signed in");
  } else {
    back.searchParams.set("code", await mintSignInCode(user.email, user.name || user.email, challenge));
  }
  // raw 302: NextResponse.redirect normalises app-scheme URLs (auth → auth/)
  return new Response(null, { status: 302, headers: { Location: back.toString(), "Cache-Control": "no-store" } });
});
