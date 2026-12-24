import { prisma } from "@/lib/prisma";
import { sectionChoices, studentAttendanceToDate, studentSafety } from "@/lib/insights";
import { jsonError, jsonOk, withViewer } from "@/lib/mobile-auth";

export const dynamic = "force-dynamic";

// Raw per-course counts; the app derives bands with its copy of lib/grades so
// the maths lives in one algorithm on both sides, not in this payload.
export const GET = withViewer(async (_req, viewer) => {
  if (!viewer.student) return jsonError(403, "not on any roster");
  const id = viewer.student.id;
  const [{ courses }, toDate, choices, enrollments] = await Promise.all([
    studentSafety(id),
    studentAttendanceToDate(id),
    sectionChoices(id),
    prisma.enrollment.findMany({ where: { studentId: id }, select: { courseId: true, section: true } }),
  ]);
  const section = new Map(enrollments.map((e) => [e.courseId, e.section]));
  return jsonOk({
    // electives still missing a section; the web blocks its student hub on these
    needsSection: choices.filter((c) => !c.chosen).map((c) => c.name),
    // finished classes, marked or not — the web's "Attended / till date"
    toDate: toDate.overall,
    courses: courses.map((c) => ({
      courseId: c.id, code: c.code, name: c.name, credits: c.credits, term: c.term,
      section: section.get(c.id) ?? "",
      present: c.present, od: c.od, held: c.held, total: c.total,
      toDate: toDate.byCourse.get(c.id) ?? { attended: 0, total: 0, marked: 0, unmarked: 0, od: 0 },
    })),
  });
});
