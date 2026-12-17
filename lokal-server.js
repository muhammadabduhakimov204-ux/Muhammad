import http from "node:http";
import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import { fileURLToPath } from "node:url";
import arizaHandler from "./api/ariza.js";
import {
  ALLOWED_HOLATLAR,
  olArizalar,
  olHolatHisobi,
  yangilaArizaHolati,
  ochirAriza,
} from "./db.js";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

function loadEnvFile(envPath) {
  if (!fs.existsSync(envPath)) return;

  const content = fs.readFileSync(envPath, "utf8");
  for (const rawLine of content.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || line.startsWith("#")) continue;

    const eqIndex = line.indexOf("=");
    if (eqIndex === -1) continue;

    const key = line.slice(0, eqIndex).trim();
    let value = line.slice(eqIndex + 1).trim();

    if (
      (value.startsWith('"') && value.endsWith('"')) ||
      (value.startsWith("'") && value.endsWith("'"))
    ) {
      value = value.slice(1, -1);
    }

    if (key && !(key in process.env)) {
      process.env[key] = value;
    }
  }
}

loadEnvFile(path.join(__dirname, ".env"));

const PORT = Number(process.env.PORT) || 3000;
const INDEX_PATH = path.join(__dirname, "index.html");
const ADMIN_PATH = path.join(__dirname, "admin.html");
const ADMIN_USER = "admin";
const ADMIN_COOKIE_NAME = "admin_session";
const MAX_ADMIN_BODY_BYTES = 16 * 1024;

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
  const header = req.headers.cookie || "";
  const cookies = {};
  for (const part of header.split(";")) {
    const idx = part.indexOf("=");
    if (idx === -1) continue;
    const key = part.slice(0, idx).trim();
    const val = part.slice(idx + 1).trim();
    if (key) cookies[key] = decodeURIComponent(val);
  }
  return cookies;
}

function isAdminAuthenticated(req) {
  const adminParol = process.env.ADMIN_PAROL || "";
  if (!adminParol) return { ok: false, missingEnv: true };

  // 1. Cookie sessiya tekshiruvi
  const cookies = parseCookies(req);
  const sessionToken = cookies[ADMIN_COOKIE_NAME];
  if (sessionToken && safeEqualText(sessionToken, createSessionToken(adminParol))) {
    return { ok: true };
  }

  // 2. HTTP Basic Auth tekshiruvi
  const authHeader = req.headers.authorization || "";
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

function requireAdminAuth(req, res, isApi) {
  const auth = isAdminAuthenticated(req);
  if (auth.ok) return true;

  if (auth.missingEnv) {
    if (isApi) {
      res.status(500).json({ ok: false, error: "ADMIN_PAROL .env faylida o'rnatilmagan." });
    } else {
      res.writeHead(500, { "Content-Type": "text/plain; charset=utf-8" });
      res.end("ADMIN_PAROL .env faylida o'rnatilmagan.");
    }
    return false;
  }

  if (isApi) {
    res.setHeader("WWW-Authenticate", 'Basic realm="Balans Plus Admin", charset="UTF-8"');
    res.status(401).json({ ok: false, error: "Kirish uchun login va parol talab qilinadi." });
    return false;
  }

  res.writeHead(200, {
    "Content-Type": "text/html; charset=utf-8",
    "Cache-Control": "no-store",
  });
  res.end(ADMIN_LOGIN_HTML);
  return false;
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
        window.location.reload();
      } catch {
        errEl.textContent = "Server bilan bog'lanishda xatolik.";
      }
    });
  </script>
