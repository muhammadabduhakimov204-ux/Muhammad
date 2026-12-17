import http from "node:http";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import arizaHandler from "./api/ariza.js";
import adminHandler from "./api/admin.js";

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

  if (
    urlPath.startsWith("/api/admin") ||
    urlPath === "/admin" ||
    urlPath === "/admin/" ||
    urlPath === "/admin.html"
  ) {
    attachResHelpers(res);
    try {
      await adminHandler(req, res);
    } catch (err) {
      console.error("Admin handler xatosi:", err);
      if (!res.headersSent) {
        res.status(500).json({ ok: false, error: "Ichki server xatosi." });
      }
    }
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
