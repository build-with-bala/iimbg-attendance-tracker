const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const assert = require('node:assert/strict');
const ts = require('typescript');

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'attendance-logic-'));
try {
  for (const name of ['grades', 'dates', 'status', 'attendance-to-date']) {
    const source = fs.readFileSync(path.join(__dirname, '../src/lib', name + '.ts'), 'utf8');
    fs.writeFileSync(path.join(dir, name + '.js'), ts.transpileModule(source, {
      compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 },
    }).outputText);
  }
  const { creditClassTotal, maxSkip } = require(path.join(dir, 'grades'));
  for (const [credits, total, skips] of [[0.75, 5, 1], [1.5, 10, 2], [2.25, 15, 3], [3, 20, 4]]) {
    assert.equal(creditClassTotal(credits, 0), total);
    assert.equal(maxSkip(0, 0, total, 80), skips);
  }
  assert.equal(creditClassTotal(1.5, 5), 10, 'an incomplete timetable must not shrink the allowance');
  assert.equal(maxSkip(0, 1, 10, 80), 1, 'one skip is valid after one of two absences is spent');
  assert.equal(maxSkip(0, 2, 10, 80), 0);
  for (let total = 1; total <= 100; total++) {
    for (let held = 0; held <= total; held++) {
      for (let present = 0; present <= held; present++) {
        const skips = maxSkip(present, held, total, 80);
        const remaining = total - held;
        assert(skips >= 0 && skips <= remaining);
        if (skips > 0) assert((present + remaining - skips) * 100 >= 80 * total);
        if (skips < remaining) assert((present + remaining - skips - 1) * 100 < 80 * total);
      }
    }
  }
  const { skipLadder, bandReachable } = require(path.join(dir, 'grades'));
  const rungs = (p, h, t) => skipLadder(p, h, t).map((r) => [r.skips, r.extra]);
  assert.deepEqual(rungs(0, 0, 20), [[4, 4], [8, 4], [10, 2]], 'fresh 3-credit course: 4 safe, +4 at -1, +2 at -2');
  assert.deepEqual(rungs(4, 6, 20), [[2, 2], [6, 4], [8, 2]]);
  assert.deepEqual(rungs(3, 8, 20), [[null, null], [3, 3], [5, 2]], '80% locked once 5 of 20 are missed');
  assert.deepEqual(rungs(1, 12, 20), [[null, null], [null, null], [null, null]]);
  for (let total = 1; total <= 40; total++) {
    for (let held = 0; held <= total; held++) {
      for (let present = 0; present <= held; present++) {
        const L = skipLadder(present, held, total);
        let prev = 0;
        for (const r of L) {
          assert.equal(r.reachable, bandReachable(present, held, total, r.floor));
          if (r.skips == null) continue;
          assert(r.skips >= prev, 'lower bands never allow fewer skips');
          assert((present + total - held - r.skips) * 100 >= r.floor * total, 'the band still holds after those skips');
          prev = r.skips;
        }
      }
    }
  }
  const { nextDropSkips } = require(path.join(dir, 'grades'));
  assert.equal(nextDropSkips(skipLadder(0, 0, 20)), 4, 'fresh course: 4 before dropping below Safe');
  assert.equal(nextDropSkips(skipLadder(3, 8, 20)), 3, 'Safe locked: 3 more before -1 becomes -2');
  assert.equal(nextDropSkips(skipLadder(1, 12, 20)), null, 'F locked: nothing left to protect');
  const { attendanceToDate, sessionHasEnded } = require(path.join(dir, 'attendance-to-date'));
  const sessions = [
    { courseId: 'a', date: '2026-11-01', slot: '09:00-10:30', status: 'PRESENT' },
    { courseId: 'a', date: '2026-11-02', slot: '09:00-10:30', status: 'OD' },
    { courseId: 'a', date: '2026-11-01', slot: '10:45-12:15', status: 'ABSENT' },
    { courseId: 'a', date: '2026-11-01', slot: '13:15-14:45' },
    { courseId: 'a', date: '2026-11-02', slot: '10:45-12:15', status: 'PRESENT' },
    { courseId: 'a', date: '2026-11-03', slot: '09:00-10:30', status: 'PRESENT' },
  ];
  const now = new Date('2026-11-02T06:00:00Z'); // 11:30 IST, during the 10:45 class
  const result = attendanceToDate(sessions, now);
  assert.deepEqual(result.overall, { attended: 2, total: 4, marked: 3, unmarked: 1, od: 1 });
  assert.deepEqual(result.byCourse.get('a'), result.overall);
  assert.equal(attendanceToDate([], now).overall.total, 0);
  assert(sessionHasEnded('2026-11-02', '09:00-10:30', new Date('2026-11-02T05:00:00Z')));
  assert(!sessionHasEnded('2026-11-02', '09:00-10:30', new Date('2026-11-02T04:59:59Z')));
  assert(!sessionHasEnded('2026-11-02', 'unknown', now));
  console.log('PASS: credit totals, exhaustive skip budgets, per-grade skip ladder, next-drop skips, OD/unmarked counts, future classes and IST boundaries');
} finally {
  fs.rmSync(dir, { recursive: true, force: true });
}
