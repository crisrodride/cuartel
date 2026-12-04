// server.mjs — panel «Matriz»: clon de las pantallas de Asana que usamos (matriz,
// bloqueados por aprobaciones, cartera de proyectos, objetivos). Node puro + SQLite.
// Modo demo sin data/token.txt; modo real en cuanto Cristian pega el token de Asana.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createHash, createHmac } from 'node:crypto';
import Database from 'better-sqlite3';
import { crearFuente } from './asana.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const DATA = process.env.MATRIZ_DATA || path.join(HERE, 'data');
fs.mkdirSync(DATA, { recursive: true });
const PORT = Number(process.env.PORT || 8878);
const CFG = JSON.parse(fs.readFileSync(path.join(HERE, 'data/config.json'), 'utf8'));
const db = new Database(process.env.MATRIZ_DB || path.join(DATA, 'matriz.db'));
db.pragma('journal_mode = WAL');

// ---------- BD ----------
db.exec(`
CREATE TABLE IF NOT EXISTS tareas (
  gid TEXT PRIMARY KEY, nombre TEXT, notas TEXT,
  proyecto TEXT, proyecto_gid TEXT, seccion TEXT,
  asignado TEXT, due TEXT, completed INTEGER DEFAULT 0, actualizado TEXT
);
CREATE TABLE IF NOT EXISTS decisiones (
  gid TEXT PRIMARY KEY, nombre TEXT, decision TEXT, nota TEXT, resuelta_en TEXT
);
CREATE TABLE IF NOT EXISTS objetivos (
  id INTEGER PRIMARY KEY AUTOINCREMENT, nombre TEXT, meta REAL, actual REAL,
  unidad TEXT DEFAULT '€', principal INTEGER DEFAULT 0
);
CREATE TABLE IF NOT EXISTS meta (clave TEXT PRIMARY KEY, valor TEXT);
`);
const setMeta = (k, v) => db.prepare('INSERT INTO meta VALUES (?,?) ON CONFLICT(clave) DO UPDATE SET valor=excluded.valor').run(k, v);
const getMeta = (k) => db.prepare('SELECT valor FROM meta WHERE clave=?').get(k)?.valor ?? null;

if (!db.prepare('SELECT COUNT(*) c FROM objetivos').get().c) {
  const ins = db.prepare('INSERT INTO objetivos (nombre, meta, actual, unidad, principal) VALUES (?,?,?,?,?)');
  ins.run('Facturación 2026', 1000000, 512400, '€', 1);
  for (const [n, m, a] of [['Rentals', 450000, 260000], ['Inverpro', 250000, 95400], ['PizzeríaOS', 120000, 68000], ['Halo', 80000, 34000], ['Otros', 100000, 55000]])
    ins.run(n, m, a, '€', 0);
}

// ---------- fuente Asana / demo ----------
const tokenPath = path.join(DATA, 'token.txt');
const leerToken = () => { try { return fs.readFileSync(tokenPath, 'utf8').trim(); } catch { return ''; } };
let fuente = crearFuente({ token: process.env.ASANA_TOKEN || leerToken(), base: process.env.ASANA_API || 'https://app.asana.com/api/1.0' });
let usuario = fuente.modo === 'demo' ? 'demo' : null;

async function sync() {
  const proyectos = await fuente.projects();
  const up = db.prepare(`INSERT INTO tareas (gid,nombre,proyecto,proyecto_gid,seccion,asignado,due,completed,actualizado)
    VALUES (@gid,@nombre,@proyecto,@proyecto_gid,@seccion,@asignado,@due,@completed,@ahora)
    ON CONFLICT(gid) DO UPDATE SET nombre=@nombre,proyecto=@proyecto,proyecto_gid=@proyecto_gid,seccion=@seccion,asignado=@asignado,due=@due,completed=@completed,actualizado=@ahora`);
  let total = 0;
  for (const p of proyectos) {
    const tareas = await fuente.tasks(p.gid);
    for (const t of tareas) {
      up.run({
        gid: t.gid, nombre: t.name || '', proyecto: p.name, proyecto_gid: p.gid,
        seccion: t.section?.name ?? null, asignado: t.assignee?.name ?? null,
        due: t.due_on || null, completed: t.completed ? 1 : 0, ahora: new Date().toISOString(),
      });
      total++;
    }
  }
  // desaparecidas de Asana -> fuera del espejo (las decisiones locales viven en su tabla)
  setMeta('synced_at', new Date().toISOString());
  setMeta('modo', fuente.modo);
  return { total, modo: fuente.modo };
}

