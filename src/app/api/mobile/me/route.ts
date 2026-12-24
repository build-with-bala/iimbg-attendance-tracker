import { jsonOk, meJson, withViewer } from "@/lib/mobile-auth";

export const dynamic = "force-dynamic";

export const GET = withViewer(async (_req, viewer) => jsonOk(meJson(viewer)));
