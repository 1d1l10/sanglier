// Run ONCE on a computer, signed in to the school's Google account in the browser:
//   GOOGLE_CLIENT_ID=... GOOGLE_CLIENT_SECRET=... node scripts/google-drive-token.mjs
// It opens Google's consent page, catches the answer on http://localhost:53682 and prints GOOGLE_REFRESH_TOKEN
// to paste into Netlify. The OAuth client must be of type "Desktop app" (Google Cloud > APIs & Services > Credentials).
import http from "node:http";

const id = process.env.GOOGLE_CLIENT_ID, secret = process.env.GOOGLE_CLIENT_SECRET;
if (!id || !secret) { console.error("Set GOOGLE_CLIENT_ID and GOOGLE_CLIENT_SECRET first."); process.exit(1); }
const port = 53682, redirect = `http://localhost:${port}`;
const auth = new URL("https://accounts.google.com/o/oauth2/v2/auth");
auth.search = new URLSearchParams({ client_id: id, redirect_uri: redirect, response_type: "code", access_type: "offline", prompt: "consent",
  scope: "https://www.googleapis.com/auth/drive.file" });

http.createServer(async (req, res) => {
  const code = new URL(req.url, redirect).searchParams.get("code");
  if (!code) { res.end("Sin código."); return; }
  const r = await fetch("https://oauth2.googleapis.com/token", { method: "POST", headers: { "content-type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({ code, client_id: id, client_secret: secret, redirect_uri: redirect, grant_type: "authorization_code" }) });
  const d = await r.json();
  res.end(d.refresh_token ? "Listo. Vuelve a la terminal." : "Error: " + JSON.stringify(d));
  console.log(d.refresh_token ? `\nGOOGLE_REFRESH_TOKEN=${d.refresh_token}\n` : d);
  process.exit(d.refresh_token ? 0 : 1);
}).listen(port, () => console.log("Open this link signed in as the school's Google account:\n\n" + auth + "\n"));