// ---------- autenticación (patrón vinted-ledger: clave + cookie sin estado) ----------
const CRED = (() => { try { return fs.readFileSync(path.join(DATA, 'auth.txt'), 'utf8').trim(); } catch { return null; } })();
const CLAVE = CRED && CRED.includes(':') ? CRED.slice(CRED.indexOf(':') + 1) : CRED;
const SECRET = createHash('sha256').update('matriz:' + (CRED || 'dev')).digest('hex').slice(0, 32);
const NOAUTH = process.env.MATRIZ_NOAUTH === '1' || !CRED;
const firm = (exp) => `${exp}.${createHmac('sha256', SECRET).update(String(exp)).digest('hex').slice(0, 24)}`;
const sesiona = (v) => {
  if (!v || !v.includes('.')) return false;
  const [exp, h] = v.split('.');
  return Number(exp) > Date.now() && firm(Number(exp)) === v;
};
const cookieDe = (req) => (req.headers.cookie || '').split(';').map((s) => s.trim()).find((s) => s.startsWith('matriz='))?.slice(7);
const basicOk = (req) => {
  const h = req.headers.authorization || '';
  if (!h.startsWith('Basic ') || !CRED) return false;
  const par = Buffer.from(h.slice(6), 'base64').toString('utf8');
  return par === CRED || par.split(':')[1] === CLAVE;
};
const autenticado = (req) => NOAUTH || basicOk(req) || sesiona(cookieDe(req));

// ---------- helpers HTTP ----------
const send = (res, code, body, type = 'application/json; charset=utf-8', extra = {}) => {
  res.writeHead(code, { 'Content-Type': type, ...extra });
  res.end(typeof body === 'string' || Buffer.isBuffer(body) ? body : JSON.stringify(body));
};
async function cuerpo(req) {
  const raw = await new Promise((ok) => { let s = ''; req.on('data', (c) => (s += c)); req.on('end', () => ok(s)); });
  try { return JSON.parse(raw || '{}'); } catch { return Object.fromEntries(new URLSearchParams(raw)); }
}

// ---------- vista tablero ----------
const hoy = () => new Date().toISOString().slice(0, 10);
function board() {
  const abiertas = db.prepare('SELECT * FROM tareas WHERE completed=0 ORDER BY CASE WHEN due IS NULL THEN 1 ELSE 0 END, due').all();
  const porSeccion = (proy, secc) => abiertas.filter((t) => t.proyecto === proy && t.seccion === secc);
  const matriz = (CFG.cuadrantes || []).map((s) => ({
    seccion: s,
    tareas: porSeccion(CFG.proyectoMatriz, s).map((t) => ({ ...t, vencida: !!t.due && t.due < hoy() })),
  }));
  const top3 = matriz[0]?.tareas.slice(0, 3).map((t) => t.gid) ?? [];
  const bloqueados = porSeccion(CFG.proyectoAgentes, CFG.seccionBloqueados).map((t) => ({ ...t, vencida: !!t.due && t.due < hoy() }));
  const nombres = [...new Set(abiertas.map((t) => t.proyecto))];
  const orden = (CFG.cartera || []);
  nombres.sort((a, b) => {
    const ia = orden.indexOf(a), ib = orden.indexOf(b);
    return (ia < 0 ? 99 : ia) - (ib < 0 ? 99 : ib) || a.localeCompare(b);
  });
  const proyectos = nombres.filter((p) => p !== CFG.proyectoMatriz && p !== CFG.proyectoAgentes).map((p) => {
    const ts = abiertas.filter((t) => t.proyecto === p);
    const vencidas = ts.filter((t) => t.due && t.due < hoy()).length;
    return { nombre: p, abiertas: ts.length, vencidas, color: vencidas >= (CFG.vencidasParaRojo || 3) ? 'rojo' : vencidas >= 1 ? 'amarillo' : 'verde' };
  });
  const objs = db.prepare('SELECT * FROM objetivos ORDER BY principal DESC, id').all();
  return {
    modo: fuente.modo, usuario, synced_at: getMeta('synced_at'),
    matriz, top3, bloqueados, proyectos,
    objetivos: { principal: objs.find((o) => o.principal) || null, hijos: objs.filter((o) => !o.principal) },
  };
}

