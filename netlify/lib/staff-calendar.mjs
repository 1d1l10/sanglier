// Eth Sànglier · classes in the phone's own calendar (iPhone, Google, Outlook) through a subscribed iCal link.
//
// Each person gets a private link: /api/staff/cal/p.<record id>.<signature>.ics
// Administración can also get one with the whole team:    /api/staff/cal/t.<record id>.<signature>.ics
// The signature is an HMAC of the record id and the number in Profesores ▸ "Calendario" (missing = 0).
// "Cambiar enlace" in the app adds 1 to that number, so the old link stops working at once.
// The link also stops working when the profile is deactivated, and when STAFF_SECRET changes.
// The calendar is read only: classes are changed in the app, and the phone picks the change up on its next refresh.
import crypto from "node:crypto";
import { T, ADMIN, OCC, env, at, listAll, rowsFor, addDays, madridToday, isHM, toMin, sel, F } from "./staff-core.mjs";

export const FIELD = "Calendario";
const PAST_DAYS = 14, NEXT_DAYS = 150;

/* ---------------- private links ---------------- */
const calKey = () => Buffer.from(crypto.hkdfSync("sha256", String(env("STAFF_SECRET")), "eth-sanglier", "calendar-feed", 32));
const mac = (kind, id, ver) => crypto.createHmac("sha256", calKey()).update(`cal|${kind}|${id}|${Number(ver) || 0}`).digest("hex").slice(0, 32);
export const calToken = (kind, id, ver) => `${kind}.${id}.${mac(kind, id, ver)}`;
export function parseToken(raw) {
  const m = /^([pt])\.(rec[A-Za-z0-9]{14})\.([a-f0-9]{32})(?:\.ics)?$/.exec(String(raw || ""));
  return m ? { kind: m[1], id: m[2], sig: m[3] } : null;
}
const sameSig = (a, b) => a.length === b.length && crypto.timingSafeEqual(Buffer.from(a), Buffer.from(b));

/** Links for one person: { mine, team? } as https URLs (the app turns them into webcal:// for iPhone). */
export function calLinks(origin, me, ver) {
  const u = k => `${origin}/api/staff/cal/${calToken(k, me.id, ver)}.ics`;
  return { mine: u("p"), ...(me.role === ADMIN ? { team: u("t") } : {}) };
}
export async function readVersion(id) {
  const r = await at(`${T.prof}/${id}`);
  return Number(r.fields[FIELD]) || 0;
}
/** New links for this person; the old ones stop working. Creates the "Calendario" field the first time if it can. */
export async function bumpVersion(id) {
  const next = (await readVersion(id)) + 1;
  const write = () => at(T.prof, { method: "PATCH", body: { records: [{ id, fields: { [FIELD]: next } }] } });
  try { await write(); }
  catch (e) {
    if (!/unknown field|UNKNOWN_FIELD/i.test(e.message)) throw e;
    try {
      await at(`../meta/bases/${env("AIRTABLE_BASE_ID")}/tables/${T.prof}/fields`, { method: "POST", body: {
        name: FIELD, type: "number", options: { precision: 0 }, description: "Versión del enlace de calendario del móvil. Súmale 1 para anular el enlace actual." } });
    } catch (e2) {
      throw Object.assign(new Error(`Falta la columna "${FIELD}" (número) en la tabla Profesores de Airtable. Créala y vuelve a intentarlo.`), { status: 400 });
    }
    await write();
  }
  return next;
}

/* ---------------- the feed itself (public URL, the signature is the key) ---------------- */
export async function serveFeed(raw, origin) {
  const notFound = () => new Response("Este enlace de calendario ya no es válido. Pide uno nuevo en la app del equipo.", { status: 404, headers: { "content-type": "text/plain; charset=utf-8" } });
  const t = parseToken(raw);
  if (!t) return notFound();
  let pr; try { pr = await at(`${T.prof}/${t.id}`); } catch { return notFound(); }
  const f = pr.fields, role = sel(f["Rol"]) || "Instructor";
  if (!f["Activo"] || role === OCC) return notFound();
  if (!sameSig(t.sig, mac(t.kind, t.id, f[FIELD]))) return notFound();
  if (t.kind === "t" && role !== ADMIN) return notFound();

  const me = { id: t.id, name: f["Nombre"], role };
  const from = addDays(madridToday(), -PAST_DAYS), to = addDays(madridToday(), NEXT_DAYS);
  let names = [me.name];
  if (t.kind === "t") names = (await listAll(T.prof, { filterByFormula: "{Activo}", "fields[]": [F.pName] })).map(r => r.fields[F.pName]).filter(Boolean);
  const items = names.length ? await rowsFor(names, from, to, me) : [];
  const body = buildIcs({ items, team: t.kind === "t", name: me.name, appUrl: `${origin}/staff/`, today: madridToday() });
  return new Response(body, { headers: {
    "content-type": "text/calendar; charset=utf-8",
    "content-disposition": `inline; filename="eth-sanglier${t.kind === "t" ? "-equipo" : ""}.ics"`,
    "cache-control": "private, max-age=300",
  } });
}

