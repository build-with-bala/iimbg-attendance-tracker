import { prisma } from "@/lib/prisma";
import type { AttStatus } from "@/lib/status";

export class MarkError extends Error {}

// A student marks their own attendance for one session they're enrolled in;
// `null` clears the mark, so the class goes back to "not marked" (no row).
// Shared by the web action (cookie session) and the app (bearer token) — kept
// out of actions.ts because every export of a "use server" file is callable
// from the browser, and this one trusts its email argument.
export async function markOwnAttendance(email: string, sessionId: string, status: AttStatus | null) {
  const student = await prisma.student.findUnique({ where: { email: email.toLowerCase() } });
  if (!student) throw new MarkError("no student");
  const ses = await prisma.session.findUnique({ where: { id: sessionId } });
  if (!ses) throw new MarkError("no session");
  const enrolled = await prisma.enrollment.findUnique({ where: { studentId_courseId: { studentId: student.id, courseId: ses.courseId } } });
  if (!enrolled) throw new MarkError("not enrolled");
  if (status === null) {
    await prisma.attendance.deleteMany({ where: { sessionId, studentId: student.id } });
    return;
  }
  // Both UIs only list the student's own section; a mark on the other one would
  // count a class they don't have. Clearing stays allowed, to undo such a mark.
  if (ses.section && enrolled.section && ses.section !== enrolled.section) throw new MarkError("not your section");
  await prisma.attendance.upsert({
    where: { sessionId_studentId: { sessionId, studentId: student.id } },
    create: { sessionId, studentId: student.id, status, markedBy: "self:" + student.email },
    update: { status, markedBy: "self:" + student.email, markedAt: new Date() },
  });
}
