import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import { fileURLToPath } from "node:url";
import {
  ALLOWED_HOLATLAR,
  olArizalar,
  olHolatHisobi,
  yangilaArizaHolati,
  ochirAriza,
} from "../db.js";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ADMIN_HTML_PATH = path.resolve(__dirname, "..", "admin.html");
const ADMIN_USER = "admin";
const ADMIN_COOKIE_NAME = "admin_session";
const MAX_BODY_BYTES = 16 * 1024;

function sha256(value) {
  return crypto.createHash("sha256").update(String(value), "utf8").digest();
}

function safeEqualText(a, b) {
  return crypto.timingSafeEqual(sha256(a), sha256(b));
}

function createSessionToken(adminParol) {
  return crypto
    .createHmac("sha256", adminParol)
    .update("balans-plus-admin-session")
    .digest("hex");
}

function parseCookies(req) {
  const header = req.headers?.cookie || "";
  const cookies = {};
  for (const part of header.split(";")) {
    const idx = part.indexOf("=");
    if (idx === -1) continue;
    const key = part.slice(0, idx).trim();
    const val = part.slice(idx + 1).trim();
    if (key) {
      try {
        cookies[key] = decodeURIComponent(val);
      } catch {
        cookies[key] = val;
      }
    }
  }
  return cookies;
}

function isAdminAuthenticated(req) {
  const adminParol = process.env.ADMIN_PAROL || "";
  if (!adminParol) return { ok: false, missingEnv: true };

  const cookies = parseCookies(req);
  const sessionToken = cookies[ADMIN_COOKIE_NAME];
  if (sessionToken && safeEqualText(sessionToken, createSessionToken(adminParol))) {
    return { ok: true };
  }

  const authHeader = req.headers?.authorization || "";
  if (authHeader.startsWith("Basic ")) {
    try {
      const decoded = Buffer.from(authHeader.slice(6).trim(), "base64").toString("utf8");
      const colonIdx = decoded.indexOf(":");
      if (colonIdx !== -1) {
        const user = decoded.slice(0, colonIdx);
        const pass = decoded.slice(colonIdx + 1);
        if (safeEqualText(user, ADMIN_USER) && safeEqualText(pass, adminParol)) {
          return { ok: true };
        }
      }
    } catch {
      // Noto'g'ri base64 header rad etiladi
    }
  }

  return { ok: false, missingEnv: false };
}

function sendJson(res, statusCode, payload) {
  if (typeof res.status === "function" && typeof res.json === "function") {
    return res.status(statusCode).json(payload);
  }
  res.writeHead(statusCode, { "Content-Type": "application/json; charset=utf-8" });
  res.end(JSON.stringify(payload));
}

function sendText(res, statusCode, text) {
  res.writeHead(statusCode, { "Content-Type": "text/plain; charset=utf-8" });
  res.end(text);
}

function sendHtml(res, statusCode, html) {
  res.writeHead(statusCode, {
    "Content-Type": "text/html; charset=utf-8",
    "Cache-Control": "no-store",
  });
  res.end(html);
}