// ---------- servidor ----------
const server = await import('node:http').then(({ createServer }) => createServer(async (req, res) => {
  const u = new URL(req.url, 'http://x');
  const p = u.pathname;
  try {
    // login / salida
    if (p === '/login' && req.method === 'GET') {
      return send(res, 200, `<!doctype html><meta charset=utf-8><meta name=viewport content="width=device-width,initial-scale=1">
<title>Matriz — acceso</title><body style="font:16px system-ui;display:grid;place-items:center;min-height:90vh;background:#0f1115;color:#eee">
<form method=post action=/login style="display:grid;gap:12px;width:min(84vw,340px)">
<h2 style="margin:0">🔨 Matriz</h2>
<input name=clave type=password placeholder="clave" autofocus style="min-height:44px;padding:8px;border-radius:8px;border:1px solid #333;background:#181b22;color:#eee">
<button style="min-height:44px;border-radius:8px;border:0;background:#4f7cff;color:#fff;font-weight:600">Entrar</button>
</form></body>`, 'text/html; charset=utf-8');
    }
    if (p === '/login' && req.method === 'POST') {
      const c = await cuerpo(req);
      if (NOAUTH || c.clave === CLAVE) {
        const exp = Date.now() + 30 * 864e5;
        return send(res, 302, '', 'text/plain', { 'Set-Cookie': `matriz=${firm(exp)}; Path=/; Max-Age=2592000; HttpOnly; SameSite=Lax`, Location: '/' });
      }
      return send(res, 401, 'clave incorrecta — <a href=/login style="color:#8ab">probar de nuevo</a>', 'text/html; charset=utf-8');
    }
    if (p === '/salir') return send(res, 302, '', 'text/plain', { 'Set-Cookie': 'matriz=; Path=/; Max-Age=0', Location: '/login' });

    if (!autenticado(req)) {
      const quiereJson = p.startsWith('/api/');
      return quiereJson ? send(res, 401, { error: 'no autenticado' }) : send(res, 302, '', 'text/plain', { Location: '/login' });
    }

    if (req.method === 'GET' && p === '/') {
      return send(res, 200, fs.readFileSync(path.join(HERE, 'index.html')), 'text/html; charset=utf-8');
    }
    if (req.method === 'GET' && p === '/api/estado') {
      return send(res, 200, { ok: true, modo: fuente.modo, usuario, synced_at: getMeta('synced_at'), tareas: db.prepare('SELECT COUNT(*) c FROM tareas').get().c, token_configurado: !!leerToken() });
    }
    if (req.method === 'POST' && p === '/api/sync') {
      const r = await sync();
      return send(res, 200, { ok: true, ...r });
    }
    if (req.method === 'GET' && p === '/api/board') return send(res, 200, board());

    let m;
    if ((m = p.match(/^\/api\/tarea\/([^/]+)\/completar$/)) && req.method === 'POST') {
      const { completed } = await cuerpo(req);
      const val = completed === undefined ? 0 : (completed ? 1 : 0);
      await fuente.complete(m[1], !!val);
      db.prepare('UPDATE tareas SET completed=?, actualizado=? WHERE gid=?').run(val, new Date().toISOString(), m[1]);
      return send(res, 200, { ok: true, gid: m[1], completed: !!val });
    }
    if ((m = p.match(/^\/api\/tarea\/([^/]+)\/decidir$/)) && req.method === 'POST') {
      const { decision, nota } = await cuerpo(req);
      if (!['aprobado', 'rechazado', 'cambios'].includes(decision)) return send(res, 400, { error: 'decision ha de ser aprobado|rechazado|cambios' });
      const t = db.prepare('SELECT * FROM tareas WHERE gid=?').get(m[1]);
      if (!t) return send(res, 404, { error: 'tarea no está en el espejo (sincroniza)' });
      const fecha = new Date().toISOString().slice(0, 10);
      const txt = { aprobado: '✅', rechazado: '❌', cambios: '↩️' }[decision];
      await fuente.addStory(m[1], `${txt} ${decision} desde la Matriz (DGX)${nota ? `: ${nota}` : ''} — ${fecha}`);
      if (decision === 'aprobado') await fuente.moveSection(m[1], t.proyecto_gid, CFG.seccionAprobado);
      if (decision === 'rechazado') await fuente.moveSection(m[1], t.proyecto_gid, CFG.seccionRechazado);
      db.prepare(`INSERT INTO decisiones (gid,nombre,decision,nota,resuelta_en) VALUES (?,?,?,?,?)
        ON CONFLICT(gid) DO UPDATE SET decision=excluded.decision, nota=excluded.nota, resuelta_en=excluded.resuelta_en`)
        .run(m[1], t.nombre, decision, nota || null, new Date().toISOString());
      await sync().catch(() => {});
      return send(res, 200, { ok: true, decision, tarea: t.nombre });
    }
    // cola de decisiones para los agentes: qué he aprobado y aún no han recogido
    if (req.method === 'GET' && p === '/api/decisiones') {
      const desde = u.searchParams.get('desde');
      let q = db.prepare('SELECT * FROM decisiones ORDER BY resuelta_en DESC LIMIT 100');
      let filas = q.all();
      if (desde) filas = filas.filter((f) => f.resuelta_en > desde);
      return send(res, 200, { decisiones: filas });
    }
    if (req.method === 'POST' && p === '/api/objetivo') {
      const { id, actual } = await cuerpo(req);
      db.prepare('UPDATE objetivos SET actual=? WHERE id=?').run(Number(actual), Number(id));
      return send(res, 200, { ok: true });
    }
    if (req.method === 'POST' && p === '/api/token') {
      const { token } = await cuerpo(req);
      if (!token || token.length < 10) return send(res, 400, { error: 'token demasiado corto' });
      fs.mkdirSync(DATA, { recursive: true });
      fs.writeFileSync(tokenPath, token.trim() + '\n', { mode: 0o600 });
      fuente = crearFuente({ token: token.trim(), base: process.env.ASANA_API || 'https://app.asana.com/api/1.0' });
      usuario = await fuente.me().then((u) => u?.name).catch(() => null);
      const r = await sync().catch((e) => ({ error: String(e.message || e) }));
      return send(res, r.error ? 502 : 200, { ok: !r.error, ...r });
    }
    return send(res, 404, { error: `no existe ${p}` });
  } catch (e) {
    return send(res, 500, { error: String(e?.message || e) });
  }
}));

server.listen(PORT, () => {
  fs.writeFileSync(path.join(DATA, 'server.pid'), String(process.pid));
  console.log(`[matriz] :${PORT} modo=${fuente.modo} pid=${process.pid}`);
  sync().then((r) => console.log('[matriz] sync inicial', JSON.stringify(r))).catch((e) => console.error('[matriz] sync inicial FALLA:', e.message));
});
const intervalo = (CFG.minutosSync || 10) * 60e3;
setInterval(() => sync().catch((e) => console.error('[matriz] sync:', e.message)), intervalo);
