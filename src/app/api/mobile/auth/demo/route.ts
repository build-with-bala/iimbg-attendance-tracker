import { ALLOWED_HD, jsonError, jsonOk, meJson, mintMobileToken, viewerFor, withErrors } from "@/lib/mobile-auth";

export const dynamic = "force-dynamic";

// Mirrors the web's DEMO_MODE credentials provider; absent unless DEMO_MODE=true.
export const POST = withErrors(async (req) => {
  if (process.env.DEMO_MODE !== "true") return jsonError(404, "not found");
  const body = await req.json().catch(() => null);
  const email = String(body?.email || "").trim().toLowerCase();
  if (!email.endsWith("@" + ALLOWED_HD)) return jsonError(400, `Use your @${ALLOWED_HD} email`);
  const name = email.split("@")[0];
  return jsonOk({ token: await mintMobileToken(email, name), me: meJson(await viewerFor(email, name)) });
});
