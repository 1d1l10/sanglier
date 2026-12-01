// Eth Sànglier · teachers ask to cancel a class, Administración (Xema, Laia) decides.
//
//   1. The teacher taps "No puedo dar esta clase" on the class: reason, this day only or the rest of the booking, a note.
//      -> one row in the Airtable table "Cancelaciones" (Estado = Pendiente), a line in the booking's internal notes,
//         and a push to every admin (marked URGENTE when the class is within 48 h).
//   2. An admin reviews it in the app (Panel) and picks one of:
//        reassign  pass the class(es) to another teacher (refused if that teacher is busy)
//        cancel    the class(es) are removed from the schedule; if the booking is left with no classes it becomes "Cancelada"
//        reject    the class stays as it is
//      -> the teacher gets a push with the answer (and the new teacher one with the new class).
//   The teacher can withdraw a request while it is still pending.
//
// The table is created automatically the first time it is needed (needs a token with schema.bases:write).
// If the token cannot do that, create it by hand with the columns in COLS (all plain text is fine).
import { T, F, ADMIN, OCC, env, at, listAll, getRow, addDays, madridToday, madridHM, toMin, sel, firstName } from "./staff-core.mjs";
import { Refused, conflicts, refreshBooking, appendNote } from "./staff-classes.mjs";
import { recipients, alertAdmins } from "./staff-notify.mjs";
import { pushTo } from "./staff-push.mjs";

export const TABLE = "Cancelaciones";
export const REASONS = ["Estoy enfermo/a", "Lesión", "Asunto personal", "El cliente no puede venir", "Mal tiempo o pistas cerradas", "Otro"];
export const STATES = { pending: "Pendiente", cancel: "Anulada", reassign: "Pasada a otro profe", reject: "Rechazada", withdrawn: "Retirada" };
const COLS = ["Resumen", "Estado", "Profesor", "Clases", "Fechas", "Primera fecha", "Cliente", "Referencia", "Reserva", "WhatsApp cliente",
  "Motivo", "Nota", "Pedida el", "Decisión", "Nuevo profesor", "Revisada por", "Revisada el"];
const MON = ["ene", "feb", "mar", "abr", "may", "jun", "jul", "ago", "sep", "oct", "nov", "dic"];
const short = d => `${+d.slice(8)} ${MON[+d.slice(5, 7) - 1]}`;
const clean = (s, n) => String(s || "").replace(/[\u0000-\u001f]+/g, " ").trim().slice(0, n);
export const isUrgent = (firstDate, today = madridToday()) => firstDate <= addDays(today, 2);

