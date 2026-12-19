import path from "node:path";
import { fileURLToPath } from "node:url";
import { get, put, BlobPreconditionFailedError } from "@vercel/blob";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

export const ALLOWED_HOLATLAR = ["yangi", "jarayonda", "mijoz", "rad"];

const BLOB_PATH = "arizalar.json";
const MAX_BLOB_RETRIES = 10;

function isBlobEnabled() {
  return Boolean(process.env.BLOB_READ_WRITE_TOKEN || process.env.BLOB_STORE_ID);
}

function formatDateTime(date = new Date()) {
  const pad = (n) => String(n).padStart(2, "0");
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${pad(date.getHours())}:${pad(date.getMinutes())}:${pad(date.getSeconds())}`;
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function randomDelayMs() {
  return 40 + Math.floor(Math.random() * 140);
}

async function readBlobStore() {
  const result = await get(BLOB_PATH, { access: "private", useCache: false });
  if (!result || result.statusCode !== 200 || !result.stream) {
    return {
      etag: null,
      data: { nextId: 1, items: [] },
    };
  }

  const raw = await new Response(result.stream).text();
  let parsed;
  try {
    parsed = raw ? JSON.parse(raw) : null;
  } catch {
    parsed = null;
  }

  const data = {
    nextId: Number(parsed?.nextId) > 0 ? Number(parsed.nextId) : 1,
    items: Array.isArray(parsed?.items) ? parsed.items : [],
  };

  return {
    etag: result.blob.etag,
    data,
  };
}

async function updateBlobStore(mutator) {
  for (let attempt = 1; attempt <= MAX_BLOB_RETRIES; attempt++) {
    const { etag, data } = await readBlobStore();
    const outcome = mutator(data);
    if (outcome && outcome.skipWrite) {
      return outcome.result;
    }

    const json = JSON.stringify(data);
    const putOptions = {
      access: "private",
      contentType: "application/json",
      addRandomSuffix: false,
      ...(etag ? { ifMatch: etag } : { allowOverwrite: false }),
    };

    try {
      await put(BLOB_PATH, json, putOptions);
      return outcome?.result;
    } catch (err) {
      const isConflict =
        err instanceof BlobPreconditionFailedError ||
        err?.name === "BlobPreconditionFailedError";
      if (!isConflict || attempt === MAX_BLOB_RETRIES) {
        throw err;
      }
      await sleep(randomDelayMs());
    }
  }
}

let sqliteCtxPromise = null;

async function getSqliteContext() {
  if (process.env.VERCEL) {
    // Vercel'da fayl tizimi faqat o'qish uchun, shuning uchun SQLite ishlamaydi.
    throw new Error(
      "Vercel Blob ulanmagan: BLOB_STORE_ID yoki BLOB_READ_WRITE_TOKEN topilmadi. Blob store'ni ulab, loyihani qayta deploy qiling."
    );
  }
  if (!sqliteCtxPromise) {
    sqliteCtxPromise = (async () => {
      const { DatabaseSync } = await import("node:sqlite");
      const dbPath = path.join(__dirname, "arizalar.db");
      const db = new DatabaseSync(dbPath);

      db.exec(`
        CREATE TABLE IF NOT EXISTS arizalar (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          ism TEXT NOT NULL,
          telefon TEXT NOT NULL,
          xizmat TEXT NOT NULL,
          izoh TEXT NOT NULL DEFAULT '',
          holat TEXT NOT NULL DEFAULT 'yangi',
          yaratilgan TEXT NOT NULL DEFAULT (datetime('now', 'localtime'))
        )
      `);

      return {
        db,
        insertStmt: db.prepare(
          "INSERT INTO arizalar (ism, telefon, xizmat, izoh) VALUES (?, ?, ?, ?)"
        ),
        updateHolatStmt: db.prepare("UPDATE arizalar SET holat = ? WHERE id = ?"),
        deleteStmt: db.prepare("DELETE FROM arizalar WHERE id = ?"),
        countHolatStmt: db.prepare(
          "SELECT holat, COUNT(*) AS soni FROM arizalar GROUP BY holat"
        ),
      };
    })();
  }
  return sqliteCtxPromise;
}

function computeHisob(items) {
  const hisob = {
    jami: 0,
    yangi: 0,
    jarayonda: 0,
    mijoz: 0,
    rad: 0,
  };

  for (const item of items) {
    hisob.jami += 1;
    if (item.holat in hisob) {
      hisob[item.holat] += 1;
    }
  }

  return hisob;
}

function filterBlobItems(items, { q = "", holat = "" } = {}) {
  const trimmedQ = String(q).trim().toLowerCase();
  const validHolat = holat && ALLOWED_HOLATLAR.includes(holat) ? holat : "";

  return items
    .filter((item) => {
      if (validHolat && item.holat !== validHolat) {
        return false;
      }
      if (trimmedQ) {
        const haystack = [item.ism, item.telefon, item.xizmat, item.izoh]
          .map((v) => String(v ?? "").toLowerCase())
          .join("\n");
        if (!haystack.includes(trimmedQ)) {
          return false;
        }
      }
      return true;
    })
    .sort((a, b) => Number(b.id) - Number(a.id));
}

export async function saqlaAriza({ ism, telefon, xizmat, izoh = "" }) {
  if (isBlobEnabled()) {
    return updateBlobStore((data) => {
      const id = data.nextId;
      data.nextId += 1;
      data.items.push({
        id,
        ism,
        telefon,
        xizmat,
        izoh,
        holat: "yangi",
        yaratilgan: formatDateTime(),
      });
      return { result: id };
    });
  }

  const { insertStmt } = await getSqliteContext();
  const result = insertStmt.run(ism, telefon, xizmat, izoh);
  return Number(result.lastInsertRowid);
}

export async function olArizalar({ q = "", holat = "" } = {}) {
  if (isBlobEnabled()) {
    const { data } = await readBlobStore();
    return filterBlobItems(data.items, { q, holat });
  }

  const { db } = await getSqliteContext();
  const conditions = [];
  const params = [];

  if (holat && ALLOWED_HOLATLAR.includes(holat)) {
    conditions.push("holat = ?");
    params.push(holat);
  }

  const trimmedQ = String(q).trim();
  if (trimmedQ) {
    const escaped = trimmedQ.replace(/[\\%_]/g, "\\$&");
    const pattern = `%${escaped}%`;
    conditions.push(
      "(ism LIKE ? ESCAPE '\\' OR telefon LIKE ? ESCAPE '\\' OR xizmat LIKE ? ESCAPE '\\' OR izoh LIKE ? ESCAPE '\\')"
    );
    params.push(pattern, pattern, pattern, pattern);
  }

  const whereClause = conditions.length ? `WHERE ${conditions.join(" AND ")}` : "";
  const sql = `
    SELECT id, ism, telefon, xizmat, izoh, holat, yaratilgan
    FROM arizalar
    ${whereClause}
    ORDER BY id DESC
  `;

  return db.prepare(sql).all(...params);
}

export async function olHolatHisobi() {
  if (isBlobEnabled()) {
    const { data } = await readBlobStore();
    return computeHisob(data.items);
  }

  const { countHolatStmt } = await getSqliteContext();
  const hisob = {
    jami: 0,
    yangi: 0,
    jarayonda: 0,
    mijoz: 0,
    rad: 0,
  };

  for (const row of countHolatStmt.all()) {
    const count = Number(row.soni) || 0;
    hisob.jami += count;
    if (row.holat in hisob) {
      hisob[row.holat] = count;
    }
  }

  return hisob;
}

export async function yangilaArizaHolati(id, holat) {
  if (!ALLOWED_HOLATLAR.includes(holat)) {
    return false;
  }

  const numericId = Number(id);
  if (isBlobEnabled()) {
    return updateBlobStore((data) => {
      const item = data.items.find((row) => Number(row.id) === numericId);
      if (!item) {
        return { skipWrite: true, result: false };
      }
      item.holat = holat;
      return { result: true };
    });
  }

  const { updateHolatStmt } = await getSqliteContext();
  const result = updateHolatStmt.run(holat, numericId);
  return result.changes > 0;
}

export async function ochirAriza(id) {
  const numericId = Number(id);
  if (isBlobEnabled()) {
    return updateBlobStore((data) => {
      const index = data.items.findIndex((row) => Number(row.id) === numericId);
      if (index === -1) {
        return { skipWrite: true, result: false };
      }
      data.items.splice(index, 1);
      return { result: true };
    });
  }

  const { deleteStmt } = await getSqliteContext();
  const result = deleteStmt.run(numericId);
  return result.changes > 0;
}
