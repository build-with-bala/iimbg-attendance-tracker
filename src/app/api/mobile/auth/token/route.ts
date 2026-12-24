import { jsonError, jsonOk, meJson, mintMobileToken, redeemSignInCode, viewerFor, withErrors } from "@/lib/mobile-auth";

export const dynamic = "force-dynamic";

// Step 3: { code, verifier } → bearer token. Only the app that started the
// sign-in knows the verifier behind the code's challenge.
export const POST = withErrors(async (req) => {
  const body = await req.json().catch(() => null);
  const who = await redeemSignInCode(body?.code, body?.verifier);
  if (!who) return jsonError(400, "sign-in expired — start again from the app");
  const token = await mintMobileToken(who.email, who.name);
  return jsonOk({ token, me: meJson(await viewerFor(who.email, who.name)) });
});
