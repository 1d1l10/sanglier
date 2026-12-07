// Eth Sànglier · class photos and videos, kept in the school's own Google Drive.
// The phone uploads each file STRAIGHT to Google (a resumable upload session this server opens),
// so videos never pass through the Netlify function (which only takes a few MB per request).
// One Drive folder per class, shared as "anyone with the link can view": that link goes to the family.
//
// Env vars (see LEEME.txt): GOOGLE_CLIENT_ID, GOOGLE_CLIENT_SECRET, GOOGLE_REFRESH_TOKEN
//   (get the refresh token once with: node scripts/google-drive-token.mjs)
// Scope drive.file: the app only sees the folders and files it created itself, nothing else in that Drive.
import { env } from "./staff-core.mjs";

export const MAX_BYTES = 2 * 1024 ** 3;            // 2 GB per file (a 4K phone video is ~350 MB a minute)
const ROOT_NAME = "Eth Sànglier · Fotos y vídeos de clases";
const DRIVE = "https://www.googleapis.com/drive/v3";
const UPLOAD = "https://www.googleapis.com/upload/drive/v3/files";
const FOLDER = "application/vnd.google-apps.folder";

const FULL = "No queda espacio para más fotos. Avisa a Xema.", BUSY = "No se ha podido subir. Prueba otra vez en un minuto.";
export class MediaError extends Error { constructor(status, msg, tech) { super(msg); this.status = status; this.tech = tech; } }

export const mediaReady = () => !!(env("GOOGLE_CLIENT_ID") && env("GOOGLE_CLIENT_SECRET") && env("GOOGLE_REFRESH_TOKEN"));

let cached = { token: "", exp: 0 };
export function _resetMediaCache() { cached = { token: "", exp: 0 }; rootId = ""; }

async function accessToken() {
  if (cached.token && cached.exp > Date.now() + 60e3) return cached.token;
  const r = await fetch("https://oauth2.googleapis.com/token", {
    method: "POST", headers: { "content-type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({ client_id: env("GOOGLE_CLIENT_ID"), client_secret: env("GOOGLE_CLIENT_SECRET"),
      refresh_token: env("GOOGLE_REFRESH_TOKEN"), grant_type: "refresh_token" }),
  });
  const d = await r.json().catch(() => ({}));
  if (!r.ok || !d.access_token) {
    console.error("drive-token", r.status, d.error, d.error_description);
    throw new MediaError(502, "Ahora no se pueden subir fotos. Avisa a Xema.", `Google rechaza GOOGLE_REFRESH_TOKEN (${d.error || r.status}): renovar el token o publicar la app OAuth.`);
  }
  cached = { token: d.access_token, exp: Date.now() + (d.expires_in || 3600) * 1000 };
  return cached.token;
}

async function drive(path, { method = "GET", body, params } = {}) {
  const url = new URL(DRIVE + path);
  for (const [k, v] of Object.entries(params || {})) url.searchParams.set(k, v);
  const r = await fetch(url, { method, headers: { authorization: `Bearer ${await accessToken()}`, ...(body ? { "content-type": "application/json" } : {}) },
    body: body ? JSON.stringify(body) : undefined });
  const d = r.status === 204 ? {} : await r.json().catch(() => ({}));
  if (!r.ok) {
    console.error("drive", method, path, r.status, d?.error?.message);
    if (r.status === 403 && /quota|storage/i.test(d?.error?.message || "")) throw new MediaError(507, FULL, "Google Drive lleno.");
    throw new MediaError(502, BUSY, `Google Drive ${r.status}: ${d?.error?.message || ""}`);
  }
  return d;
}