</body>
</html>`;

function readJsonBody(req) {
  return new Promise((resolve, reject) => {
    let size = 0;
    const chunks = [];

    req.on("data", (chunk) => {
      size += chunk.length;
      if (size > MAX_ADMIN_BODY_BYTES) {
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

  // UTF-8 BOM Excel'da o'zbekcha harflar to'g'ri ochilishi uchun
  return "\uFEFF" + lines.join("\r\n");
}

function attachResHelpers(res) {
  res.status = function (code) {
    res.statusCode = code;
    return res;
  };
  res.json = function (data) {
    if (!res.headersSent) {
      res.setHeader("Content-Type", "application/json; charset=utf-8");
    }
    res.end(JSON.stringify(data));
    return res;
  };
  return res;
}

async function handleAdminApi(req, res, parsedUrl) {
  attachResHelpers(res);
  const pathname = parsedUrl.pathname;

  // POST /api/admin/login
  if (req.method === "POST" && pathname === "/api/admin/login") {
    const adminParol = process.env.ADMIN_PAROL || "";
    if (!adminParol) {
      return res.status(500).json({ ok: false, error: "ADMIN_PAROL .env faylida o'rnatilmagan." });
    }
    let body;
    try {
      body = await readJsonBody(req);
    } catch {
      return res.status(400).json({ ok: false, error: "Noto'g'ri JSON formati." });
    }
    const login = typeof body?.login === "string" ? body.login.trim() : "";
    const parol = typeof body?.parol === "string" ? body.parol : "";
    if (!safeEqualText(login, ADMIN_USER) || !safeEqualText(parol, adminParol)) {
      return res.status(401).json({ ok: false, error: "Login yoki parol noto'g'ri." });
    }
    const token = createSessionToken(adminParol);
    res.setHeader(
      "Set-Cookie",
      `${ADMIN_COOKIE_NAME}=${encodeURIComponent(token)}; Path=/; HttpOnly; SameSite=Lax`
    );
    return res.status(200).json({ ok: true });
  }

  // POST /api/admin/logout
  if (req.method === "POST" && pathname === "/api/admin/logout") {
    res.setHeader(
      "Set-Cookie",
      `${ADMIN_COOKIE_NAME}=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0`
    );
    return res.status(200).json({ ok: true });
  }

  if (!requireAdminAuth(req, res, true)) {
    return;
  }

  // GET /api/admin/arizalar
  if (req.method === "GET" && pathname === "/api/admin/arizalar") {
    const q = parsedUrl.searchParams.get("q") || "";
    const holat = parsedUrl.searchParams.get("holat") || "";
    const arizalar = olArizalar({ q, holat });
    const hisob = olHolatHisobi();
    return res.status(200).json({ ok: true, arizalar, hisob });
  }

  // GET /api/admin/csv yoki /api/admin/arizalar/csv
  if (
    req.method === "GET" &&
    (pathname === "/api/admin/csv" || pathname === "/api/admin/arizalar/csv")
  ) {
    const q = parsedUrl.searchParams.get("q") || "";
    const holat = parsedUrl.searchParams.get("holat") || "";
    const arizalar = olArizalar({ q, holat });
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
        return res.status(413).json({ ok: false, error: "So'rov hajmi juda katta." });
      }
      return res.status(400).json({ ok: false, error: "Noto'g'ri JSON formati." });
    }

    const holat = typeof body?.holat === "string" ? body.holat.trim() : "";
    if (!ALLOWED_HOLATLAR.includes(holat)) {
      return res.status(400).json({
        ok: false,
        error: "Noto'g'ri holat. Ruxsat etilgan: yangi, jarayonda, mijoz, rad.",
      });
    }

    const updated = yangilaArizaHolati(id, holat);
    if (!updated) {
      return res.status(404).json({ ok: false, error: "Ariza topilmadi." });
    }

    return res.status(200).json({ ok: true, id, holat, hisob: olHolatHisobi() });
  }

  // DELETE /api/admin/arizalar/:id
  const deleteMatch = pathname.match(/^\/api\/admin\/arizalar\/(\d+)$/);
  if (req.method === "DELETE" && deleteMatch) {
    const id = Number(deleteMatch[1]);
    const deleted = ochirAriza(id);
    if (!deleted) {
      return res.status(404).json({ ok: false, error: "Ariza topilmadi." });
    }

    return res.status(200).json({ ok: true, id, hisob: olHolatHisobi() });
  }

  return res.status(404).json({ ok: false, error: "API yo'li topilmadi." });
}

const server = http.createServer(async (req, res) => {
  const parsedUrl = new URL(req.url || "/", `http://${req.headers.host || "localhost"}`);
  const urlPath = parsedUrl.pathname;

  if (urlPath === "/api/ariza") {
    attachResHelpers(res);
    try {
      await arizaHandler(req, res);
    } catch {
      if (!res.headersSent) {
        res.status(500).json({ ok: false, error: "Ichki server xatosi." });
      }
    }
    return;
  }

  if (urlPath.startsWith("/api/admin")) {
    try {
      await handleAdminApi(req, res, parsedUrl);
    } catch {
      if (!res.headersSent) {
        attachResHelpers(res).status(500).json({ ok: false, error: "Ichki server xatosi." });
      }
    }
    return;
  }

  if (req.method === "GET" && (urlPath === "/admin" || urlPath === "/admin/")) {
    if (!requireAdminAuth(req, res, false)) {
      return;
    }
    fs.readFile(ADMIN_PATH, "utf8", (err, html) => {
      if (err) {
        res.writeHead(500, { "Content-Type": "text/plain; charset=utf-8" });
        res.end("admin.html o'qishda xatolik.");
        return;
      }
      res.writeHead(200, {
        "Content-Type": "text/html; charset=utf-8",
        "Cache-Control": "no-store",
      });
      res.end(html);
    });
    return;
  }

  if (req.method === "GET" && (urlPath === "/" || urlPath === "/index.html")) {
    fs.readFile(INDEX_PATH, "utf8", (err, html) => {
      if (err) {
        res.writeHead(500, { "Content-Type": "text/plain; charset=utf-8" });
        res.end("index.html o'qishda xatolik.");
        return;
      }
      res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" });
      res.end(html);
    });
    return;
  }

  res.writeHead(404, { "Content-Type": "text/plain; charset=utf-8" });
  res.end("Sahifa topilmadi.");
});

server.listen(PORT, "127.0.0.1", () => {
  console.log(`Server ishga tushdi: http://localhost:${PORT}`);
});