/* ---------- the table ---------- */
let tableOk = false;
async function createTable() {
  const choices = Object.values(STATES).map(name => ({ name }));
  await at(`../meta/bases/${env("AIRTABLE_BASE_ID")}/tables`, { method: "POST", body: { name: TABLE, description: "Peticiones de los profes para anular o pasar una clase (app del equipo).",
    fields: COLS.map(name => name === "Estado" ? { name, type: "singleSelect", options: { choices } }
      : ["Nota", "Decisión", "Fechas"].includes(name) ? { name, type: "multilineText" } : { name, type: "singleLineText" }) } });
}
/** Runs fn against the table; if the table does not exist yet, tries to create it once and runs fn again. */
async function withTable(fn) {
  try { const r = await fn(); tableOk = true; return r; }
  catch (e) {
    if (tableOk || ![403, 404].includes(e.status)) throw e;      // Airtable answers 403/404 when the table does not exist
    try { await createTable(); }
    catch (c) {
      if (/duplicate|already|exist/i.test(c.message)) { tableOk = true; throw e; }   // the table is there: the problem was something else
      console.error("cancel table: could not create it", c.message);
      throw new Refused(503, `Falta la tabla «${TABLE}» en Airtable. Pide a Laia o Xema que la creen (está explicado en LEEME.txt).`);
    }
    tableOk = true; return fn();
  }
}
const toReq = r => {
  const f = r.fields;
  return { id: r.id, state: sel(f["Estado"]) || STATES.pending, teacher: f["Profesor"] || "", occIds: String(f["Clases"] || "").split(",").map(s => s.trim()).filter(Boolean),
    dates: String(f["Fechas"] || "").split("\n").filter(Boolean), first: f["Primera fecha"] || "", client: f["Cliente"] || "", ref: f["Referencia"] || "",
    resId: f["Reserva"] || "", clientWa: f["WhatsApp cliente"] || "", reason: f["Motivo"] || "", note: f["Nota"] || "", at: f["Pedida el"] || "",
    decision: f["Decisión"] || "", newTeacher: f["Nuevo profesor"] || "", by: f["Revisada por"] || "", reviewedAt: f["Revisada el"] || "" };
};
async function readReqs(formula) {
  return (await withTable(() => listAll(encodeURIComponent(TABLE), { filterByFormula: formula, "sort[0][field]": "Pedida el", "sort[0][direction]": "desc" }, { byName: true }))).map(toReq);
}
async function getReq(id) {
  if (!/^rec[A-Za-z0-9]{14}$/.test(String(id))) throw new Refused(400, "Petición no válida.");
  return toReq(await withTable(() => at(`${encodeURIComponent(TABLE)}/${id}`)));
}
async function patchReq(id, fields) {
  await at(encodeURIComponent(TABLE), { method: "PATCH", body: { typecast: true, records: [{ id, fields }] } });
}

/** Pending requests + the ones decided in the last 10 days. Teachers only get their own. */
export async function listRequests(me) {
  const since = addDays(madridToday(), -10);
  const mine = me.role === ADMIN ? "" : `, {Profesor}='${String(me.name).replace(/'/g, "\\'")}'`;
  const all = await readReqs(`AND(OR({Estado}='${STATES.pending}', IS_AFTER({Pedida el}, '${since}'))${mine})`);
  const today = madridToday();
  return all.map(r => ({ ...r, urgent: r.state === STATES.pending && !!r.first && isUrgent(r.first, today) }))
    .sort((a, b) => (a.state === STATES.pending) === (b.state === STATES.pending) ? 0 : a.state === STATES.pending ? -1 : 1);
}

/* ---------- the classes concerned ---------- */
async function classesOf(me, occId, scope) {
  const r = await getRow(occId), f = r.fields, resId = (f[F.oRes] || [])[0], teacher = sel(f[F.oProf]);
  if (!resId) throw new Refused(400, "Eso es un bloqueo, no una clase. Quítalo tú mismo.");
  if (me.role !== ADMIN && teacher !== me.name) throw new Refused(403, "Esa clase no es tuya.");
  if (f[F.oDone]) throw new Refused(400, "Esa clase ya está cerrada.");
  const today = madridToday();
  if (f[F.oDate] < today || (f[F.oDate] === today && f[F.oEnd] && toMin(f[F.oEnd]) <= toMin(madridHM()))) throw new Refused(400, "Esa clase ya ha pasado.");
  let rows = [{ id: occId, date: f[F.oDate], start: f[F.oStart] || "", end: f[F.oEnd] || "" }];
  if (scope === "rest") {
    const res = await at(`${T.res}/${resId}`, { params: { returnFieldsByFieldId: "true" } });
    const ids = res.fields[F.rSlots] || [];
    const recs = [];
    for (let i = 0; i < ids.length; i += 40) recs.push(...await listAll(T.occ, { filterByFormula: `OR(${ids.slice(i, i + 40).map(x => `RECORD_ID()='${x}'`).join(",")})`,
      "fields[]": [F.oDate, F.oProf, F.oStart, F.oEnd, F.oDone] }));
    rows = recs.filter(x => sel(x.fields[F.oProf]) === teacher && !x.fields[F.oDone] && x.fields[F.oDate] >= f[F.oDate])
      .map(x => ({ id: x.id, date: x.fields[F.oDate], start: x.fields[F.oStart] || "", end: x.fields[F.oEnd] || "" }));
    if (!rows.some(x => x.id === occId)) rows.push({ id: occId, date: f[F.oDate], start: f[F.oStart] || "", end: f[F.oEnd] || "" });
  }
  rows.sort((a, b) => (a.date + a.start).localeCompare(b.date + b.start));
  return { resId, teacher, client: f[F.oClient] || "", rows };
}
const lineOf = x => `${x.date} ${x.start}-${x.end}`;
const human = rows => rows.map(x => `${short(x.date)} ${x.start}-${x.end}`).join(", ");

