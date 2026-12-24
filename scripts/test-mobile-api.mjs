// End-to-end checks for /api/mobile/* and the web self-mark action it shares code with.
// Needs a build (`npm run build`) and an EMPTY, LOCAL, throwaway Postgres:
//   DATABASE_URL=postgresql://postgres:x@localhost:55432/att npx prisma db push
//   DATABASE_URL=… npm run test:api
// Everything seeded here is made up. It wipes the tables, so it refuses any other host.
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { createHash, randomBytes } from "node:crypto";
import { PrismaClient } from "@prisma/client";
import { SignJWT } from "jose";

const url = new URL(process.env.DATABASE_URL || "postgresql://unset/");
if (!["localhost", "127.0.0.1"].includes(url.hostname)) throw new Error("refusing: DATABASE_URL must be a local throwaway database");
const db = new PrismaClient();
if (await db.student.count({ where: { NOT: { studentId: { startsWith: "TEST/" } } } })) throw new Error("refusing: this database holds non-test students");

const SECRET = "local-test-secret-0123456789abcdef";
const REDIRECT = "iimbgattendance://auth";
const servers = [];
async function serve(port, env) {
  const child = spawn("node", ["node_modules/next/dist/bin/next", "start", "-H", "127.0.0.1", "-p", String(port)], {
    env: { ...process.env, AUTH_SECRET: SECRET, AUTH_URL: "", MOBILE_JWT_SECRET: "", GOOGLE_CLIENT_ID: "test-client", GOOGLE_CLIENT_SECRET: "test", ADMIN_EMAILS: "", DEMO_MODE: "false", ...env },
    stdio: ["ignore", "ignore", process.env.VERBOSE ? "inherit" : "ignore"],
  });
  servers.push(child);
  const base = `http://127.0.0.1:${port}`;
  for (let i = 0; i < 120; i++) {
    if (child.exitCode != null) throw new Error(`server on ${port} exited; is the port taken or the build missing?`);
    try { await fetch(base + "/api/mobile/auth/start"); return base; } catch { await new Promise((r) => setTimeout(r, 250)); }
  }
  throw new Error("server did not start");
}

let passed = 0;
const check = async (name, fn) => { await fn(); passed++; console.log("  ok  " + name); };
const call = async (base, path, { token, body, method, headers } = {}) => {
  const res = await fetch(base + "/api/mobile" + path, {
    method: method ?? (body === undefined ? "GET" : "POST"),
    headers: { ...(token ? { authorization: "Bearer " + token } : {}), "content-type": "application/json", ...headers },
    body: body === undefined ? undefined : typeof body === "string" ? body : JSON.stringify(body),
    redirect: "manual",
  });
  const text = await res.text();
  let json = null; try { json = JSON.parse(text); } catch {}
  return { status: res.status, json, headers: res.headers };
};
const sign = (sub, { secret = SECRET, aud = "iimbg-mobile", exp = "1h", ...claims } = {}) =>
  new SignJWT(claims).setProtectedHeader({ alg: "HS256" }).setSubject(sub).setIssuer("iimbg-attendance").setAudience(aud).setExpirationTime(exp).sign(new TextEncoder().encode(secret));
// minimal browser: keeps cookies, never follows redirects
function browser(base) {
  const jar = new Map();
  return async (path, init = {}) => {
    const res = await fetch(base + path, { ...init, redirect: "manual", headers: { ...init.headers, cookie: [...jar].map(([k, v]) => `${k}=${v}`).join("; ") } });
    for (const c of res.headers.getSetCookie()) {
      const [pair] = c.split(";"); const i = pair.indexOf("=");
      if (/max-age=0|expires=thu, 01 jan 1970/i.test(c) || i === pair.length - 1) jar.delete(pair.slice(0, i)); else jar.set(pair.slice(0, i), pair.slice(i + 1));
    }
    return res;
  };
}
const pkce = () => { const verifier = randomBytes(32).toString("base64url"); return { verifier, challenge: createHash("sha256").update(verifier).digest("base64url") }; };

