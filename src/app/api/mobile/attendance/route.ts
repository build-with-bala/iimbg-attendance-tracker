import { revalidatePath } from "next/cache";
import { jsonError, jsonOk, withViewer } from "@/lib/mobile-auth";
import { MarkError, markOwnAttendance } from "@/lib/self-mark";
import { STATUSES, type AttStatus } from "@/lib/status";

export const dynamic = "force-dynamic";

export const POST = withViewer(async (req, viewer) => {
  const body = await req.json().catch(() => null);
  const sessionId = typeof body?.sessionId === "string" ? body.sessionId : "";
  // strict here: the web form's normalizeStatus would quietly turn a typo into ABSENT
  const raw = typeof body?.status === "string" ? body.status.toUpperCase() : "";
  if (!sessionId || !(raw === "CLEAR" || STATUSES.includes(raw as AttStatus)))
    return jsonError(400, "sessionId and status (PRESENT | OD | ABSENT | CLEAR) required");
  try {
    await markOwnAttendance(viewer.email, sessionId, raw === "CLEAR" ? null : (raw as AttStatus));
  } catch (e) {
    if (e instanceof MarkError) return jsonError(e.message === "no session" ? 404 : 403, e.message);
    throw e;
  }
  revalidatePath("/student"); // the web view of the same student
  return jsonOk({ ok: true });
});
