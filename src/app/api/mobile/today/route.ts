import { sectionChoices, studentDay } from "@/lib/insights";
import { jsonError, jsonOk, withViewer } from "@/lib/mobile-auth";
import { normalizeStatus } from "@/lib/status";

export const dynamic = "force-dynamic";

// Today's classes in campus time — or, like the web, the next day that has any.
export const GET = withViewer(async (_req, viewer) => {
  if (!viewer.student) return jsonError(403, "not on any roster");
  const [{ day, isToday, sessions }, choices] = await Promise.all([studentDay(viewer.student.id), sectionChoices(viewer.student.id)]);
  return jsonOk({
    date: day,
    isToday,
    needsSection: choices.filter((c) => !c.chosen).map((c) => c.name),
    classes: sessions.map((s) => ({
      sessionId: s.id, courseId: s.courseId, code: s.course.code, name: s.course.name,
      slot: s.slot, section: s.section, professor: s.professor,
      status: s.status == null ? null : normalizeStatus(s.status),
    })),
  });
});