// ---- made-up cohort ----
const ist = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Kolkata", year: "numeric", month: "2-digit", day: "2-digit" });
const day = (offset) => new Date(ist.format(new Date(Date.now() + offset * 864e5)) + "T00:00:00Z");
await db.student.deleteMany(); await db.course.deleteMany(); await db.adminUser.deleteMany();
const student = (n, name) => db.student.create({ data: { studentId: "TEST/" + n, name, email: `${name.toLowerCase()}.test@iimbg.ac.in`, program: "DBM", batch: "00" } });
const [ana, ben] = [await student(1, "Ana"), await student(2, "Ben")];
const course = (code, term = 5) => db.course.create({ data: { code, name: "Course " + code, credits: 3, term, program: "DBM" } });
const [mine, theirs, split, old] = [await course("T1"), await course("T2"), await course("T3"), await course("T4", 4)];
for (const [s, c] of [[ana, mine], [ana, split], [ana, old], [ben, mine], [ben, theirs]]) await db.enrollment.create({ data: { studentId: s.id, courseId: c.id } });
const session = (c, d, slot, section = "") => db.session.create({ data: { courseId: c.id, date: day(d), slot, section, professor: "Prof. Test" } });
const past = []; for (let i = -6; i < 0; i++) past.push(await session(mine, i, "09:00-10:30"));
const todays = await session(mine, 0, "09:00-10:30");
const foreign = await session(theirs, 0, "11:00-12:30");
const [secA, secB] = [await session(split, 0, "14:00-15:30", "A"), await session(split, 0, "14:00-15:30", "B")];
await session(old, -60, "09:00-10:30");
for (const [i, status] of ["PRESENT", "OD", "ABSENT", "PRESENT"].entries()) await db.attendance.create({ data: { sessionId: past[i].id, studentId: ana.id, status, markedBy: "seed" } });
await db.attendance.create({ data: { sessionId: todays.id, studentId: ben.id, status: "PRESENT", markedBy: "seed" } });
const markOf = async (s, who = ana) => (await db.attendance.findUnique({ where: { sessionId_studentId: { sessionId: s.id, studentId: who.id } } }))?.status ?? null;

