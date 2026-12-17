import { DatabaseSync } from "node:sqlite";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const DB_PATH = path.join(__dirname, "arizalar.db");
const db = new DatabaseSync(DB_PATH);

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

export const ALLOWED_HOLATLAR = ["yangi", "jarayonda", "mijoz", "rad"];

const insertArizaStmt = db.prepare(
  "INSERT INTO arizalar (ism, telefon, xizmat, izoh) VALUES (?, ?, ?, ?)"
);
const updateHolatStmt = db.prepare("UPDATE arizalar SET holat = ? WHERE id = ?");
const deleteArizaStmt = db.prepare("DELETE FROM arizalar WHERE id = ?");
const countHolatStmt = db.prepare(
  "SELECT holat, COUNT(*) AS soni FROM arizalar GROUP BY holat"
);

export function saqlaAriza({ ism, telefon, xizmat, izoh = "" }) {
  const result = insertArizaStmt.run(ism, telefon, xizmat, izoh);
  return Number(result.lastInsertRowid);
}

export function olArizalar({ q = "", holat = "" } = {}) {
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

export function olHolatHisobi() {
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

export function yangilaArizaHolati(id, holat) {
  if (!ALLOWED_HOLATLAR.includes(holat)) {
    return false;
  }
  const result = updateHolatStmt.run(holat, Number(id));
  return result.changes > 0;
}

export function ochirAriza(id) {
  const result = deleteArizaStmt.run(Number(id));
  return result.changes > 0;
}

export default db;