async function readJsonBody(req) {
  if (req.body && typeof req.body === "object") {
    return req.body;
  }
  if (typeof req.body === "string") {
    return JSON.parse(req.body);
  }

  return new Promise((resolve, reject) => {
    let size = 0;
    const chunks = [];

    req.on("data", (chunk) => {
      size += chunk.length;
      if (size > MAX_BODY_BYTES) {
        reject(new Error("BODY_TOO_LARGE"));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });

    req.on("end", () => {
      try {
        const raw = Buffer.concat(chunks).toString("utf8").trim();
        resolve(raw ? JSON.parse(raw) : {});
      } catch {
        reject(new Error("INVALID_JSON"));
      }
    });

    req.on("error", (err) => reject(err));
  });
}

function escapeCsvCell(value) {
  const str = String(value ?? "");
  if (/[",\r\n]/.test(str)) {
    return `"${str.replace(/"/g, '""')}"`;
  }
  return str;
}

function buildArizalarCsv(rows) {
  const headers = ["ID", "Ism", "Telefon", "Xizmat", "Izoh", "Holat", "Yaratilgan"];
  const lines = [headers.join(",")];

  for (const row of rows) {
    lines.push(
      [
        row.id,
        row.ism,
        row.telefon,
        row.xizmat,
        row.izoh,
        row.holat,
        row.yaratilgan,
      ]
        .map(escapeCsvCell)
        .join(",")
    );
  }

  return "\uFEFF" + lines.join("\r\n");
}

function buildCookieHeader(req, value, maxAgeSeconds = null) {
  const isHttps = req.headers?.["x-forwarded-proto"] === "https";
  const parts = [
    `${ADMIN_COOKIE_NAME}=${encodeURIComponent(value)}`,
    "Path=/",
    "HttpOnly",
    "SameSite=Lax",
  ];
  if (isHttps) parts.push("Secure");
  if (maxAgeSeconds !== null) parts.push(`Max-Age=${maxAgeSeconds}`);
  return parts.join("; ");
}

const ADMIN_LOGIN_HTML = `<!DOCTYPE html>
<html lang="uz">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>Balans Plus — Admin kirish</title>
  <style>
    * { box-sizing: border-box; margin: 0; padding: 0; }
    body {
      font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, Arial, sans-serif;
      background: #091826;
      color: #0f172a;
      min-height: 100vh;
      display: grid;
      place-items: center;
      padding: 20px;
    }
    .card {
      width: 100%;
      max-width: 380px;
      background: #ffffff;
      border-radius: 14px;
      padding: 28px;
      box-shadow: 0 20px 40px rgba(0, 0, 0, 0.35);
    }
    .brand { font-size: 1.25rem; font-weight: 700; margin-bottom: 4px; }
    .brand span { color: #10b981; }
    .sub { font-size: 0.9rem; color: #64748b; margin-bottom: 20px; }
    label { display: block; font-size: 0.85rem; font-weight: 600; color: #334155; margin-bottom: 6px; }
    input {
      width: 100%;
      height: 42px;
      padding: 0 12px;
      border: 1px solid #cbd5e1;
      border-radius: 8px;
      font-size: 0.95rem;
      margin-bottom: 14px;
    }
    input:focus { outline: none; border-color: #16324f; }
    button {
      width: 100%;
      height: 42px;
      border: none;
      border-radius: 8px;
      background: #059669;
      color: #ffffff;
      font-size: 0.95rem;
      font-weight: 600;
      cursor: pointer;
    }
    button:hover { background: #10b981; }
    .err {
      margin-top: 12px;
      font-size: 0.88rem;
      color: #dc2626;
      min-height: 20px;
    }
  </style>
</head>
<body>
  <form class="card" id="login-form">
    <div class="brand">Balans <span>Plus</span></div>
    <div class="sub">Admin panelga kirish</div>
    <label for="login">Login</label>
    <input id="login" name="login" type="text" value="admin" autocomplete="username" required />
    <label for="parol">Parol</label>
    <input id="parol" name="parol" type="password" autocomplete="current-password" required autofocus />
    <button type="submit">Kirish</button>
    <div class="err" id="err"></div>
  </form>
  <script>
    const form = document.getElementById("login-form");
    const errEl = document.getElementById("err");
    form.addEventListener("submit", async (e) => {
      e.preventDefault();
      errEl.textContent = "";
      const login = document.getElementById("login").value.trim();
      const parol = document.getElementById("parol").value;
      try {
        const res = await fetch("/api/admin/login", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ login, parol }),
        });
        const data = await res.json();
        if (!res.ok || !data.ok) {
          errEl.textContent = data.error || "Login yoki parol noto'g'ri.";
          return;
        }
        window.location.href = "/admin";
      } catch {
        errEl.textContent = "Server bilan bog'lanishda xatolik.";
      }
    });
  </script>
</body>
</html>`;

export default async function handler(req, res) {
  const parsedUrl = new URL(req.url || "/", `http://${req.headers?.host || "localhost"}`);
  const pathname = parsedUrl.pathname;

  // GET /admin, /admin/, /admin.html
  if (
    req.method === "GET" &&
    (pathname === "/admin" || pathname === "/admin/" || pathname === "/admin.html")
  ) {
    const auth = isAdminAuthenticated(req);
    if (auth.missingEnv) {
      return sendText(res, 500, "ADMIN_PAROL muhit o'zgaruvchisi o'rnatilmagan.");
    }
    if (!auth.ok) {
      return sendHtml(res, 200, ADMIN_LOGIN_HTML);
    }

    try {
      const html = fs.readFileSync(ADMIN_HTML_PATH, "utf8");
      return sendHtml(res, 200, html);
    } catch {
      return sendText(res, 500, "admin.html o'qishda xatolik.");
    }
  }

  // POST /api/admin/login
  if (req.method === "POST" && pathname === "/api/admin/login") {
    const adminParol = process.env.ADMIN_PAROL || "";
    if (!adminParol) {
      return sendJson(res, 500, {
        ok: false,
        error: "ADMIN_PAROL muhit o'zgaruvchisi o'rnatilmagan.",
      });
    }

    let body;
    try {
      body = await readJsonBody(req);
    } catch {
      return sendJson(res, 400, { ok: false, error: "Noto'g'ri JSON formati." });
    }

    const login = typeof body?.login === "string" ? body.login.trim() : "";
    const parol = typeof body?.parol === "string" ? body.parol : "";
    if (!safeEqualText(login, ADMIN_USER) || !safeEqualText(parol, adminParol)) {
      return sendJson(res, 401, { ok: false, error: "Login yoki parol noto'g'ri." });
    }

    const token = createSessionToken(adminParol);
    res.setHeader("Set-Cookie", buildCookieHeader(req, token));
    return sendJson(res, 200, { ok: true });
  }

  // POST /api/admin/logout
  if (req.method === "POST" && pathname === "/api/admin/logout") {
    res.setHeader("Set-Cookie", buildCookieHeader(req, "", 0));
    return sendJson(res, 200, { ok: true });
  }

  // Barcha boshqa /api/admin/* yo'llari autentifikatsiya talab qiladi
  const auth = isAdminAuthenticated(req);
  if (auth.missingEnv) {
    return sendJson(res, 500, {
      ok: false,
      error: "ADMIN_PAROL muhit o'zgaruvchisi o'rnatilmagan.",
    });
  }
  if (!auth.ok) {
    res.setHeader("WWW-Authenticate", 'Basic realm="Balans Plus Admin", charset="UTF-8"');
    return sendJson(res, 401, { ok: false, error: "Kirish uchun login va parol talab qilinadi." });
  }

  // GET /api/admin/arizalar
  if (req.method === "GET" && pathname === "/api/admin/arizalar") {
    const q = parsedUrl.searchParams.get("q") || "";
    const holat = parsedUrl.searchParams.get("holat") || "";
    const [arizalar, hisob] = await Promise.all([olArizalar({ q, holat }), olHolatHisobi()]);
    return sendJson(res, 200, { ok: true, arizalar, hisob });
  }

  // GET /api/admin/csv yoki /api/admin/arizalar/csv
  if (
    req.method === "GET" &&
    (pathname === "/api/admin/csv" || pathname === "/api/admin/arizalar/csv")
  ) {
    const q = parsedUrl.searchParams.get("q") || "";
    const holat = parsedUrl.searchParams.get("holat") || "";
    const arizalar = await olArizalar({ q, holat });
    const csv = buildArizalarCsv(arizalar);

    res.writeHead(200, {
      "Content-Type": "text/csv; charset=utf-8",
      "Content-Disposition": 'attachment; filename="arizalar.csv"',
      "Cache-Control": "no-store",
    });
    res.end(csv);
    return;
  }

  // PATCH /api/admin/arizalar/:id/holat yoki PATCH /api/admin/arizalar/:id
  const holatMatch = pathname.match(/^\/api\/admin\/arizalar\/(\d+)(?:\/holat)?$/);
  if (req.method === "PATCH" && holatMatch) {
    const id = Number(holatMatch[1]);
    let body;
    try {
      body = await readJsonBody(req);
    } catch (err) {
      if (err.message === "BODY_TOO_LARGE") {
        return sendJson(res, 413, { ok: false, error: "So'rov hajmi juda katta." });
      }
      return sendJson(res, 400, { ok: false, error: "Noto'g'ri JSON formati." });
    }

    const holat = typeof body?.holat === "string" ? body.holat.trim() : "";
    if (!ALLOWED_HOLATLAR.includes(holat)) {
      return sendJson(res, 400, {
        ok: false,
        error: "Noto'g'ri holat. Ruxsat etilgan: yangi, jarayonda, mijoz, rad.",
      });
    }

    const updated = await yangilaArizaHolati(id, holat);
    if (!updated) {
      return sendJson(res, 404, { ok: false, error: "Ariza topilmadi." });
    }

    return sendJson(res, 200, { ok: true, id, holat, hisob: await olHolatHisobi() });
  }

  // DELETE /api/admin/arizalar/:id
  const deleteMatch = pathname.match(/^\/api\/admin\/arizalar\/(\d+)$/);
  if (req.method === "DELETE" && deleteMatch) {
    const id = Number(deleteMatch[1]);
    const deleted = await ochirAriza(id);
    if (!deleted) {
      return sendJson(res, 404, { ok: false, error: "Ariza topilmadi." });
    }

    return sendJson(res, 200, { ok: true, id, hisob: await olHolatHisobi() });
  }

  return sendJson(res, 404, { ok: false, error: "API yo'li topilmadi." });
}
