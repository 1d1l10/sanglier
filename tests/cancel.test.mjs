// node --test tests/*.test.mjs  ·  "no puedo dar esta clase": teacher asks, admin decides. Fake Airtable in memory, no network.
import test from "node:test";
import assert from "node:assert/strict";

process.env.AIRTABLE_TOKEN = "test"; process.env.AIRTABLE_BASE_ID = "appTEST"; process.env.STAFF_SECRET = "test-secret-123";
const { T, F } = await import("../netlify/lib/staff-core.mjs");
const C = await import("../netlify/lib/staff-cancel.mjs");

const later = n => { const d = new Date(); d.setUTCDate(d.getUTCDate() + n); return new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/Madrid" }).format(d); };
const OCC_ID = { Cliente: F.oClient, Fecha: F.oDate, Profesor: F.oProf, Inicio: F.oStart, Fin: F.oEnd, Reserva: F.oRes, Hecha: F.oDone };
const toIds = f => Object.fromEntries(Object.entries(f).map(([k, v]) => [OCC_ID[k] || k, v]));
const toNames = f => Object.fromEntries(Object.entries(f).map(([k, v]) => [Object.keys(OCC_ID).find(n => OCC_ID[n] === k) || k, v]));

let db, created, tableMissing;
const RID = n => "rec" + String(n).padStart(14, "0");
function reset(missing = false) {
  tableMissing = missing; created = 0;
  const occ = (n, date, teacher, start, end, res, extra = {}) => ({ id: RID(n), fields: { Cliente: "Marta", Fecha: date, Profesor: teacher, Inicio: start, Fin: end, Reserva: [res], ...extra } });
  db = {
    [T.prof]: [
      { id: RID(901), fields: { Nombre: "Laia", Rol: "Administración", Activo: true, Avisos: [] } },
      { id: RID(902), fields: { Nombre: "Jasone", Rol: "Instructor", Activo: true, Avisos: [] } },
      { id: RID(903), fields: { Nombre: "Kike", Rol: "Instructor", Activo: true, Avisos: [] } },
      { id: RID(904), fields: { Nombre: "Sanglier", Rol: "Ocasional", Activo: true, Avisos: [] } },
    ],
    [T.occ]: [
      occ(1, later(5), "Jasone", "10:00", "12:00", RID(100)),
      occ(2, later(6), "Jasone", "10:00", "12:00", RID(100)),
      occ(3, later(7), "Jasone", "10:00", "12:00", RID(100)),
      occ(4, later(6), "Kike", "11:00", "13:00", RID(200), { Cliente: "Pau" }),       // Kike busy on day 2
      occ(5, later(-1), "Jasone", "10:00", "12:00", RID(100)),                       // past
    ],
    [T.res]: [
      { id: RID(100), fields: { [F.rRef]: "MAN-001", [F.rName]: "Marta", [F.rWa]: "https://wa.me/34600000000", [F.rSlots]: [RID(5), RID(1), RID(2), RID(3)], [F.rNotes]: "", [F.rState]: "Confirmada" } },
      { id: RID(200), fields: { [F.rRef]: "MAN-002", [F.rName]: "Pau", [F.rSlots]: [RID(4)], [F.rNotes]: "" } },
    ],
    Cancelaciones: [],
  };
}
let seq = 500;
const between = (f, d) => { const a = f.match(/IS_AFTER\(\{Fecha\}, '([^']+)'\)/), b = f.match(/IS_BEFORE\(\{Fecha\}, '([^']+)'\)/); return (!a || d > a[1]) && (!b || d < b[1]); };
function match(table, f) {
  const rows = db[table];
  if (!f) return rows;
  const ids = [...f.matchAll(/RECORD_ID\(\)='([^']+)'/g)].map(m => m[1]);
  if (ids.length) return rows.filter(r => ids.includes(r.id));
  if (table === T.occ) { const who = [...f.matchAll(/\{Profesor\}='([^']+)'/g)].map(m => m[1]); return rows.filter(r => who.includes(r.fields.Profesor) && between(f, r.fields.Fecha)); }
  if (table === "Cancelaciones") {
    const who = f.match(/\{Profesor\}='([^']+)'/)?.[1];
    const onlyPending = !/IS_AFTER/.test(f);
    return rows.filter(r => (!onlyPending || r.fields.Estado === "Pendiente") && (!who || r.fields.Profesor === who));
  }
  return rows;
}
globalThis.fetch = async (url, init = {}) => {
  const u = new URL(url), parts = u.pathname.split("/").map(decodeURIComponent);
  const ok = d => new Response(JSON.stringify(d), { status: 200 });
  const nf = () => new Response('{"error":{"type":"TABLE_NOT_FOUND","message":"Could not find table"}}', { status: 404 });
  const method = init.method || "GET", body = init.body ? JSON.parse(init.body) : null;
  if (parts[2] === "meta") { created++; tableMissing = false; return ok({ id: "tblNEW" }); }
  const [, , , table, rec] = parts;
  if (table === "Cancelaciones" && tableMissing) return nf();
  const byId = !!u.searchParams.get("returnFieldsByFieldId");
  const shape = r => ({ id: r.id, fields: table === T.occ && byId ? toIds(r.fields) : r.fields });
  const store = f => table === T.occ ? toNames(f) : f;
  if (method === "GET" && rec) { const r = db[table].find(x => x.id === rec); return r ? ok(shape(r)) : new Response('{"error":"NOT_FOUND"}', { status: 404 }); }
  if (method === "GET") return ok({ records: match(table, u.searchParams.get("filterByFormula")).map(shape) });
  if (method === "POST") { const out = body.records.map(r => { const row = { id: RID(seq++), fields: store(r.fields) }; db[table].push(row); return row; }); return ok({ records: out }); }
  if (method === "PATCH") { for (const r of body.records) Object.assign(db[table].find(x => x.id === r.id).fields, store(r.fields)); return ok({ records: [] }); }
  if (method === "DELETE") {
    db[table] = db[table].filter(x => x.id !== rec);
    if (table === T.occ) for (const r of db[T.res]) r.fields[F.rSlots] = (r.fields[F.rSlots] || []).filter(x => x !== rec);   // linked field follows
    return ok({ deleted: true });
  }
  throw new Error("unhandled " + method + " " + url);
};
const jasone = { name: "Jasone", role: "Instructor" }, kike = { name: "Kike", role: "Instructor" }, laia = { name: "Laia", role: "Administración" };
const occOf = n => db[T.occ].find(r => r.id === RID(n));

test("a teacher asks: the table is created the first time, the booking gets a note", async () => {
  reset(true);
  const r = await C.requestCancel(jasone, { occId: RID(1), reason: "Estoy enfermo/a", note: "fiebre", scope: "one" });
  assert.equal(created, 1, "table created once");
  assert.equal(r.classes, 1);
  const row = db.Cancelaciones[0].fields;
  assert.equal(row.Estado, "Pendiente"); assert.equal(row.Clases, RID(1)); assert.equal(row.Referencia, "MAN-001");
  assert.match(db[T.res][0].fields[F.rNotes], /Jasone · pide anular .* Estoy enfermo\/a · fiebre/);
  await assert.rejects(C.requestCancel(jasone, { occId: RID(1), reason: "Lesión" }), /Ya hay una petición pendiente/);
});

test("only your own future classes, with a reason; 'rest' takes the later days of the same booking", async () => {
  reset();
  await assert.rejects(C.requestCancel(kike, { occId: RID(1), reason: "Lesión" }), /no es tuya/);
  await assert.rejects(C.requestCancel(jasone, { occId: RID(5), reason: "Lesión" }), /ya ha pasado/);
  await assert.rejects(C.requestCancel(jasone, { occId: RID(1), reason: "Porque sí" }), /Elige el motivo/);
  await assert.rejects(C.requestCancel({ name: "Sanglier", role: "Ocasional" }, { occId: RID(1), reason: "Lesión" }), /perfil/);
  const r = await C.requestCancel(jasone, { occId: RID(2), reason: "Asunto personal", scope: "rest" });
  assert.equal(r.classes, 2, "day 2 and day 3, not the past day nor day 1");
  assert.equal(db.Cancelaciones[0].fields.Clases, `${RID(2)},${RID(3)}`);
  const o = await C.requestCancel(jasone, { occId: RID(1), reason: "Otro" });   // one tap: no note needed, not even for "Otro"
  assert.equal(o.classes, 1);
});

test("admin passes it to another teacher: refused if busy, moved if free", async () => {
  reset();
  await C.requestCancel(jasone, { occId: RID(2), reason: "Lesión", scope: "rest" });
  const id = db.Cancelaciones[0].id;
  await assert.rejects(C.decideCancel(jasone, id, { action: "cancel" }), /Solo Xema o Laia/);
  await assert.rejects(C.decideCancel(laia, id, { action: "reassign", teacher: "Kike" }), /Kike ya tiene una clase/);
  assert.equal(occOf(2).fields.Profesor, "Jasone", "nothing changed after the refusal");
  assert.equal(db.Cancelaciones[0].fields.Estado, "Pendiente");
  db[T.occ] = db[T.occ].filter(r => r.id !== RID(4));                                   // Kike is free now
  const r = await C.decideCancel(laia, id, { action: "reassign", teacher: "Kike", comment: "Mejórate" });
  assert.equal(r.classes, 2); assert.equal(occOf(2).fields.Profesor, "Kike"); assert.equal(occOf(3).fields.Profesor, "Kike");
  assert.equal(occOf(1).fields.Profesor, "Jasone", "day 1 was not part of the request");
  assert.equal(db.Cancelaciones[0].fields.Estado, "Pasada a otro profe"); assert.equal(db.Cancelaciones[0].fields["Nuevo profesor"], "Kike");
  await assert.rejects(C.decideCancel(laia, id, { action: "reject" }), /ya está/);
});

test("admin cancels: classes leave the schedule; a booking with no classes left becomes Cancelada", async () => {
  reset();
  await C.requestCancel(jasone, { occId: RID(1), reason: "El cliente no puede venir" });
  let r = await C.decideCancel(laia, db.Cancelaciones[0].id, { action: "cancel" });
  assert.equal(r.bookingCancelled, false); assert.ok(!occOf(1)); assert.equal(r.clientWa, "https://wa.me/34600000000");
  await C.requestCancel(jasone, { occId: RID(2), reason: "El cliente no puede venir", scope: "rest" });
  db[T.res][0].fields[F.rSlots] = db[T.res][0].fields[F.rSlots].filter(x => x !== RID(5));   // only future classes left
  r = await C.decideCancel(laia, db.Cancelaciones.find(x => x.fields.Estado === "Pendiente").id, { action: "cancel" });
  assert.equal(r.bookingCancelled, true); assert.equal(db[T.res][0].fields[F.rState], "Cancelada");
});

test("the teacher can withdraw while pending; lists show only your own unless admin", async () => {
  reset();
  await C.requestCancel(jasone, { occId: RID(1), reason: "Lesión" });
  const id = db.Cancelaciones[0].id;
  await assert.rejects(C.withdrawCancel(kike, id), /no es tuya/);
  assert.equal((await C.listRequests(kike)).length, 0);
  assert.equal((await C.listRequests(laia)).length, 1);
  await C.withdrawCancel(jasone, id);
  assert.equal(db.Cancelaciones[0].fields.Estado, "Retirada");
  await assert.rejects(C.decideCancel(laia, id, { action: "cancel" }), /ya está retirada/);
});