const qs = s => String(s).replace(/\\/g, "\\\\").replace(/'/g, "\\'");
async function findOne(q) {
  const d = await drive("/files", { params: { q: `${q} and trashed=false`, fields: "files(id,name,webViewLink)", pageSize: "1", spaces: "drive" } });
  return d.files?.[0] || null;
}

let rootId = "";
async function root() {
  if (rootId) return rootId;
  const found = await findOne(`appProperties has { key='sanglier' and value='root' } and mimeType='${FOLDER}'`);
  rootId = found ? found.id : (await drive("/files", { method: "POST", params: { fields: "id" },
    body: { name: ROOT_NAME, mimeType: FOLDER, appProperties: { sanglier: "root" } } })).id;
  return rootId;
}

/** Folder name the school sees in Drive: date, client, booking ref, teacher. */
export function folderName({ date, start, client, ref, teacher }) {
  return [date, start, client, ref, teacher].filter(Boolean).join(" · ").replace(/[\/\\]/g, "-").slice(0, 120);
}

/** The class folder, created (and shared by link) on the first upload. */
export async function classFolder(classId, info, { create = true } = {}) {
  const q = `appProperties has { key='sanglierClass' and value='${qs(classId)}' } and mimeType='${FOLDER}'`;
  let f = await findOne(q);
  if (f || !create) return f;
  f = await drive("/files", { method: "POST", params: { fields: "id,name,webViewLink" },
    body: { name: folderName(info), mimeType: FOLDER, parents: [await root()], appProperties: { sanglierClass: classId } } });
  await drive(`/files/${f.id}/permissions`, { method: "POST", body: { type: "anyone", role: "reader", allowFileDiscovery: false } });
  return f;
}

const okType = t => /^(image|video)\//.test(String(t || ""));
const cleanName = n => String(n || "archivo").replace(/[\u0000-\u001f\/\\]/g, "_").slice(0, 120);

/**
 * Opens a resumable upload in the class folder and returns the URL the phone PUTs the file to.
 * The Origin header makes Google answer that PUT with CORS headers for our site.
 */
export async function startUpload(classId, info, { name, type, size }, origin) {
  if (!okType(type)) throw new MediaError(400, "Solo fotos o vídeos.");
  const bytes = Number(size);
  if (!(bytes > 0)) throw new MediaError(400, "Archivo vacío.");
  if (bytes > MAX_BYTES) throw new MediaError(413, "Vídeo demasiado largo (máx. 2 GB). Recórtalo o grábalo en 1080p.");
  const folder = await classFolder(classId, info);
  const r = await fetch(`${UPLOAD}?uploadType=resumable&fields=id`, {
    method: "POST",
    headers: { authorization: `Bearer ${await accessToken()}`, "content-type": "application/json; charset=UTF-8",
      "x-upload-content-type": type, "x-upload-content-length": String(bytes), ...(origin ? { origin } : {}) },
    body: JSON.stringify({ name: cleanName(name), parents: [folder.id], appProperties: { sanglierClass: classId } }),
  });
  const url = r.headers.get("location");
  if (!r.ok || !url) {
    const d = await r.json().catch(() => ({}));
    console.error("drive-upload-start", r.status, d?.error?.message);
    if (/quota|storage/i.test(d?.error?.message || "")) throw new MediaError(507, FULL, "Google Drive lleno.");
    throw new MediaError(502, BUSY, `Google Drive ${r.status} al abrir la subida: ${d?.error?.message || ""}`);
  }
  return { uploadUrl: url, folderUrl: folder.webViewLink };
}

/** What is already in the class folder (no folder yet = nothing uploaded). */
export async function listMedia(classId) {
  const folder = await classFolder(classId, null, { create: false });
  if (!folder) return { folderUrl: "", files: [] };
  const d = await drive("/files", { params: { q: `'${qs(folder.id)}' in parents and trashed=false`,
    fields: "files(id,name,mimeType,size,createdTime)", orderBy: "createdTime", pageSize: "200" } });
  return { folderUrl: folder.webViewLink,
    files: (d.files || []).map(f => ({ id: f.id, name: f.name, video: /^video\//.test(f.mimeType), size: Number(f.size) || 0 })) };
}
