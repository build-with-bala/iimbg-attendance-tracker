// Attendance → grade policy + "how many can I skip" budget.
// Policy (per course, on FINAL term attendance):
//   >= 80%  Safe · no grade drop
//   60-79%  -1 grade
//   50-59%  -2 grades
//   < 50%   Fail (F)
//
// A drop is decided by misses against the TERM TOTAL, not the running
// percentage: with 20 total classes you may miss 4 and still finish >= 80%,
// no matter how bad the running % looks mid-term. A band only "drops" once
// enough classes are missed that it is unreachable even by attending every
// remaining class.
export const POLICY = { safe: 80, drop1: 60, drop2: 50 };

export type Status = { label: string; note: string; tone: "good" | "warn" | "bad" | "faint" };

// `projected` = best achievable final % = (present + remaining) / total.
export function gradeStatus(projected: number | null): Status {
  if (projected == null) return { label: "No data", note: "start marking", tone: "faint" };
  if (projected >= POLICY.safe) return { label: "Safe", note: "no grade drop", tone: "good" };
  if (projected >= POLICY.drop1) return { label: "−1 grade", note: "80% no longer reachable", tone: "warn" };
  if (projected >= POLICY.drop2) return { label: "−2 grades", note: "60% no longer reachable", tone: "bad" };
  return { label: "Fail · F", note: "50% no longer reachable", tone: "bad" };
}

// Max classes still skippable to finish >= theta% (given attended P, marked H, term total T).
export function maxSkip(present: number, held: number, total: number, theta: number) {
  const remaining = Math.max(0, total - held);
  const required = Math.ceil((theta * total) / 100);
  const k = present + remaining - required;
  return Math.max(0, Math.min(remaining, k));
}

// Can finishing >= theta% still happen if every remaining class is attended?
export function bandReachable(present: number, held: number, total: number, theta: number) {
  const remaining = Math.max(0, total - held);
  return total > 0 && (present + remaining) * 100 >= theta * total;
}

// The skip ladder: for each grade outcome, how many more classes can be skipped
// before the NEXT drop locks in. `skips` is cumulative from today; `extra` is how
// many more that band allows on top of the band above it (null once locked).
//   e.g. 20-class course, nothing missed yet →
//     Safe 4 · −1 grade 8 (4 extra) · −2 grades 10 (2 extra); the 11th skip = F.
export type LadderStep = { label: string; floor: number; skips: number | null; extra: number | null; reachable: boolean };
export function skipLadder(present: number, held: number, total: number): LadderStep[] {
  const bands = [
    { label: "Safe", floor: POLICY.safe },
    { label: "−1 grade", floor: POLICY.drop1 },
    { label: "−2 grades", floor: POLICY.drop2 },
  ];
  let prev: number | null = null;
  return bands.map((b) => {
    const reachable = bandReachable(present, held, total, b.floor);
    const skips = reachable ? maxSkip(present, held, total, b.floor) : null;
    const extra = skips == null ? null : prev == null ? skips : skips - prev;
    if (skips != null) prev = skips;
    return { ...b, skips, extra, reachable };
  });
}

// Skips left before the grade drops one band from where it stands now: the
// first band still reachable on the ladder. null once even 50% is out of reach.
export function nextDropSkips(ladder: LadderStep[]): number | null {
  const step = ladder.find((r) => r.skips != null);
  return step ? step.skips : null;
}

export type Safety = {
  present: number; held: number; total: number; remaining: number;
  missed: number;                // held − present: misses spent so far
  od: number;                    // of `present`, how many were on-duty credits
  pct: number | null;            // attendance so far (present/held) — descriptive only
  projected: number | null;      // best finish: attend every remaining class
  skipSafe: number;              // skips left to stay >= 80%
  skip60: number; skip50: number;
  ladder: LadderStep[];           // skips left before each drop (Safe → −1 → −2 → F)
  status: Status;                // band still reachable (drops lock in via misses vs total)
  cushion: number;               // classes you're above the 80% line right now (can be negative)
};

// `present` already includes OD credits; `od` is passed only so the UI can say so.
export function safety(present: number, held: number, total: number, od = 0): Safety {
  const remaining = Math.max(0, total - held);
  const pct = held > 0 ? Math.round((present / held) * 1000) / 10 : null;
  const projected = total > 0 ? Math.round(((present + remaining) / total) * 1000) / 10 : null;
  return {
    present, held, total, remaining, od, pct, projected,
    missed: Math.max(0, held - present),
    skipSafe: maxSkip(present, held, total, POLICY.safe),
    skip60: maxSkip(present, held, total, POLICY.drop1),
    skip50: maxSkip(present, held, total, POLICY.drop2),
    ladder: skipLadder(present, held, total),
    status: gradeStatus(projected),
    cushion: Math.floor(present - (POLICY.safe / 100) * total),
  };
}

// One credit is 10 teaching hours; each class is 90 minutes.
// Credit totals remain stable when the imported timetable is incomplete.
export function creditClassTotal(credits: number, scheduled = 0) {
  return Number.isFinite(credits) && credits > 0 ? Math.round((credits * 20) / 3) : scheduled;
}