try {
  const demo = await serve(3391, { DEMO_MODE: "true" });
  const prod = await serve(3392, {});
  const noDb = await serve(3393, { DATABASE_URL: "postgresql://x:x@127.0.0.1:1/none?connect_timeout=2" });
  const T = await sign(ana.email);
  const mark = (s, status, token = T) => call(demo, "/attendance", { token, body: { sessionId: s.id ?? s, status } });

  console.log("tokens");
  for (const [name, token] of [
    ["no token", undefined], ["garbage", "abc.def.ghi"],
    ["wrong secret", await sign(ana.email, { secret: "x".repeat(32) })],
    ["wrong audience", await sign(ana.email, { aud: "other" })],
    ["sign-in code used as a token", await sign(ana.email, { aud: "iimbg-mobile-code", challenge: pkce().challenge })],
    ["expired", await sign(ana.email, { exp: Math.floor(Date.now() / 1000) - 60 })],
    ["outside the institute domain", await sign("ana@example.com")],
  ]) await check(name + " → 401 on every data route", async () => {
    for (const p of ["/me", "/standing", "/today"]) assert.equal((await call(demo, p, { token })).status, 401);
    assert.equal((await call(demo, "/attendance", { token, body: { sessionId: todays.id, status: "PRESENT" } })).status, 401);
  });
  await check("alg:none token → 401", async () => {
    const b = (o) => Buffer.from(JSON.stringify(o)).toString("base64url");
    const token = `${b({ alg: "none" })}.${b({ sub: ana.email, iss: "iimbg-attendance", aud: "iimbg-mobile", exp: 9e9 })}.`;
    assert.equal((await call(demo, "/me", { token })).status, 401);
  });
  await check("database down → JSON 500, never a 401 that would sign the phone out", async () => {
    const r = await call(noDb, "/me", { token: T });
    assert.equal(r.status, 500); assert.deepEqual(r.json, { error: "server error" });
  });

  console.log("reads");
  await check("me is the caller, not cacheable", async () => {
    const r = await call(demo, "/me", { token: T });
    assert.equal(r.json.student.id, ana.id); assert.equal(r.json.isAdmin, false); assert.equal(r.headers.get("cache-control"), "no-store");
  });
  await check("standing: own counts, credit-based total, current term only, till-date incl. unmarked", async () => {
    const { json } = await call(demo, "/standing", { token: T });
    assert.deepEqual(json.courses.map((c) => c.code).sort(), ["T1", "T3"]);
    const c = json.courses.find((c) => c.code === "T1");
    assert.deepEqual([c.present, c.od, c.held, c.total], [3, 1, 4, 20]);
    assert.equal(c.toDate.attended, 3); assert.equal(c.toDate.marked, 4); assert(c.toDate.unmarked >= 2);
    assert.deepEqual(json.needsSection, ["Course T3"]);
  });
  await check("a client cannot ask for someone else", async () => {
    const r = await call(demo, `/standing?studentId=${ben.id}&email=${ben.email}`, { token: T });
    assert.deepEqual(r.json.courses.map((c) => c.code).sort(), ["T1", "T3"]);
  });
  await check("today: own classes; another student's mark never shows", async () => {
    const { json } = await call(demo, "/today", { token: T });
    assert.equal(json.isToday, true); assert.equal(json.date, ist.format(new Date()));
    assert.deepEqual(json.classes.map((c) => c.sessionId).sort(), [todays.id, secA.id, secB.id].sort());
    assert(json.classes.every((c) => c.status === null));
  });
  await check("signed in but on no roster → me 200, data 403", async () => {
    const token = await sign("nobody.test@iimbg.ac.in");
    assert.equal((await call(demo, "/me", { token })).json.student, null);
    for (const p of ["/standing", "/today"]) assert.equal((await call(demo, p, { token })).status, 403);
    assert.equal((await mark(todays, "PRESENT", token)).status, 403);
  });

  console.log("marking");
  await check("PRESENT / OD / ABSENT round-trip, case-insensitive", async () => {
    for (const s of ["PRESENT", "od", "ABSENT"]) { assert.equal((await mark(todays, s)).status, 200); assert.equal(await markOf(todays), s.toUpperCase()); }
  });
  await check("CLEAR removes only the caller's mark, and is repeatable", async () => {
    for (let i = 0; i < 2; i++) assert.equal((await mark(todays, "CLEAR")).status, 200);
    assert.equal(await markOf(todays), null); assert.equal(await markOf(todays, ben), "PRESENT");
  });
  await check("bad input → 400 and nothing written", async () => {
    for (const body of ["", "null", "[]", "{", { sessionId: todays.id }, { sessionId: todays.id, status: "PRESNT" }, { sessionId: todays.id, status: ["PRESENT"] }, { sessionId: { not: "" }, status: "PRESENT" }, { status: "OD" }])
      assert.equal((await call(demo, "/attendance", { token: T, method: "POST", body })).status, 400, JSON.stringify(body));
    assert.equal(await markOf(todays), null);
  });
  await check("a studentId/email in the body is ignored", async () => {
    await call(demo, "/attendance", { token: T, body: { sessionId: todays.id, status: "ABSENT", studentId: ben.id, email: ben.email } });
    assert.equal(await markOf(todays), "ABSENT"); assert.equal(await markOf(todays, ben), "PRESENT");
  });
  await check("unknown class → 404; not enrolled → 403, for marking and clearing", async () => {
    assert.equal((await mark("nope", "PRESENT")).status, 404);
    for (const s of ["PRESENT", "CLEAR"]) assert.equal((await mark(foreign, s)).status, 403);
  });
  await check("once a section is chosen: other section hidden, unmarkable, but clearable", async () => {
    assert.equal((await mark(secB, "PRESENT")).status, 200); // before choosing, either is allowed
    await db.enrollment.updateMany({ where: { studentId: ana.id, courseId: split.id }, data: { section: "A" } });
    const { json } = await call(demo, "/today", { token: T });
    assert.deepEqual(json.needsSection, []); assert(!json.classes.some((c) => c.sessionId === secB.id));
    assert.equal((await mark(secB, "ABSENT")).status, 403); assert.equal(await markOf(secB), "PRESENT");
    assert.equal((await mark(secB, "CLEAR")).status, 200); assert.equal(await markOf(secB), null);
    assert.equal((await mark(secA, "PRESENT")).status, 200);
  });

  console.log("sign-in handoff");
  const start = (r, c) => `/api/mobile/auth/start?redirect_uri=${encodeURIComponent(r)}${c ? `&code_challenge=${c}` : ""}`;
  await check("only the app scheme, only with an S256 challenge", async () => {
    for (const r of ["https://evil.example/cb", "exp://evil.example/--/auth", "javascript:alert(1)", "nonsense"]) assert.equal((await fetch(prod + start(r, pkce().challenge), { redirect: "manual" })).status, 400, r);
    for (const c of ["", "short"]) assert.equal((await fetch(prod + start(REDIRECT, c), { redirect: "manual" })).status, 400);
  });
  await check("goes to Google restricted to the institute domain", async () => {
    const to = new URL((await browser(prod)(start(REDIRECT, pkce().challenge))).headers.get("location"));
    assert.equal(to.origin, "https://accounts.google.com"); assert.equal(to.searchParams.get("hd"), "iimbg.ac.in");
    assert(to.searchParams.get("redirect_uri").endsWith("/api/auth/callback/google"));
  });
  await check("cancelled Google sign-in returns to the app with an error, once", async () => {
    const b = browser(prod); await b(start(REDIRECT, pkce().challenge));
    const to = (await b("/api/mobile/auth/complete")).headers.get("location");
    assert(to.startsWith(REDIRECT + "?error=")); assert.equal((await b("/api/mobile/auth/complete")).status, 400);
  });
  const web = browser(demo);
  const { csrfToken } = await (await web("/api/auth/csrf")).json();
  await web("/api/auth/callback/credentials", { method: "POST", headers: { "content-type": "application/x-www-form-urlencoded" }, body: new URLSearchParams({ csrfToken, email: ana.email }) });
  await check("web session → code → token; the URL never carries the token", async () => {
    const { verifier, challenge } = pkce();
    const hop = (await web(start(REDIRECT, challenge))).headers.get("location");
    assert.equal(hop, "/api/mobile/auth/complete"); // relative: correct behind any proxy
    const back = new URL((await web(hop)).headers.get("location"));
    assert.equal(back.protocol, "iimbgattendance:"); assert.equal(back.searchParams.get("token"), null);
    const code = back.searchParams.get("code");
    assert.equal((await call(demo, "/me", { token: code })).status, 401);
    for (const v of [undefined, "", pkce().verifier]) assert.equal((await call(demo, "/auth/token", { body: { code, verifier: v } })).status, 400);
    const r = await call(demo, "/auth/token", { body: { code, verifier } });
    assert.equal(r.status, 200); assert.equal(r.json.me.student.id, ana.id);
    assert.equal((await call(demo, "/standing", { token: r.json.token })).status, 200);
    assert.equal((await call(demo, "/auth/token", { body: { code: r.json.token, verifier } })).status, 400);
  });
  await check("demo sign-in is absent unless DEMO_MODE=true", async () => {
    assert.equal((await call(prod, "/auth/demo", { body: { email: ana.email } })).status, 404);
    assert.equal((await call(demo, "/auth/demo", { body: { email: "x@gmail.com" } })).status, 400);
    assert.equal((await call(demo, "/auth/demo", { body: { email: " " + ana.email.toUpperCase() } })).json.me.student.id, ana.id);
  });
  await check("CORS on token routes, not on the cookie routes", async () => {
    for (const p of ["/standing", "/auth/token"]) { const r = await call(demo, p, { method: "OPTIONS" }); assert.equal(r.status, 204); assert.equal(r.headers.get("access-control-allow-origin"), "*"); }
    for (const p of ["/api/mobile/auth/start", "/api/mobile/auth/complete"]) assert.equal((await web(p)).headers.get("access-control-allow-origin"), null);
  });

  console.log("web self-mark (shares lib/self-mark)");
  await check("the site's own buttons still mark, and clear on a second press", async () => {
    const press = async (label) => {
      const html = await (await web("/student?tab=today")).text();
      const form = html.split("<form").find((f) => f.includes(`value="${todays.id}"`) && f.includes(`aria-label="${label}"`));
      assert(form, `no "${label}" button`);
      const fd = new FormData();
      for (const [tag] of form.matchAll(/<input[^>]*>/g)) fd.append(/name="([^"]*)"/.exec(tag)[1], /value="([^"]*)"/.exec(tag)?.[1] ?? "");
      return web("/student?tab=today", { method: "POST", body: fd });
    };
    await press("Mark present"); assert.equal(await markOf(todays), "PRESENT");
    await press("Clear present mark"); assert.equal(await markOf(todays), null);
  });
  console.log(`PASS: ${passed} checks`);
} finally {
  servers.forEach((s) => s.kill());
  await db.$disconnect();
}