/* ---------- 1. the teacher asks ---------- */
export async function requestCancel(me, body) {
  if (me.role === OCC) throw new Refused(403, "Este perfil no puede pedir cancelaciones. Habla con Laia.");
  const reason = String(body.reason || "");
  if (!REASONS.includes(reason)) throw new Refused(400, "Elige el motivo.");
  const note = clean(body.note, 500);
  if (reason === "Otro" && note.length < 3) throw new Refused(400, "Cuéntale a Laia el motivo en la nota.");
  const scope = body.scope === "rest" ? "rest" : "one";
  const c = await classesOf(me, String(body.occId || ""), scope);
  const open = await readReqs(`{Estado}='${STATES.pending}'`);
  if (open.some(r => r.occIds.some(id => c.rows.some(x => x.id === id)))) throw new Refused(409, "Ya hay una petición pendiente para esta clase. Laia la está mirando.");
  const res = await at(`${T.res}/${c.resId}`, { params: { returnFieldsByFieldId: "true" } });
  const ref = res.fields[F.rRef] || "", wa = res.fields[F.rWa] || "";
  const first = c.rows[0].date, urgent = isUrgent(first);
  const summary = `${c.teacher} · ${c.client} · ${human(c.rows)}`.slice(0, 200);
  const rec = await withTable(() => at(encodeURIComponent(TABLE), { method: "POST", body: { typecast: true, records: [{ fields: {
    "Resumen": summary, "Estado": STATES.pending, "Profesor": c.teacher, "Clases": c.rows.map(x => x.id).join(","), "Fechas": c.rows.map(lineOf).join("\n"),
    "Primera fecha": first, "Cliente": c.client, "Referencia": ref, "Reserva": c.resId, "WhatsApp cliente": wa,
    "Motivo": reason, "Nota": note, "Pedida el": new Date().toISOString() } }] } }));
  try { await appendNote(c.resId, me.name, `pide anular ${human(c.rows)} · ${reason}${note ? " · " + note : ""} · ${ref}`); } catch (e) { console.error("cancel note", e.message); }
  await alertAdmins(`${urgent ? "URGENTE · " : ""}${firstName(c.teacher)} no puede dar una clase`,
    `${c.client} · ${human(c.rows)} · ${reason}. Revísalo en el Panel.`);
  return { id: rec.records[0].id, urgent, classes: c.rows.length };
}

/** The teacher changes their mind (only while pending). */
export async function withdrawCancel(me, id) {
  const r = await getReq(id);
  if (r.teacher !== me.name && me.role !== ADMIN) throw new Refused(403, "Esa petición no es tuya.");
  if (r.state !== STATES.pending) throw new Refused(409, `Esa petición ya está ${r.state.toLowerCase()}.`);
  await patchReq(id, { "Estado": STATES.withdrawn, "Revisada por": me.name, "Revisada el": new Date().toISOString() });
  if (r.resId) try { await appendNote(r.resId, me.name, `retira la petición de anular ${r.dates.map(d => short(d.slice(0, 10)) + d.slice(10)).join(", ")}`); } catch {}
  return { ok: true };
}

