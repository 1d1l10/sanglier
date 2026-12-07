// node --test tests/*.test.mjs  ·  the subscribed calendar (iPhone / Google): private links and the .ics text
import test from "node:test";
import assert from "node:assert/strict";
process.env.STAFF_SECRET = "test-secret";
const { calToken, parseToken, calLinks, buildIcs } = await import("../netlify/lib/staff-calendar.mjs");

const ID = "recAbCdEfGh123456";
const cls = (o = {}) => ({ id: "recOcc0000000001", teacher: "Kike", date: "2027-01-15", start: "10:00", end: "12:00", wholeDay: false, block: false, done: false,
  booking: { ref: "ES-123", discipline: "Esquí", levelIn: "Azul", pax: 2, language: "Inglés", gear: "", meeting: "Baqueira 1500, Bosque", client: "Smith, John", wa: "+44 7000" }, ...o });

test("each person has a private link; changing the version gives a different one", () => {
  const a = calToken("p", ID, 0), b = calToken("p", ID, 1), team = calToken("t", ID, 0);
  assert.notEqual(a, b); assert.notEqual(a, team);
  assert.deepEqual(parseToken(a + ".ics"), { kind: "p", id: ID, sig: a.split(".")[2] });
  assert.equal(parseToken("p.recAbCdEfGh123456.xyz.ics"), null, "junk is refused");
  assert.equal(parseToken("../../etc"), null);
});

test("only Administración gets the whole-team link", () => {
  assert.ok(calLinks("https://x", { id: ID, role: "Administración" }, 0).team);
  assert.equal(calLinks("https://x", { id: ID, role: "Instructor" }, 0).team, undefined);
  assert.match(calLinks("https://x", { id: ID, role: "Instructor" }, 0).mine, /^https:\/\/x\/api\/staff\/cal\/p\.rec.+\.ics$/);
});

test("a class becomes an event in Madrid time, with two reminders and no phone number", () => {
  const ics = buildIcs({ items: [cls()], appUrl: "https://x/staff/", today: "2027-01-01" });
  const un = ics.replace(/\r\n /g, "");
  assert.ok(ics.split("\r\n").every(l => Buffer.byteLength(l) <= 75), "lines are folded at 75 bytes");
  assert.match(un, /DTSTART;TZID=Europe\/Madrid:20270115T100000/);
  assert.match(un, /DTEND;TZID=Europe\/Madrid:20270115T120000/);
  assert.match(un, /SUMMARY:Esquí · Smith\\, John/);
  assert.match(un, /LOCATION:Baqueira 1500\\, Bosque/);
  assert.match(un, /TRIGGER:-PT900M/, "the evening before at 19:00 (10:00 + 5 h)");
  assert.match(un, /TRIGGER:-PT60M/);
  assert.doesNotMatch(un, /7000/, "client phone numbers stay in the app");
  assert.match(un, /BEGIN:VTIMEZONE/);
});

test("team feed: teacher in the title, no reminders, no blocks; past or finished classes get no reminders", () => {
  const items = [cls(), cls({ id: "recBlk", block: true, booking: undefined, wholeDay: true, start: "", end: "", reason: "Médico" })];
  const team = buildIcs({ items, team: true, today: "2027-01-01" }).replace(/\r\n /g, "");
  assert.match(team, /SUMMARY:Kike · Esquí/); assert.doesNotMatch(team, /VALARM|No disponible/);
  const mine = buildIcs({ items, today: "2027-01-01" }).replace(/\r\n /g, "");
  assert.match(mine, /DTSTART;VALUE=DATE:20270115/); assert.match(mine, /SUMMARY:No disponible · Médico/);
  assert.doesNotMatch(buildIcs({ items: [cls()], today: "2027-02-01" }), /VALARM/);
  assert.doesNotMatch(buildIcs({ items: [cls({ done: true })], today: "2027-01-01" }), /VALARM/);
});