/* ---------------- iCalendar text (RFC 5545) ---------------- */
const escText = s => String(s ?? "").replace(/\\/g, "\\\\").replace(/;/g, "\\;").replace(/,/g, "\\,").replace(/\r?\n/g, "\\n");
// lines longer than 75 bytes are folded; never cut a UTF-8 character in two
function fold(line) {
  const out = []; let cur = "", bytes = 0;
  for (const ch of line) {
    const n = Buffer.byteLength(ch);
    if (bytes + n > (out.length ? 74 : 75)) { out.push(cur); cur = ""; bytes = 0; }
    cur += ch; bytes += n;
  }
  out.push(cur);
  return out.join("\r\n ");
}
const dt = (date, hm) => `${date.replace(/-/g, "")}T${hm.replace(":", "")}00`;
const dOnly = date => date.replace(/-/g, "");
const stamp = () => new Date().toISOString().replace(/[-:]/g, "").replace(/\.\d+/, "");

const MADRID = [
  "BEGIN:VTIMEZONE", "TZID:Europe/Madrid", "X-LIC-LOCATION:Europe/Madrid",
  "BEGIN:DAYLIGHT", "TZOFFSETFROM:+0100", "TZOFFSETTO:+0200", "TZNAME:CEST", "DTSTART:19700329T020000", "RRULE:FREQ=YEARLY;BYMONTH=3;BYDAY=-1SU", "END:DAYLIGHT",
  "BEGIN:STANDARD", "TZOFFSETFROM:+0200", "TZOFFSETTO:+0100", "TZNAME:CET", "DTSTART:19701025T030000", "RRULE:FREQ=YEARLY;BYMONTH=10;BYDAY=-1SU", "END:STANDARD",
  "END:VTIMEZONE",
];

function alarm(minutesBefore, text) {
  return ["BEGIN:VALARM", "ACTION:DISPLAY", `DESCRIPTION:${escText(text)}`, `TRIGGER:-PT${minutesBefore}M`, "END:VALARM"];
}

/** items: rows as rowsFor() returns them. team: whole-team feed (no blocks, no alarms). */
export function buildIcs({ items, team = false, name = "", appUrl = "", today = "" }) {
  const now = stamp();
  const L = [
    "BEGIN:VCALENDAR", "VERSION:2.0", "PRODID:-//Eth Sanglier//App del equipo//ES", "CALSCALE:GREGORIAN", "METHOD:PUBLISH",
    `X-WR-CALNAME:${escText(team ? "Eth Sànglier · Equipo" : "Eth Sànglier · Mis clases")}`,
    "X-WR-TIMEZONE:Europe/Madrid", "REFRESH-INTERVAL;VALUE=DURATION:PT1H", "X-PUBLISHED-TTL:PT1H",
    ...MADRID,
  ];
  for (const c of items) {
    if (c.block && team) continue;
    const timed = isHM(c.start) && isHM(c.end) && toMin(c.end) > toMin(c.start);
    if (!timed && !c.wholeDay) continue;
    const ev = ["BEGIN:VEVENT", `UID:${c.id}@ethsanglierskischool.com`, `DTSTAMP:${now}`];
    if (timed) ev.push(`DTSTART;TZID=Europe/Madrid:${dt(c.date, c.start)}`, `DTEND;TZID=Europe/Madrid:${dt(c.date, c.end)}`);
    else ev.push(`DTSTART;VALUE=DATE:${dOnly(c.date)}`, `DTEND;VALUE=DATE:${dOnly(addDays(c.date, 1))}`);

    if (c.block) {
      ev.push(`SUMMARY:${escText("No disponible" + (c.reason ? ` · ${c.reason}` : ""))}`, "TRANSP:OPAQUE");
    } else {
      const b = c.booking || {};
      const what = [b.discipline, b.client].filter(Boolean).join(" · ") || "Clase";
      ev.push(`SUMMARY:${escText(`${c.done ? "✓ " : ""}${team ? `${c.teacher} · ` : ""}${what}`)}`);
      if (b.meeting) ev.push(`LOCATION:${escText(b.meeting)}`);
      const desc = [
        team ? `Profe: ${c.teacher}` : "",
        b.client ? `Cliente: ${b.client}` : "",
        b.discipline ? `Clase: ${b.discipline}` : "",
        b.levelIn ? `Nivel: ${b.levelIn}` : "",
        b.pax ? `Personas: ${b.pax}` : "",
        b.language ? `Idioma: ${b.language}` : "",
        b.gear ? `Material: ${b.gear}` : "",
        b.meeting ? `Punto de encuentro: ${b.meeting}` : "",
        b.ref ? `Reserva: ${b.ref}` : "",
        appUrl ? `\nDetalles y teléfono del cliente en la app: ${appUrl}` : "",
      ].filter(Boolean).join("\n");
      ev.push(`DESCRIPTION:${escText(desc)}`, "STATUS:CONFIRMED", "TRANSP:OPAQUE");
      if (appUrl) ev.push(`URL:${appUrl}`);
      // reminders on the teacher's own calendar: the evening before (19:00) and 1 hour before
      if (!team && timed && !c.done && (!today || c.date >= today)) {
        const startMin = toMin(c.start);
        ev.push(...alarm(startMin + 5 * 60, `Mañana: ${what} a las ${c.start}${b.meeting ? ` · ${b.meeting}` : ""}`));
        ev.push(...alarm(60, `En 1 hora: ${what}${b.meeting ? ` · ${b.meeting}` : ""}`));
      }
    }
    ev.push("END:VEVENT");
    L.push(...ev);
  }
  L.push("END:VCALENDAR");
  return L.map(fold).join("\r\n") + "\r\n";
}
