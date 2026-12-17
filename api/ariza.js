import { saqlaAriza } from "../db.js";

const ALLOWED_SERVICES = new Set([
  "Buxgalteriya hisobini yuritish",
  "Soliq hisobotlari va maslahat",
  "YaTT va kichik biznesni qo'llab-quvvatlash",
]);

const MAX_BODY_BYTES = 16 * 1024;
const MAX_NAME_LEN = 80;
const MAX_PHONE_LEN = 25;
const MAX_COMMENT_LEN = 500;

function sendJson(res, statusCode, payload) {
  if (typeof res.status === "function" && typeof res.json === "function") {
    return res.status(statusCode).json(payload);
  }
  res.writeHead(statusCode, { "Content-Type": "application/json; charset=utf-8" });
  res.end(JSON.stringify(payload));
}

function escapeHtml(text) {
  return String(text)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;");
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

export default async function handler(req, res) {
  if (req.method !== "POST") {
    return sendJson(res, 405, { ok: false, error: "Faqat POST so'rovi qabul qilinadi." });
  }

  let body;
  try {
    body = await readJsonBody(req);
  } catch (err) {
    if (err.message === "BODY_TOO_LARGE") {
      return sendJson(res, 413, { ok: false, error: "So'rov hajmi juda katta." });
    }
    return sendJson(res, 400, { ok: false, error: "Noto'g'ri JSON formati." });
  }

  if (!body || typeof body !== "object") {
    return sendJson(res, 400, { ok: false, error: "Ma'lumotlar topilmadi." });
  }

  // Ko'rinmas tuzoq maydon (honeypot): bot to'ldirgan bo'lsa jim rad etiladi
  if (typeof body.website === "string" && body.website.trim().length > 0) {
    return sendJson(res, 200, { ok: true, message: "Arizangiz qabul qilindi." });
  }

  const ism = typeof body.ism === "string" ? body.ism.trim() : "";
  const telefon = typeof body.telefon === "string" ? body.telefon.trim() : "";
  const xizmat = typeof body.xizmat === "string" ? body.xizmat.trim() : "";
  const izoh = typeof body.izoh === "string" ? body.izoh.trim() : "";

  if (ism.length < 2 || ism.length > MAX_NAME_LEN) {
    return sendJson(res, 400, {
      ok: false,
      error: `Ism 2 dan ${MAX_NAME_LEN} belgigacha bo'lishi kerak.`,
    });
  }

  const phoneDigits = telefon.replace(/\D/g, "");
  if (
    telefon.length === 0 ||
    telefon.length > MAX_PHONE_LEN ||
    !/^[+\d\s()-]+$/.test(telefon) ||
    phoneDigits.length < 7 ||
    phoneDigits.length > 15
  ) {
    return sendJson(res, 400, {
      ok: false,
      error: "Iltimos, to'g'ri telefon raqamini kiriting.",
    });
  }

  if (!ALLOWED_SERVICES.has(xizmat)) {
    return sendJson(res, 400, {
      ok: false,
      error: "Iltimos, ro'yxatdagi xizmat turini tanlang.",
    });
  }

  if (izoh.length > MAX_COMMENT_LEN) {
    return sendJson(res, 400, {
      ok: false,
      error: `Izoh ${MAX_COMMENT_LEN} belgidan oshmasligi kerak.`,
    });
  }

  let arizaId;
  try {
    arizaId = await saqlaAriza({ ism, telefon, xizmat, izoh });
  } catch (err) {
    console.error("Bazaga yozishda xatolik:", err);
    return sendJson(res, 500, {
      ok: false,
      error: "Arizani bazaga saqlashda xatolik yuz berdi.",
    });
  }

  const botToken = process.env.BOT_TOKEN;
  const chatId = process.env.CHAT_ID;

  if (!botToken || !chatId) {
    console.warn("BOT_TOKEN yoki CHAT_ID topilmadi, ariza faqat bazaga saqlandi:", arizaId);
    return sendJson(res, 200, {
      ok: true,
      id: arizaId,
      telegram: false,
      message: "Arizangiz qabul qilindi va saqlandi!",
    });
  }

  const messageLines = [
    `<b>Yangi ariza #${arizaId}</b>`,
    "",
    `<b>Ism:</b> ${escapeHtml(ism)}`,
    `<b>Telefon:</b> ${escapeHtml(telefon)}`,
    `<b>Xizmat:</b> ${escapeHtml(xizmat)}`,
    `<b>Izoh:</b> ${izoh ? escapeHtml(izoh) : "Kiritilmagan"}`,
  ];

  const controller = new AbortController();
  const timeoutId = setTimeout(() => controller.abort(), 10000);

  try {
    const tgResponse = await fetch(`https://api.telegram.org/bot${botToken}/sendMessage`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        chat_id: chatId,
        text: messageLines.join("\n"),
        parse_mode: "HTML",
      }),
      signal: controller.signal,
    });

    const tgResult = await tgResponse.json().catch(() => null);

    if (!tgResponse.ok || !tgResult?.ok) {
      console.error("Telegram xatosi (ariza saqlangan):", arizaId, tgResult);
      return sendJson(res, 200, {
        ok: true,
        id: arizaId,
        telegram: false,
        message: "Arizangiz qabul qilindi va saqlandi!",
      });
    }

    return sendJson(res, 200, {
      ok: true,
      id: arizaId,
      telegram: true,
      message: "Arizangiz muvaffaqiyatli yuborildi!",
    });
  } catch (err) {
    console.error("Telegram ulanish xatosi (ariza saqlangan):", arizaId, err);
    return sendJson(res, 200, {
      ok: true,
      id: arizaId,
      telegram: false,
      message: "Arizangiz qabul qilindi va saqlandi!",
    });
  } finally {
    clearTimeout(timeoutId);
  }
}
