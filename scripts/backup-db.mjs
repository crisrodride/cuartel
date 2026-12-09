// backup-db.mjs — copia diaria del espejo SQLite de Cuartel.
// La BD guarda lo que NO existe en Asana: dependencias, responsables múltiples,
// decisiones, objetivos, formularios y envíos de intake. Si el DGX muere, eso se pierde.
// Hace checkpoint del WAL, copia a data/backups/matriz-AAAA-MM-DD.db y deja solo las 7 más recientes.
// Uso: node scripts/backup-db.mjs   (lo lanza el cron del host con docker exec; ver README)
import Database from 'better-sqlite3';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const DATA = process.env.MATRIZ_DATA || path.join(HERE, '..', 'data');
const DB = process.env.MATRIZ_DB || path.join(DATA, 'matriz.db');
const DEST = path.join(DATA, 'backups');

if (!fs.existsSync(DB)) { console.error('[backup] no existe ' + DB); process.exit(1); }
fs.mkdirSync(DEST, { recursive: true });

const db = new Database(DB);
db.pragma('wal_checkpoint(TRUNCATE)'); // el WAL crecía sin límite: esto lo vacía en la copia
const dia = new Date().toLocaleDateString('en-CA', { timeZone: 'Europe/Madrid' });
const tmp = path.join(DEST, `.matriz-${dia}.db.tmp`);
const final = path.join(DEST, `matriz-${dia}.db`);
db.backup(tmp).then(() => {
  fs.renameSync(tmp, final); // rename atómico: nunca queda una copia a medias
  db.close();
  const copias = fs.readdirSync(DEST).filter((f) => /^matriz-\d{4}-\d{2}-\d{2}\.db$/.test(f)).sort();
  for (const viejo of copias.slice(0, Math.max(0, copias.length - 7))) fs.rmSync(path.join(DEST, viejo), { force: true });
  const kb = Math.round(fs.statSync(final).size / 1024);
  console.log(`[backup] ${path.basename(final)} ok (${kb} KB, ${Math.min(copias.length, 7)} copias)`);
}).catch((e) => { console.error('[backup] fallo:', e.message); try { db.close(); } catch {} process.exit(1); });