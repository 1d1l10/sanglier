// node --test tests/*.test.mjs  ·  class photos/videos in Google Drive. Fake Google in memory, no network.
import test from "node:test";
import assert from "node:assert/strict";

Object.assign(process.env, { GOOGLE_CLIENT_ID: "cid", GOOGLE_CLIENT_SECRET: "cs", GOOGLE_REFRESH_TOKEN: "rt" });
const M = await import("../netlify/lib/staff-media.mjs");

let files, perms, calls, tokenCalls, lastStart;
function reset() { files = []; perms = []; calls = []; tokenCalls = 0; lastStart = null; M._resetMediaCache(); }
const res = (body, status = 200, headers = {}) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json", ...headers } });

globalThis.fetch = async (input, init = {}) => {
  const url = new URL(String(input)), method = init.method || "GET";
  calls.push(`${method} ${url.pathname}`);
  if (url.hostname === "oauth2.googleapis.com") { tokenCalls++; return res({ access_token: "at", expires_in: 3600 }); }
  assert.equal(init.headers.authorization, "Bearer at");
  if (url.pathname === "/drive/v3/files" && method === "GET") {
    const q = url.searchParams.get("q");
    let m = q.match(/key='(\w+)' and value='([^']+)'/);
    if (m) return res({ files: files.filter(f => f.appProperties?.[m[1]] === m[2] && f.mimeType.endsWith("folder")).slice(0, 1) });
    m = q.match(/^'([^']+)' in parents/);
    return res({ files: files.filter(f => f.parents?.includes(m[1])) });
  }
  if (url.pathname === "/drive/v3/files" && method === "POST") {
    const b = JSON.parse(init.body), f = { id: "f" + (files.length + 1), webViewLink: `https://drive.google.com/drive/folders/f${files.length + 1}`, ...b };
    files.push(f); return res(f);
  }
  const pm = url.pathname.match(/^\/drive\/v3\/files\/(\w+)\/permissions$/);
  if (pm) { perms.push({ id: pm[1], ...JSON.parse(init.body) }); return res({ id: "p" }); }
  if (url.pathname === "/upload/drive/v3/files") {
    lastStart = { headers: init.headers, body: JSON.parse(init.body) };
    return new Response(null, { status: 200, headers: { location: "https://www.googleapis.com/upload/drive/v3/files?upload_id=XYZ" } });
  }
  throw new Error("unexpected " + method + " " + url);
};

const info = { date: "2026-12-20", start: "10:00", client: "Familia García", teacher: "Jasone" };

test("first upload creates root + class folder, shares it by link, and opens a resumable session with our origin", async () => {
  reset();
  const r = await M.startUpload("recA", info, { name: "IMG_1.jpg", type: "image/jpeg", size: 3e6 }, "https://app.example");
  assert.equal(r.uploadUrl, "https://www.googleapis.com/upload/drive/v3/files?upload_id=XYZ");
  assert.equal(files.length, 2);
  const [root, cls] = files;
  assert.equal(root.appProperties.sanglier, "root");
  assert.deepEqual(cls.parents, [root.id]);
  assert.equal(cls.name, "2026-12-20 · 10:00 · Familia García · Jasone");
  assert.deepEqual(perms, [{ id: cls.id, type: "anyone", role: "reader", allowFileDiscovery: false }]);
  assert.equal(r.folderUrl, cls.webViewLink);
  assert.equal(lastStart.headers.origin, "https://app.example");
  assert.equal(lastStart.headers["x-upload-content-type"], "image/jpeg");
  assert.deepEqual(lastStart.body.parents, [cls.id]);
});

test("second upload reuses the folder and the token", async () => {
  reset();
  await M.startUpload("recA", info, { name: "a.jpg", type: "image/jpeg", size: 1 }, "");
  await M.startUpload("recA", info, { name: "b.mov", type: "video/quicktime", size: 5e8 }, "");
  assert.equal(files.length, 2);
  assert.equal(perms.length, 1);
  assert.equal(tokenCalls, 1);
});

test("refuses non-media, empty and huge files before touching Drive", async () => {
  reset();
  await assert.rejects(M.startUpload("recA", info, { name: "x.pdf", type: "application/pdf", size: 10 }), { status: 400 });
  await assert.rejects(M.startUpload("recA", info, { name: "x.jpg", type: "image/jpeg", size: 0 }), { status: 400 });
  await assert.rejects(M.startUpload("recA", info, { name: "x.mp4", type: "video/mp4", size: 3 * 1024 ** 3 }), { status: 413 });
  assert.equal(calls.length, 0);
});

test("list: nothing before the first upload, then the class files", async () => {
  reset();
  assert.deepEqual(await M.listMedia("recB"), { folderUrl: "", files: [] });
  await M.startUpload("recB", info, { name: "a.jpg", type: "image/jpeg", size: 1 }, "");
  const cls = files[1];
  files.push({ id: "v1", name: "clip.mp4", mimeType: "video/mp4", size: "1234", parents: [cls.id] });
  const r = await M.listMedia("recB");
  assert.equal(r.folderUrl, cls.webViewLink);
  assert.deepEqual(r.files, [{ id: "v1", name: "clip.mp4", video: true, size: 1234 }]);
});

test("a rejected Google token: plain words for everyone, the technical reason apart", async () => {
  reset();
  const ok = globalThis.fetch;
  globalThis.fetch = async (input, init) => String(input).includes("oauth2") ? res({ error: "invalid_grant" }, 400) : ok(input, init);
  try {
    const e = await M.startUpload("recA", info, { name: "a.jpg", type: "image/jpeg", size: 1 }, "").catch(x => x);
    assert.equal(e.status, 502);
    assert.doesNotMatch(e.message, /google|drive|token/i);
    assert.match(e.tech, /GOOGLE_REFRESH_TOKEN.*invalid_grant/);
  } finally { globalThis.fetch = ok; }
});