/* ---------- 2. Administración decides ---------- */
export async function decideCancel(me, id, body) {
  if (me.role !== ADMIN) throw new Refused(403, "Solo Xema o Laia deciden las cancelaciones.");
  const action = body.action;
  if (!["cancel", "reassign", "reject"].includes(action)) throw new Refused(400, "Elige qué hacer con la clase.");
  const comment = clean(body.comment, 500);
  const r = await getReq(id);
  if (r.state !== STATES.pending) throw new Refused(409, `Esa petición ya está ${r.state.toLowerCase()}.`);
  // the classes as they are now (some may have been closed, moved or deleted in the meantime)
  const live = [];
  for (const occId of r.occIds) {
    try { const x = (await getRow(occId)).fields; if (!x[F.oDone] && sel(x[F.oProf]) === r.teacher) live.push({ id: occId, date: x[F.oDate], start: x[F.oStart] || "", end: x[F.oEnd] || "" }); }
    catch (e) { if (e.status !== 404) throw e; }
  }
  if (action !== "reject" && !live.length) throw new Refused(409, "Esas clases ya no están en la agenda de ese profe. Recházala o retírala.");
  const people = await recipients();
  const teacherP = people.find(p => p.name === r.teacher);
  let newTeacher = "", bookingCancelled = false, decision = comment;
  if (action === "reassign") {
    newTeacher = String(body.teacher || "");
    const np = people.find(p => p.name === newTeacher && p.role !== OCC);
    if (!np || newTeacher === r.teacher) throw new Refused(400, "Elige a qué profe se la pasas.");
    await conflicts(newTeacher, live, []);
    for (let i = 0; i < live.length; i += 10)
      await at(T.occ, { method: "PATCH", body: { typecast: true, records: live.slice(i, i + 10).map(x => ({ id: x.id, fields: { [F.oProf]: newTeacher } })) } });
    if (r.resId) { await refreshBooking(r.resId); await appendNote(r.resId, me.name, `pasa ${human(live)} de ${r.teacher} a ${newTeacher}${r.ref ? " · " + r.ref : ""}`); }
    try { await pushTo(np, { title: "Nueva clase para ti", body: `${r.client} · ${human(live)}. Te la pasa ${firstName(me.name)}.`, url: "/staff/", tag: "cxl-" + id + "-new" }); } catch (e) { console.error("push new teacher", e.message); }
  }
  if (action === "cancel") {
    for (const x of live) await at(`${T.occ}/${x.id}`, { method: "DELETE" });
    if (r.resId) {
      const res = await at(`${T.res}/${r.resId}`, { params: { returnFieldsByFieldId: "true" } });
      if (!(res.fields[F.rSlots] || []).length) {
        await at(T.res, { method: "PATCH", body: { typecast: true, records: [{ id: r.resId, fields: { [F.rState]: "Cancelada" } }] } });
        bookingCancelled = true;
      } else await refreshBooking(r.resId);
      await appendNote(r.resId, me.name, `anula ${human(live)} de ${r.teacher}${bookingCancelled ? " · reserva sin clases: Cancelada, revisa si hay que devolver la señal" : ""}${r.ref ? " · " + r.ref : ""}`);
    }
  }
  await patchReq(id, { "Estado": STATES[action], "Decisión": decision, "Nuevo profesor": newTeacher, "Revisada por": me.name, "Revisada el": new Date().toISOString() });
  const answer = action === "reject" ? `Laia no puede anularla: la clase sigue siendo tuya.${comment ? " " + comment : ""}`
    : action === "reassign" ? `Hecho: ${human(live)} pasa a ${newTeacher}.${comment ? " " + comment : ""}`
    : `Hecho: ${human(live)} queda anulada.${comment ? " " + comment : ""}`;
  if (teacherP) try { await pushTo(teacherP, { title: action === "reject" ? "Tu clase sigue en pie" : "Cancelación aceptada", body: `${r.client} · ${answer}`, url: "/staff/", tag: "cxl-" + id }); } catch (e) { console.error("push teacher", e.message); }
  return { ok: true, state: STATES[action], classes: live.length, newTeacher, bookingCancelled, clientWa: r.clientWa, client: r.client, dates: live.map(lineOf) };
}
