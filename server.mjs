// server.mjs — panel «Matriz»: clon de las pantallas de Asana que usamos (matriz,
// bloqueados por aprobaciones, cartera de proyectos, objetivos). Node puro + SQLite.
// Modo demo sin data/token.txt; modo real en cuanto Cristian pega el token de Asana.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createHash, createHmac, randomBytes } from 'node:crypto';
import Database from 'better-sqlite3';
import * as webpush from 'web-push'; // v3+: exports nombrados, sin default
import { crearFuente } from './asana.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const DATA = process.env.MATRIZ_DATA || path.join(HERE, 'data');
fs.mkdirSync(DATA, { recursive: true });
const PORT = Number(process.env.PORT || 8878);
const CFG_PATH = fs.existsSync(path.join(DATA, 'config.json')) ? path.join(DATA, 'config.json') : path.join(HERE, 'data/config.json');
const CFG = JSON.parse(fs.readFileSync(CFG_PATH, 'utf8'));
const db = new Database(process.env.MATRIZ_DB || path.join(DATA, 'matriz.db'));
db.pragma('journal_mode = WAL');

// ---------- BD ----------
db.exec(`
CREATE TABLE IF NOT EXISTS tareas (
  gid TEXT PRIMARY KEY, nombre TEXT, notas TEXT,
  proyecto TEXT, proyecto_gid TEXT, seccion TEXT,
  asignado TEXT, due TEXT, completed INTEGER DEFAULT 0, actualizado TEXT
);
CREATE TABLE IF NOT EXISTS comentarios (
  gid TEXT PRIMARY KEY, task_gid TEXT, texto TEXT, quien TEXT, cuando TEXT
);
CREATE TABLE IF NOT EXISTS decisiones (
  gid TEXT PRIMARY KEY, nombre TEXT, decision TEXT, nota TEXT, resuelta_en TEXT
);
CREATE TABLE IF NOT EXISTS objetivos (
  id INTEGER PRIMARY KEY AUTOINCREMENT, nombre TEXT, meta REAL, actual REAL,
  unidad TEXT DEFAULT '€', principal INTEGER DEFAULT 0
);
CREATE TABLE IF NOT EXISTS meta (clave TEXT PRIMARY KEY, valor TEXT);
CREATE TABLE IF NOT EXISTS suscripciones (endpoint TEXT PRIMARY KEY, creado TEXT);
CREATE TABLE IF NOT EXISTS dependencias (task_gid TEXT NOT NULL, dep_gid TEXT NOT NULL, PRIMARY KEY (task_gid, dep_gid));
CREATE TABLE IF NOT EXISTS formularios (slug TEXT PRIMARY KEY, titulo TEXT, proyecto TEXT, seccion TEXT, nota TEXT, creado TEXT);
CREATE TABLE IF NOT EXISTS intake (id INTEGER PRIMARY KEY AUTOINCREMENT, slug TEXT, titulo TEXT, quien TEXT, created TEXT);
`);
// migración ligera: SQLite no admite IF NOT EXISTS en ADD COLUMN; repetir es no-op
for (const col of ['estado TEXT', 'num_subtasks INTEGER DEFAULT 0', 'num_completed_subtasks INTEGER DEFAULT 0', 'completed_at TEXT', 'responsables TEXT']) {
  try { db.exec(`ALTER TABLE tareas ADD COLUMN ${col}`); } catch {}
}
try { db.exec('ALTER TABLE suscripciones ADD COLUMN usuario TEXT'); } catch {}
try { db.exec('ALTER TABLE suscripciones ADD COLUMN keys TEXT'); } catch {}
// avisos de Asana ya vistos (se marcan al abrir la ficha de la tarea): que el badge no
// vuelva a contarlos tras recargar la página. GID de la notificación → fecha.
try { db.exec('CREATE TABLE IF NOT EXISTS notifs_vistas (gid TEXT PRIMARY KEY, cuando TEXT)'); } catch {}
// comentarios que la sync copia de Asana (la API /notifications no existe con este token:
// los comentarios reales se recogen de /tasks/:gid/stories). `espejo` = se escribió en la
// app, no hay que re-copiarlo nunca.
try { db.exec('ALTER TABLE comentarios ADD COLUMN espejo INTEGER DEFAULT 0'); } catch {}

// Estados del selector (4): «Hecho» NO es estado, es el tick completed de Asana.
// El plan gratis no tiene Custom Fields (la API responde 402): el estado viaja en ETIQUETAS del workspace.
// «Sin empezar» = tarea sin ninguna de estas etiquetas.
const ESTADOS = ['Sin empezar', 'En proceso', 'En espera', 'En revisión'];
const ESTADOS_CON_TAG = ESTADOS.filter((e) => e !== 'Sin empezar');

// ---------- web push (portátil + móvil con el mismo mecanismo) ----------
const VAPID_PATH = path.join(DATA, 'vapid.json');
let vapid = null;
try { vapid = JSON.parse(fs.readFileSync(VAPID_PATH, 'utf8')); } catch {}
if (!vapid) {
  vapid = webpush.generateVAPIDKeys();
  fs.writeFileSync(VAPID_PATH, JSON.stringify(vapid));
  try { fs.chmodSync(VAPID_PATH, 0o600); } catch {}
}
webpush.setVapidDetails('mailto:constructor@dgx.local', vapid.publicKey, vapid.privateKey);
async function notificar(title, body, url = '/', tag = 'matriz', uid = null) {
  const subs = uid
    ? db.prepare('SELECT endpoint, keys FROM suscripciones WHERE usuario=? OR usuario IS NULL').all(uid)
    : db.prepare('SELECT endpoint, keys FROM suscripciones').all();
  for (const s of subs) {
    try { await webpush.sendNotification({ endpoint: s.endpoint, keys: s.keys ? JSON.parse(s.keys) : undefined }, JSON.stringify({ title, body, url, tag })); }
    catch (e) { if ([404, 410].includes(e.statusCode)) db.prepare('DELETE FROM suscripciones WHERE endpoint=?').run(s.endpoint); }
  }
  return subs.length;
}
const setMeta = (k, v) => db.prepare('INSERT INTO meta VALUES (?,?) ON CONFLICT(clave) DO UPDATE SET valor=excluded.valor').run(k, v);
const getMeta = (k) => db.prepare('SELECT valor FROM meta WHERE clave=?').get(k)?.valor ?? null;

if (!db.prepare('SELECT COUNT(*) c FROM objetivos').get().c) {
  const ins = db.prepare('INSERT INTO objetivos (nombre, meta, actual, unidad, principal) VALUES (?,?,?,?,?)');
  ins.run('Facturación 2026', 1000000, 0, '€', 1); // cifra real la pone Cristian; nunca semilla inventada
  for (const [n, m, a] of [['Rentals', 0, 0], ['Inverpro', 0, 0], ['PizzeríaOS', 0, 0], ['Halo', 0, 0], ['Otros', 0, 0]])
    ins.run(n, m, a, '€', 0);
}

// ---------- fuente Asana / demo ----------
const tokenPath = path.join(DATA, 'token.txt');
const leerToken = () => { try { return fs.readFileSync(tokenPath, 'utf8').trim(); } catch { return ''; } };
const ASANA_BASE = process.env.ASANA_API || 'https://app.asana.com/api/1.0';
let fuente = crearFuente({ token: process.env.ASANA_TOKEN || leerToken(), base: ASANA_BASE, workspace: CFG.workspace || undefined });
let usuario = fuente.modo === 'demo' ? 'demo' : null;

// mutex casero: temporizador + botón + post-decisión + webhook no lanzan dos syncs a la vez
let syncando = null;
const syncSegura = () => { if (!syncando) syncando = sync().finally(() => { syncando = null; }); return syncando; };
// mutex casero de la recogida de comentarios (la llaman la sync y el webhook)
let recogiendo = null;
const recogerSeguro = () => { if (!recogiendo) recogiendo = recogerComentarios().finally(() => { recogiendo = null; }); return recogiendo; };
// los comentarios se recogen con su propia cadencia: la sync corre cada N minutos y recorrer
// /tasks/:gid/stories de todas las tareas vivas es lo más caro que hay aquí, no debe correr
// con cada sync (se llamaba desde sync() y duplicaba el trabajo).
const intervaloCom = Math.max(1, Number(CFG.minutosSyncCom) || 30) * 60e3;
let ultimoCom = 0;
async function recogerComentariosSiToca() {
  if (Date.now() - ultimoCom < intervaloCom) return 0;
  ultimoCom = Date.now();
  return recogerSeguro().catch(() => 0);
}
// gids creados optimistamente hace <3 min: la sync en vuelo (snapshot anterior) no debe borrarlos
const recienCreados = new Map();
// Asana a veces crea la tarea y responde 5xx/timing-out: antes de fallar al usuario, comprobamos si la creó.
async function crearTareaSegura(arg) {
  try { return await fuente.createTask(arg); }
  catch (e) {
    const hallada = fuente.findRecent ? await fuente.findRecent(arg.nombre, arg.proyecto_gid) : null;
    if (hallada) { console.log(`[matriz] createTask falló (${String(e?.message || e).slice(0, 100)}) pero Asana la creó: gid=${hallada.gid}`); return hallada; }
    console.error('[matriz] createTask error:', String(e?.message || e).slice(0, 200));
    throw e;
  }
}

// ---------- webhook de Asana: aviso instantáneo en vez de esperar al temporizador ----------
// El plan gratis deja crear webhooks; el recurso target es el workspace entero (una sola suscripción).
// Handshake: el PRIMER aviso trae x_hook_response_required y hay que responder devolviendo la cabecera X-Hook-Secret.
const WEBHOOK_RUTA = '/webhook/asana';
if (!process.env.WEBHOOK_SECRETO && !getMeta('webhook_secreto')) setMeta('webhook_secreto', randomBytes(16).toString('hex'));
const WEBHOOK_SECRETO = process.env.WEBHOOK_SECRETO || getMeta('webhook_secreto');
// Verificado contra la API real (7-dic): Asana IGNORA el `secret` que mandas; genera uno por webhook y
// lo entrega en el handshake. Con un webhook por proyecto hay varios secretos vivos -> set de válidos.
const WEBHOOK_SECRETOS = new Set([process.env.WEBHOOK_SECRETO || getMeta('webhook_secreto'), ...(JSON.parse(getMeta('webhook_secretos') || '[]'))].filter(Boolean));
const adoptarSecreto = (s) => { if (!s || WEBHOOK_SECRETOS.has(s)) return; WEBHOOK_SECRETOS.add(s); setMeta('webhook_secretos', JSON.stringify([...WEBHOOK_SECRETOS].slice(-24))); };
const webhookUrl = () => (CFG.publicUrl || 'https://matriz.solvex.works').replace(/\/$/, '') + WEBHOOK_RUTA;
// rafaguita de avisos (crear tarea dispara 2-3) -> un solo sync tras 1,2 s en calma
let webhookTemporizador = null;
const syncPorWebhook = () => {
  clearTimeout(webhookTemporizador);
  webhookTemporizador = setTimeout(() => syncSegura().catch((e) => console.error('[matriz] sync-webhook:', e.message)), 1200);
};
async function asanaJson(method, p, body, conCabeceras = false) {
  const tok = process.env.ASANA_TOKEN || leerToken();
  const res = await fetch(ASANA_BASE + p, {
    method,
    headers: { Authorization: `Bearer ${tok}`, 'Content-Type': 'application/json' },
    body: body ? JSON.stringify(body) : undefined,
    signal: AbortSignal.timeout(15000),
  });
  const j = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(`${method} ${p} -> ${res.status} ${JSON.stringify(j).slice(0, 160)}`);
  return conCabeceras ? { j, hookSecret: res.headers.get('x-hook-secret') } : j;
}
// Idempotente: borra los nuestros y crea UNO POR PROYECTO. Comprobado contra la API real (7-dic): el
// webhook de workspace entero exige filtros whitelisted que el plan gratis no pasa (400), y el secreto que
// mandas se ignora (Asana genera uno por webhook). Con un webhook por proyecto el handshake pasa limpio.
async function registrarWebhook() {
  if (fuente.modo !== 'real' || !CFG.workspace) return null;
  const url = webhookUrl();
  // ojo: /webhooks sin `workspace` da 400 ("You should specify one of workspace"); hay que pasarlo o no lista ni borra
  const viejos = await asanaJson('GET', `/webhooks?workspace=${encodeURIComponent(String(CFG.workspace))}&per_page=100`).catch(() => ({ data: [] }));
  for (const w of viejos.data || []) if ((w.target || w.path) === url) await asanaJson('DELETE', `/webhooks/${w.gid}`).catch(() => {});
  const projs = (await asanaJson('GET', `/projects?workspace=${encodeURIComponent(String(CFG.workspace))}&limit=100`).catch(() => ({ data: [] }))).data || [];
  const gids = [];
  for (const pr of projs) {
    for (let intento = 0; ; intento++) {
      try {
        const r = await asanaJson('POST', '/webhooks', { data: { target: url, resource: String(pr.gid) } }, true);
        if (r.hookSecret) adoptarSecreto(r.hookSecret); // por si el POST /webhooks responde antes de que entre el handshake
        if (r.j?.data?.gid) gids.push(String(r.j.data.gid));
        break;
      } catch (e) {
        // borrar webhooks en Asana es asíncrono: el POST justo detrás puede ver aún el viejo -> 403 Duplicated
        if (intento === 0 && /Duplicated/i.test(String(e.message))) { await new Promise((r) => setTimeout(r, 2500)); continue; }
        console.log(`[matriz] webhook «${pr.name}»: ${String(e.message).slice(0, 110)}`);
        break;
      }
    }
    await new Promise((r) => setTimeout(r, 150)); // no abofetear la API
  }
  setMeta('webhook_gids', JSON.stringify(gids));
  setMeta('webhook_gid', gids[0] || '');
  console.log(`[matriz] webhooks registrados ${gids.length}/${projs.length} -> ${url}`);
  return gids[0] || null;
}

async function sync() {
  try {
  const proyectos = await fuente.projects();
  const vistos = [];
  const up = db.prepare(`INSERT INTO tareas (gid,nombre,proyecto,proyecto_gid,seccion,asignado,due,completed,estado,num_subtasks,num_completed_subtasks,completed_at,actualizado)
    VALUES (@gid,@nombre,@proyecto,@proyecto_gid,@seccion,@asignado,@due,@completed,@estado,@nsub,@ncsub,@completed_at,@ahora)
    ON CONFLICT(gid) DO UPDATE SET nombre=@nombre,proyecto=@proyecto,proyecto_gid=@proyecto_gid,seccion=@seccion,asignado=@asignado,due=@due,completed=@completed,
      estado=@estado,num_subtasks=@nsub,num_completed_subtasks=@ncsub,
      completed_at=CASE WHEN @completed=1 THEN COALESCE(completed_at,@ahora) ELSE NULL END, actualizado=@ahora`);
  let total = 0;
  for (const p of proyectos) {
    const tareas = await fuente.tasks(p.gid);
    for (const t of tareas) {
      const etq = (t.tags || []).map((x) => x.name).find((n) => ESTADOS_CON_TAG.includes(n));
      up.run({
        gid: t.gid, nombre: t.name || '', proyecto: p.name, proyecto_gid: p.gid,
        seccion: t.section?.name ?? null, asignado: t.assignee?.name ?? null,
        due: t.due_on || null, completed: t.completed ? 1 : 0, ahora: new Date().toISOString(),
        estado: etq || 'Sin empezar', nsub: t.num_subtasks ?? 0, ncsub: t.num_completed_subtasks ?? 0,
        completed_at: t.completed ? new Date().toISOString() : null,
      });
      total++;
      vistos.push(t.gid);
    }
  }
  // desaparecidas de Asana -> fuera del espejo (borrado real; las decisiones locales viven en su tabla)
  let borradas = 0;
  if (proyectos.length) {
    db.exec('CREATE TEMP TABLE IF NOT EXISTS _vistos (gid TEXT PRIMARY KEY); DELETE FROM _vistos;');
    const insV = db.prepare('INSERT OR IGNORE INTO _vistos VALUES (?)');
    for (const g of vistos) { insV.run(g); recienCreados.delete(g); } // la sync ya lo ha visto: deja de estar en garantía
    for (const [g, ts] of recienCreados) { if (Date.now() - ts > 180000) recienCreados.delete(g); else insV.run(g); }
    // el espejo es de UNA sola fuente: lo que Asana ya no trae (p.ej. proyecto archivado) se fuera
    borradas = db.prepare('DELETE FROM tareas WHERE gid NOT IN (SELECT gid FROM _vistos)').run().changes;
    // y las dependencias locales de las que ya no existen, también
    db.prepare('DELETE FROM dependencias WHERE task_gid NOT IN (SELECT gid FROM tareas) OR dep_gid NOT IN (SELECT gid FROM tareas)').run();
  }
  // regla ligera (roadmap Asana): vencida + sin dueño -> se asigna al dueno del token, con nota en Asana
  let autoasig = 0;
  if (CFG.autoAsignarVencidas !== false && fuente.assignTask) {
    try {
      const hues = db.prepare("SELECT gid FROM tareas WHERE completed=0 AND (asignado IS NULL OR asignado='') AND due IS NOT NULL AND due < ? LIMIT 10").all(hoy());
      if (hues.length) {
        const yo = await fuente.me();
        for (const c of hues) {
          try {
            await fuente.assignTask(c.gid, yo.gid);
            await fuente.addStory(c.gid, 'Enfoque ⚓: vencida y sin dueño, te la asigno automaticamente.');
            db.prepare('UPDATE tareas SET asignado=?, actualizado=? WHERE gid=?').run(yo.name, new Date().toISOString(), c.gid);
            autoasig++;
          } catch {}
        }
      }
    } catch {}
  }
  // comentarios reales: /notifications no existe con este token, así que se recogen de
  // /tasks/:gid/stories (verificado que funciona). Cadencia propia: no en cada sync.
  await recogerComentariosSiToca();
  setMeta('synced_at', new Date().toISOString());
  setMeta('modo', fuente.modo);
  setMeta('last_sync_error', '');
  // aviso push si han caído tareas nuevas en «Decide» (bloqueadas esperando a Cristian)
  try {
    const n = db.prepare('SELECT COUNT(*) c FROM tareas WHERE completed=0 AND seccion=?').get(CFG.seccionBloqueados)?.c ?? 0;
    const antes = Number(getMeta('avisado_bloqueados') ?? n);
    if (n > antes) await notificar('Te tocan ' + n + ' decisiones', 'Hay tareas bloqueadas esperando tu OK en el Enfoque.', '/', 'decide', ADMIN.id);
    setMeta('avisado_bloqueados', String(n));
    // avisos a usuarios limitados (Erick): asignaciones nuevas suyas y vencidas suyas
    for (const eu of USERS.filter((x) => x.vista === 'limitada')) {
      const suyas = db.prepare('SELECT due, asignado, proyecto FROM tareas WHERE completed=0').all().filter((t) => visible(eu, t));
      const asig = suyas.filter((t) => esAsignado(eu, t)).length;
      const venc = suyas.filter((t) => t.due && t.due < hoy()).length;
      if (asig > Number(getMeta('avis_asig_' + eu.id) ?? asig)) await notificar('Tareas nuevas para ti', 'Te han asignado trabajo nuevo en el Enfoque.', '/', 'asig', eu.id);
      if (venc > 0 && venc > Number(getMeta('avis_venc_' + eu.id) ?? venc)) await notificar('Tienes ' + venc + ' tareas vencidas', 'Fechas pasadas que hay que cerrar.', '/', 'venc', eu.id);
      setMeta('avis_asig_' + eu.id, String(asig));
      setMeta('avis_venc_' + eu.id, String(venc));
    }
  } catch {}
  return { total, borradas, modo: fuente.modo, autoasig };
  } catch (e) {
    setMeta('last_sync_error', String(e?.message || e).slice(0, 300));
    throw e;
  }
}

// ---------- recogida de comentarios reales (la bandeja de avisos los necesita) ----------
// La API pública de Asana NO expone /notifications con este token (verificado el 12-dic:
// «No matching route for request»). Lo que sí funciona es /tasks/:gid/stories?type=comment.
// Así que se recorre los proyectos y se copia al espejo lo posterior a la última pasada
// (el «hasta cuándo» vive en meta.com_corte). Solo se copia lo posterior: la primera pasada
// marca el corte SIN volcar todo el historial (nada de avalancha de «sin leer» al desplegar).
const COM_MAX_POR_PROY = 40; // techo de llamadas a Asana por sync: los proyectos se cogen por fecha
async function recogerComentarios() {
  if (!fuente.stories) return 0;
  try {
    const proyectos = await fuente.projects();
    const corte = getMeta('com_corte');
    // primera pasada: el corte se pone AHORA, no en 1970 — la bandeja arranca con lo que
    // llegue después del despliegue, sin avalancha de comentarios viejos
    if (!corte) { setMeta('com_corte', new Date().toISOString()); return 0; }
    let nuevos = 0;
    for (const p of proyectos.slice(0, COM_MAX_POR_PROY)) {
      const ts = await fuente.tasks(p.gid);
      const vivas = ts.filter((t) => !t.completed).slice(0, 60);
      for (const t of vivas) {
        const sts = await fuente.stories(t.gid).catch(() => []);
        for (const s of sts || []) {
          if (!s || !s.gid || String(s.gid).startsWith('story-')) continue; // los del fixture demo no son gids reales
          if (!s.created_at || s.created_at <= corte) continue;
          const r = db.prepare('INSERT OR IGNORE INTO comentarios (gid, task_gid, texto, quien, cuando, espejo) VALUES (?,?,?,?,?,0)').run(String(s.gid), t.gid, String(s.text || '').slice(0, 2000), s.created_by?.name || 'Alguien', s.created_at);
          if (r.changes) nuevos++;
        }
      }
    }
    // el corte avanza hasta el último comentario VISTO (sea nuevo o viejo): si no, una sync
    // fallida a mitad re-copiaría los mismos comentarios una y otra vez
    const max = db.prepare('SELECT MAX(cuando) m FROM comentarios').get()?.m;
    if (max && max > corte) setMeta('com_corte', max);
    if (nuevos) {
      console.log(`[matriz] ${nuevos} comentarios nuevos de Asana en la bandeja`);
      await notificar('Nuevos comentarios en tus tareas', `Hay ${nuevos} comentarios nuevos en el Enfoque.`, '/', 'com-' + Date.now(), null);
    }
    return nuevos;
  } catch (e) {
    console.error('[matriz] recogerComentarios:', String(e?.message || e).slice(0, 160));
    return 0;
  }
}

// ---------- autenticación (patrón vinted-ledger: clave + cookie sin estado) ----------
const CRED = (() => { try { return fs.readFileSync(path.join(DATA, 'auth.txt'), 'utf8').trim(); } catch { return null; } })();
const CLAVE = CRED && CRED.includes(':') ? CRED.slice(CRED.indexOf(':') + 1) : CRED;
const SECRET = createHash('sha256').update('matriz:' + (CRED || 'dev')).digest('hex').slice(0, 32);
const NOAUTH = process.env.MATRIZ_NOAUTH === '1' || !CRED;
// Usuarios: data/usuarios.json [{id,nombre,clave,admin?,vista:'completa'|'limitada',asana:[],proyectos:[]}]
// Si no existe el fichero, uno solo desde auth.txt (compatibilidad total).
const USERS = (() => {
  try { return JSON.parse(fs.readFileSync(path.join(DATA, 'usuarios.json'), 'utf8')); }
  catch { return [{ id: ((CRED || 'carda').split(':')[0]) || 'carda', nombre: 'Cristian', clave: CLAVE || 'demo', admin: true, vista: 'completa', asana: ['Cristian'] }]; }
})();
const ADMIN = USERS.find((u) => u.admin) || USERS[0];
const userPorId = (id) => USERS.find((x) => x.id === String(id || '').trim().toLowerCase()) || null;
// cookie: uid.exp.hmac (sobre «uid.exp»); también acepta el formato viejo «exp.hmac» → admin, no se desloguea a nadie
const firm = (uid, exp) => `${uid}.${exp}.${createHmac('sha256', SECRET).update(uid + '.' + exp).digest('hex').slice(0, 24)}`;
const firmViejo = (exp) => `${exp}.${createHmac('sha256', SECRET).update(String(exp)).digest('hex').slice(0, 24)}`;
const sesiona = (v) => {
  if (!v) return null;
  const q = v.split('.');
  if (q.length === 3) return Number(q[1]) > Date.now() && firm(q[0], Number(q[1])) === v ? q[0] : null;
  if (q.length === 2) return Number(q[0]) > Date.now() && firmViejo(q[0]) === v ? ADMIN.id : null;
  return null;
};
const cookieDe = (req) => (req.headers.cookie || '').split(';').map((s) => s.trim()).find((s) => s.startsWith('matriz='))?.slice(7);
const basicOk = (req) => {
  const h = req.headers.authorization || '';
  if (!h.startsWith('Basic ') || !CRED) return false;
  const par = Buffer.from(h.slice(6), 'base64').toString('utf8');
  return par === CRED || par.slice(par.indexOf(':') + 1) === CLAVE;
};
const autenticado = (req) => NOAUTH || basicOk(req) || !!sesiona(cookieDe(req));
const usuarioActual = (req) => userPorId(sesiona(cookieDe(req))) || (NOAUTH ? ADMIN : null);
// Visibilidad: 'completa' lo ve todo; 'limitada' solo sus proyectos y lo asignado a sus alias de Asana
const esProyecto = (t, cfg) => !!cfg && (t.proyecto === cfg || (t.proyecto || '').toLowerCase().includes(String(cfg).toLowerCase()));
// las secciones reales del proyecto Matriz tienen nombres con variantes/duplicados:
// se clasifican por palabras clave, no por nombre exacto de config
function cuadranteDeSec(sec) {
  const s = (sec || '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '');
  const urg = /urgente/.test(s) && !/no\s*urgente/.test(s);
  const imp = /importante/.test(s) && !/no\s*importante/.test(s);
  return urg && imp ? 0 : imp ? 1 : urg ? 2 : 3;
}
const esAsignado = (u, t) => (u.asana || []).some((n) => (t.asignado || '').toLowerCase().includes(String(n).toLowerCase()));
const visible = (u, t) => u.vista !== 'limitada' || esAsignado(u, t) || (u.proyectos || []).some((p) => esProyecto(t, p));

// ---------- pendientes del producto (lo que falta por configurar, dentro de la propia app) ----------
// No son tareas de Asana: son huecos del propio Enfoque. Se calculan en el servidor porque
// dependen de cosas que el navegador no ve (si hay clave de Stripe, si hay webhook, si el
// usuario limitado tiene proyectos). El admin los ve en Ajustes → «Pendientes de lanzamiento».
function pendientesProducto() {
  const out = [];
  const url = (CFG.publicUrl || 'https://matriz.solvex.works').replace(/\/$/, '');
  // 1. claves de Stripe: sin sk_ no se cobra; sin whsec_ el webhook no se puede verificar
  if (!STRIPE_SECRET) out.push({ id: 'stripe-secret', titulo: 'Poner la clave real de Stripe', detalle: 'Hoy hay un secret de prueba en data/stripe.json. Falta pegar el sk_test_ (o sk_live_) para poder cobrar de verdad.', donde: 'data/stripe.json' });
  else if (/ENFOQUE_PRUEBA|sk_test_0{5,}/.test(STRIPE_SECRET)) out.push({ id: 'stripe-secret', titulo: 'Cambiar el secret de prueba por el real', detalle: 'El placeholder sk_test_ENFOQUE_PRUEBA… ya permite probar el checkout de punta a punta, pero no cobra. Pega el sk_test_ real cuando vayas a cobrar.', donde: 'data/stripe.json' });
  if (!STRIPE_WH) out.push({ id: 'stripe-webhook', titulo: 'Registrar el webhook de Stripe y pegar el whsec_', detalle: `Crea el endpoint ${url}/webhook/stripe en Stripe (evento checkout.session.completed) y pega el whsec_ en data/stripe.json. Sin él, el servidor acepta eventos sin firmar: sirve para probar, no para producción.`, donde: 'data/stripe.json' });
  // 2. usuarios limitados sin proyectos: entran y no ven nada
  const sinProy = USERS.filter((u) => !u.admin && u.vista !== 'completa' && !(u.proyectos || []).length);
  if (sinProy.length) out.push({ id: 'usuarios-proyectos', titulo: `Asignar proyectos a ${sinProy.length === 1 ? 'la persona' : 'las personas'} que entra${sinProy.length === 1 ? '' : 'n'} limitada${sinProy.length === 1 ? '' : 's'}`, detalle: sinProy.map((u) => `@${u.id} (${u.nombre})`).join(', ') + ' ya pueden entrar, pero no ven ninguna tarea hasta que le pongas proyectos. Se hace en Equipo → su fila.', donde: 'Equipo' });
  // 3. la sync falla de forma repetida
  const errSync = getMeta('last_sync_error');
  if (errSync) out.push({ id: 'sync-error', titulo: 'La última sincronización falló', detalle: String(errSync).slice(0, 200), donde: '/' });
  // 4. el token de Asana no es el real (modo demo o token de prueba)
  if (fuente.modo !== 'real') out.push({ id: 'asana-token', titulo: 'Poner el token real de Asana', detalle: 'Ahora mismo el panel trabaja en modo ' + fuente.modo + ': los datos son de ejemplo. Pega el PAT en data/token.txt para trabajar con tu Asana de verdad.', donde: 'data/token.txt' });
  return out;
}

// ---------- planes y Stripe (cobro de verdad: Checkout + webhook) ----------
// Precios fijos por plan (centimos EUR). El admin puede tener plan gratis (lo activa por código).
const PLANES = {
  solo: { nombre: 'Solo', precio: 0, etiqueta: '0 €/mes' },
  pro: { nombre: 'Pro', precio: 900, etiqueta: '9 €/mes' },
  equipo: { nombre: 'Equipo', precio: 1900, etiqueta: '19 €/mes' },
};
// claves en data/stripe.json {secret, webhook} o env STRIPE_SECRET_KEY / STRIPE_WEBHOOK_SECRET
const STRIPE = (() => {
  try { return JSON.parse(fs.readFileSync(path.join(DATA, 'stripe.json'), 'utf8')); } catch { return {}; }
})();
const STRIPE_SECRET = process.env.STRIPE_SECRET_KEY || STRIPE.secret || '';
const STRIPE_WH = process.env.STRIPE_WEBHOOK_SECRET || STRIPE.webhook || '';
const stripeActivo = () => !!STRIPE_SECRET;
// sin whsec_ no se puede verificar la firma del webhook; con stripe.json (aunque solo tenga secret)
// se acepta el evento sin firma para poder probar el checkout de punta a punta en modo test.
const stripeWebhookVerificable = () => !!STRIPE_WH;
const stripeWebhookActivo = () => !!STRIPE_SECRET; // con secret puesto, el webhook se acepta (con o sin firma)
// POST/GET a la API de Stripe con fetch nativo (node 24; sin SDK — el deploy se queda en git puro)
async function stripeApi(metodo, ruta, params = {}) {
  const res = await fetch('https://api.stripe.com/v1' + ruta, {
    method: metodo,
    headers: { Authorization: 'Bearer ' + STRIPE_SECRET, 'Content-Type': 'application/x-www-form-urlencoded' },
    body: metodo === 'GET' ? undefined : new URLSearchParams(params).toString(),
    signal: AbortSignal.timeout(15000),
  });
  const j = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(j?.error?.message || 'Stripe ' + res.status);
  return j;
}
// firma del webhook: HMAC-SHA256 sobre el cuerpo EXACTO (bytes, no string) — se verifica en /webhook/stripe
const stripeFirmaOk = (raw, cab) => {
  if (!STRIPE_WH || !cab) return false;
  const partes = Object.fromEntries(String(cab).split(',').map((s) => s.split('=').map((x) => x.trim())));
  if (!partes.v1 || !partes.t) return false;
  if (Math.abs(Date.now() / 1000 - Number(partes.t)) > 300) return false; // anti-replay
  const esperado = createHmac('sha256', STRIPE_WH).update(`${partes.t}.${raw}`).digest('hex');
  // comparación en tiempo constante sobre los bytes (longitudes distintas no revienta)
  const a = Buffer.from(esperado), b = Buffer.from(String(partes.v1));
  return a.length === b.length && createHmac('sha256', '').update(a).digest().equals(createHmac('sha256', '').update(b).digest());
};
// el plan de cada usuario: 'solo' (gratis, defecto) | 'pro' | 'equipo'. Los usuarios viejos
// de data/usuarios.json no tienen el campo -> caen a 'solo' sin tocar el fichero.
const planDe = (u) => (u && PLANES[u.plan] ? u.plan : 'solo');
// el pago se confirma en dos sitios: el webhook (Stripe → servidor) y el return_url (navegador).
// El return_url solo cambia el plan si Stripe YA tiene la suscripción activa: nunca por palabra de un navegador.
async function confirmarPago(uid, sesionId) {
  try {
    const ses = await stripeApi('GET', '/checkout/sessions/' + sesionId);
    if (ses.payment_status === 'paid' || ses.status === 'complete') {
      const u = userPorId(uid);
      if (u && u.plan !== 'pro') { u.plan = 'pro'; u.pago = { sesion: ses.id, en: new Date().toISOString() }; guardarUsuarios(); }
    }
  } catch { /* sin red o sin clave: el webhook lo arreglará */ }
}

// ---------- helpers HTTP ----------
const send = (res, code, body, type = 'application/json; charset=utf-8', extra = {}) => {
  res.writeHead(code, { 'Content-Type': type, ...extra });
  res.end(typeof body === 'string' || Buffer.isBuffer(body) ? body : JSON.stringify(body));
};
const CUERPO_MAX = 1024 * 1024; // 1 MB: nadie manda un JSON de más; evita que un POST gigante llene el heap
class CuerpoGrande extends Error {}
async function cuerpo(req) {
  let n = 0; let grande = false;
  const raw = await new Promise((ok) => { let s = ''; req.on('data', (c) => { n += c.length; if (n > CUERPO_MAX) { grande = true; return; } s += c; }); req.on('end', () => ok(grande ? null : s)); });
  if (raw === null) throw new CuerpoGrande('el cuerpo supera 1 MB');
  try { return JSON.parse(raw || '{}'); } catch { return Object.fromEntries(new URLSearchParams(raw)); }
}
// ---------- rate limit (el panel mira a internet por matriz.solvex.works) ----------
// Sin esto, cualquiera fuerza la clave del login a pelo y spamea los formularios públicos.
const LIMITES = new Map(); // clave -> {n, hasta}
function limitado(clave, max, ventanaMs) {
  const ahora = Date.now();
  let e = LIMITES.get(clave);
  if (!e || e.hasta < ahora) { e = { n: 0, hasta: ahora + ventanaMs }; LIMITES.set(clave, e); }
  return ++e.n > max;
}
const ipDe = (req) => String(req.headers['cf-connecting-ip'] || req.socket?.remoteAddress || 'local').split(',')[0].trim();
setInterval(() => { const ahora = Date.now(); for (const [k, e] of LIMITES) if (e.hasta < ahora) LIMITES.delete(k); }, 10 * 60e3).unref();
const escHtml = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
// el formulario público se sirve solo, sin CSS de la app: lo mínimo y con su estilo
const paginaForm = (interior) => `<!doctype html><html lang="es"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>⚓ Enfoque — formulario</title>
<style>body{font-family:system-ui,-apple-system,sans-serif;background:#0f1115;color:#e8eaed;display:grid;place-items:center;min-height:100vh;margin:0}
.caja{background:#171a21;border:1px solid #262a35;border-radius:14px;padding:26px 28px;width:min(92vw,520px)}
h1{font-size:17px;margin:0 0 4px}.sub{color:#8b93a5;font-size:13px;margin:0 0 18px}
label{display:block;font-size:12px;color:#8b93a5;margin:14px 0 5px}input,textarea{width:100%;box-sizing:border-box;background:#0f1115;border:1px solid #2c3140;border-radius:9px;color:#e8eaed;padding:10px 12px;font:inherit}
textarea{min-height:84px;resize:vertical}button{margin-top:20px;width:100%;background:#f0685c;color:#fff;border:0;border-radius:9px;padding:12px;font:inherit;font-weight:600;cursor:pointer}
.hp{position:absolute;left:-9999px}a{color:#f0a35c}</style></head>
<body><div class="caja"><div style="font-size:22px">⚓</div>${interior}</div></body></html>`;
const paginaFormCampos = (f) => `<h1>${escHtml(f.titulo)}</h1><p class="sub">Va a «${escHtml(f.proyecto)}"${f.seccion ? ` / ${escHtml(f.seccion)}` : ''}. ${escHtml(f.nota || '')}</p>
<form method="post" action="/f/${f.slug}">
<label>Título de la tarea *</label><input name="titulo" required maxlength="160" placeholder="Qué hace falta" autofocus>
<label>¿Quién lo manda?</label><input name="quien" maxlength="60" placeholder="Tu nombre">
<label>Para antes de (opcional)</label><input name="due" type="date">
<label>Detalle (opcional)</label><textarea name="detalle" maxlength="2000" placeholder="Contexto, enlaces, números…"></textarea>
<div class="hp"><label>no rellenar</label><input name="hp" tabindex="-1" autocomplete="off"></div>
<button>Enviar a Cristian</button></form>`;

// ---------- registro de usuarios random ----------
// Se auto-registran desde /registro y pueden entrar en cuanto Cristian les ponga
// sus proyectos en data/usuarios.json (vista 'limitada' entra sola con su asignación).
const idUsuarioValido = (s) => /^[a-z0-9][a-z0-9._-]{1,23}$/.test(s);
const guardarUsuarios = () => fs.writeFileSync(path.join(DATA, 'usuarios.json'), JSON.stringify(USERS, null, 2) + '\n', { mode: 0o600 });
const paginaRegistro = (err, datos = {}) => `<!doctype html><html lang="es"><head><meta charset=utf-8><meta name=viewport content="width=device-width,initial-scale=1">
<title>Enfoque — crea tu cuenta</title>
<style>
body{margin:0;font:15px/1.5 Inter,system-ui,-apple-system,"Segoe UI",sans-serif;background:#f6f7f9;color:#1e1f21;display:grid;place-items:center;min-height:100vh}
.card{width:min(92vw,380px);background:#fff;border:1px solid #e6e9ed;border-radius:14px;padding:28px 26px;box-shadow:0 1px 2px rgba(15,23,42,.05),0 8px 28px rgba(15,23,42,.08)}
.logo{display:flex;align-items:center;gap:10px;margin:0 0 2px;font-size:22px;font-weight:700;letter-spacing:-.01em}
.sub{margin:0 0 18px;color:#666a72;font-size:13.5px}
.pista{background:#eef3fe;color:#2f4f9e;border-radius:8px;padding:9px 12px;font-size:12.5px;line-height:1.45;margin-bottom:4px}
label{display:block;font-size:12px;font-weight:600;color:#666a72;margin:12px 0 4px}
input{width:100%;height:42px;padding:0 12px;border:1px solid #d8dce1;border-radius:9px;background:#fff;font:inherit;box-sizing:border-box}
input:focus{outline:none;border-color:#3f6ae0;box-shadow:0 0 0 3px rgba(63,106,224,.15)}
button{margin-top:18px;width:100%;height:42px;border:0;border-radius:9px;background:#f0685c;color:#fff;font-weight:650;font-size:14.5px;cursor:pointer}
button:hover{background:#d9564b}
.err{background:#fdecec;color:#c92f2f;border-radius:8px;padding:8px 12px;font-size:13px;margin-bottom:2px}
.ok{background:#e9f7ee;color:#1d7a43;border-radius:8px;padding:8px 12px;font-size:13px;margin-bottom:2px}
.pie{margin-top:18px;text-align:center;font-size:12.5px;color:#666a72}
a{color:#3f6ae0;text-decoration:none}a:hover{text-decoration:underline}
@media (prefers-color-scheme:dark){body{background:#16171a;color:#eceef1}.card{background:#1f2125;border-color:#32353b}input{background:#16171a;border-color:#3a3e45;color:#eceef1}.err{background:#3a1f1f;color:#ff7b72}.ok{background:#12351f;color:#5ad188}}
</style></head><body>
<form method=post action=/registro class=card>
<div class=logo>⚓ Enfoque</div>
<p class=sub>Crea tu cuenta y entra al momento. Con lo que haya a tu nombre en Asana verás tu trabajo; lo demás lo activa Cristian cuando toque.</p>
${err ? `<p class=err>${escHtml(err)}</p>` : ''}
${datos.ok ? `<p class=ok>Cuenta creada. Ya puedes entrar con tu clave.</p>` : ''}
<label for=rg-n>Nombre (como te llaman)</label>
<input id=rg-n name=nombre value="${escHtml(datos.nombre || '')}" placeholder="Ana García" maxlength=60 autofocus required>
<label for=rg-u>Usuario (solo minúsculas, números, . _ -)</label>
<input id=rg-u name=usuario value="${escHtml(datos.usuario || '')}" placeholder="ana" autocapitalize=none autocomplete=username required>
<label for=rg-c>Clave (mínimo 8 caracteres)</label>
<input id=rg-c name=clave type=password minlength=8 placeholder="••••••••" autocomplete=new-password required>
<button>Crear cuenta</button>
<div class=pie>¿Ya tienes cuenta? <a href=/login>Entrar</a> · <a href=/precios>Ver precios</a></div>
</form></body></html>`;

// ---------- vista tablero ----------
const hoy = () => new Date().toLocaleDateString('en-CA', { timeZone: 'Europe/Madrid' }); // UTC+4: no cambiar de día a las 04:00
// responsables: campo propio de Enfoque (Asana no tiene multi-asignación en plan gratis); JSON en el espejo
const parseResp = (v) => { try { const a = JSON.parse(v || '[]'); return Array.isArray(a) ? a : []; } catch { return []; } };
function board(usuario) {
  const u = usuario || ADMIN;
  const abiertas = db.prepare('SELECT * FROM tareas WHERE completed=0 ORDER BY CASE WHEN due IS NULL THEN 1 ELSE 0 END, due').all().filter((t) => visible(u, t));
  // dependencias: campo propio de Enfoque (la API de Asana no las trae en plan gratis)
  const paresDep = db.prepare('SELECT task_gid, dep_gid FROM dependencias').all();
  const gidsAbiertos = new Set(abiertas.map((t) => t.gid));
  const bloqueadas = new Set(paresDep.filter((d) => gidsAbiertos.has(d.task_gid) && gidsAbiertos.has(d.dep_gid)).map((d) => d.task_gid));
  const conBandera = abiertas.map((t) => ({ ...t, vencida: !!t.due && t.due < hoy(), mia: esAsignado(u, t), bloqueada: bloqueadas.has(t.gid) }));
  const porSeccion = (proy, secc) => abiertas.filter((t) => esProyecto(t, proy) && (t.seccion === secc || (t.seccion || '').toLowerCase().includes((secc || '').toLowerCase())));
  const cuadranteDe = cuadranteDeSec;
  const matriz = (CFG.cuadrantes || []).map((s) => ({ seccion: s, tareas: [] }));
  for (const t of conBandera) if (esProyecto(t, CFG.proyectoMatriz)) matriz[cuadranteDe(t.seccion)].tareas.push(t);
  const top3 = matriz[0]?.tareas.slice(0, 3).map((t) => t.gid) ?? [];
  const bloqueados = porSeccion(CFG.proyectoAgentes, CFG.seccionBloqueados).map((t) => ({ ...t, vencida: !!t.due && t.due < hoy() }));
  const nombres = [...new Set(abiertas.map((t) => t.proyecto))];
  const orden = (CFG.cartera || []);
  nombres.sort((a, b) => {
    const ia = orden.indexOf(a), ib = orden.indexOf(b);
    return (ia < 0 ? 99 : ia) - (ib < 0 ? 99 : ib) || a.localeCompare(b);
  });
  const proyectos = nombres.filter((p) => !esProyecto({ proyecto: p }, CFG.proyectoMatriz) && !esProyecto({ proyecto: p }, CFG.proyectoAgentes)).map((p) => {
    const ts = abiertas.filter((t) => t.proyecto === p);
    const vencidas = ts.filter((t) => t.due && t.due < hoy()).length;
    return { nombre: p, abiertas: ts.length, vencidas, color: vencidas >= (CFG.vencidasParaRojo || 3) ? 'rojo' : vencidas >= 1 ? 'amarillo' : 'verde' };
  });
  const objs = db.prepare('SELECT * FROM objetivos ORDER BY principal DESC, id').all();
  const sugResp = [...new Set([...(CFG.responsables || []), ...abiertas.flatMap((t) => parseResp(t.responsables))])];
  // hechas: últimas 100; completed_at existe desde ahora -> COALESCE con actualizado para las antiguas
  const hechas = db.prepare('SELECT gid,nombre,proyecto,proyecto_gid,due,completed_at,actualizado FROM tareas WHERE completed=1 ORDER BY COALESCE(completed_at, actualizado) DESC LIMIT 300').all().filter((t) => visible(u, t)).slice(0, 100);
  return {
    // nunca la clave en el JSON: el navegador ya tiene la cookie
    modo: fuente.modo, usuario: { id: u.id, nombre: u.nombre, admin: !!u.admin, vista: u.vista, plan: planDe(u) }, quien: u.nombre, synced_at: getMeta('synced_at'),
    matriz, top3, bloqueados, proyectos, tareas: conBandera, hechas, responsables: sugResp, estados: ESTADOS,
    dependencias: paresDep.map((d) => [d.task_gid, d.dep_gid]),
    nombres_proyecto: db.prepare('SELECT DISTINCT proyecto FROM tareas ORDER BY proyecto').all().map((x) => x.proyecto),
    formularios: u.admin ? db.prepare(`SELECT f.*, (SELECT COUNT(*) FROM intake i WHERE i.slug=f.slug) envios FROM formularios f ORDER BY f.creado DESC`).all() : [],
    objetivos: { principal: objs.find((o) => o.principal) || null, hijos: objs.filter((o) => !o.principal) },
  };
}

// login y precios: páginas públicas propias (un usuario nuevo entra por aquí)
const paginaLogin = (err, usuario = '') => `<!doctype html><html lang="es"><head><meta charset=utf-8><meta name=viewport content="width=device-width,initial-scale=1">
<title>Enfoque — acceso</title>
<style>
body{margin:0;font:15px/1.5 Inter,system-ui,-apple-system,"Segoe UI",sans-serif;background:#f6f7f9;color:#1e1f21;display:grid;place-items:center;min-height:100vh}
.card{width:min(92vw,360px);background:#fff;border:1px solid #e6e9ed;border-radius:14px;padding:28px 26px;box-shadow:0 1px 2px rgba(15,23,42,.05),0 8px 28px rgba(15,23,42,.08)}
.logo{display:flex;align-items:center;gap:10px;margin:0 0 2px;font-size:22px;font-weight:700;letter-spacing:-.01em}
.sub{margin:0 0 18px;color:#666a72;font-size:13.5px}
.pista{background:#eef3fe;color:#2f4f9e;border-radius:8px;padding:9px 12px;font-size:12.5px;line-height:1.45;margin-bottom:4px}
label{display:block;font-size:12px;font-weight:600;color:#666a72;margin:12px 0 4px}
input{width:100%;height:42px;padding:0 12px;border:1px solid #d8dce1;border-radius:9px;background:#fff;font:inherit;box-sizing:border-box}
input:focus{outline:none;border-color:#3f6ae0;box-shadow:0 0 0 3px rgba(63,106,224,.15)}
button{margin-top:18px;width:100%;height:42px;border:0;border-radius:9px;background:#f0685c;color:#fff;font-weight:650;font-size:14.5px;cursor:pointer}
button:hover{background:#d9564b}
.err{background:#fdecec;color:#c92f2f;border-radius:8px;padding:8px 12px;font-size:13px;margin-bottom:2px}
.pie{margin-top:18px;text-align:center;font-size:12.5px;color:#666a72}
a{color:#3f6ae0;text-decoration:none}a:hover{text-decoration:underline}
@media (prefers-color-scheme:dark){body{background:#16171a;color:#eceef1}.card{background:#1f2125;border-color:#32353b}input{background:#16171a;border-color:#3a3e45;color:#eceef1}.err{background:#3a1f1f;color:#ff7b72}}
</style></head><body>
<form method=post action=/login class=card>
<div class=logo>⚓ Enfoque</div>
<p class=sub>Tu panel de prioridades: Asana en filas y columnas, sincronizado en segundos.</p>
${err ? `<p class=err>${err === true ? 'Usuario o clave incorrectos. Pruébalo de nuevo.' : escHtml(err)}</p>` : ''}
${usuario ? `<p class=pista>Estás entrando como <b>${escHtml(usuario)}</b> — si la clave no te vale, revisa mayúsculas y espacios, o pídesela de nuevo a Cristian.</p>` : '<p class=pista>¿Es tu primera vez? Entra con el usuario y la clave que te dio Cristian. Si no los tienes, pídelos antes de seguir.</p>'}
<label for=lg-u>Usuario</label>
<input id=lg-u name=usuario value="${escHtml(usuario)}" placeholder="carda" autofocus autocapitalize=none autocomplete=username required>
<label for=lg-c>Clave</label>
<input id=lg-c name=clave type=password placeholder="••••••" autocomplete=current-password required>
<button>Entrar</button>
<div class=pie>¿Nuevo? <a href=/registro>Crea tu cuenta</a> · <a href=/precios>Ver precios</a> · ¿Sin acceso? <a href=mailto:cristian@solvex.works>Pídeselo a Cristian</a></div>
</form></body></html>`;

const paginaPrecios = () => { const y = new Date().getFullYear(); return `<!doctype html><html lang="es"><head><meta charset=utf-8><meta name=viewport content="width=device-width,initial-scale=1">
<title>Enfoque — precios</title>
<style>
body{margin:0;font:15px/1.55 Inter,system-ui,-apple-system,"Segoe UI",sans-serif;background:#f6f7f9;color:#1e1f21}
.wrap{max-width:1000px;margin:0 auto;padding:40px 20px 60px}
.logo{display:flex;align-items:center;gap:8px;font-size:19px;font-weight:700;text-decoration:none;color:inherit}
h1{font-size:30px;letter-spacing:-.02em;margin:26px 0 6px}
.lead{color:#666a72;margin:0 0 30px;max-width:560px}
.planes{display:grid;grid-template-columns:repeat(auto-fit,minmax(250px,1fr));gap:14px}
.plan{background:#fff;border:1px solid #e6e9ed;border-radius:14px;padding:22px;display:flex;flex-direction:column;box-shadow:0 1px 2px rgba(15,23,42,.05)}
.plan.destacado{border-color:#f0685c;box-shadow:0 8px 28px rgba(240,104,92,.14)}
.plan h3{margin:0 0 4px;font-size:15px}
.precio{font-size:28px;font-weight:750;letter-spacing:-.02em;margin:6px 0 2px}
.precio small{font-size:12.5px;font-weight:500;color:#666a72}
.plan ul{list-style:none;padding:0;margin:12px 0 18px;color:#43464c;font-size:13.5px;flex:1}
.plan li{padding:4px 0}
.cta{display:inline-block;text-align:center;height:40px;line-height:40px;border-radius:9px;background:#f0685c;color:#fff;font-weight:650;text-decoration:none}
.cta.sec{background:#fff;border:1px solid #d8dce1;color:#1e1f21}
.etq{align-self:flex-start;font-size:11px;font-weight:700;text-transform:uppercase;letter-spacing:.05em;color:#f0685c}
.nota{margin-top:26px;color:#666a72;font-size:12.5px}
a.volver{color:#3f6ae0;text-decoration:none}
@media (prefers-color-scheme:dark){body{background:#16171a;color:#eceef1}.plan{background:#1f2125;border-color:#32353b}.cta.sec{background:#272a2f;border-color:#3a3e45;color:#eceef1}.lead,.nota,.precio small{color:#9a9fa8}.plan ul{color:#c6c9ce}}
</style></head><body><div class=wrap>
<a class=logo href="/">⚓ Enfoque</a>
<h1>Precios</h1>
<p class=lead>Enfoque: el panel que convierte tu caos de Asana en prioridades claras. Sin instalación: te creas tu cuenta y entras.</p>
<div class=planes>
<div class=plan><h3>Solo</h3><div class=precio>0&nbsp;€</div><span style="color:#666a72;font-size:12.5px">para probar</span>
<ul><li>✔ 1 usuario</li><li>✔ Lista, tablero y calendario</li><li>✔ Sincronización con Asana</li></ul>
<a class="cta sec" href=/login>Entrar</a> <a class="cta sec" style="margin-top:8px" href=/registro>Crear cuenta</a></div>
<div class="plan destacado"><span class=etq>recomendado</span><h3>Pro</h3><div class=precio>9&nbsp;<small>€/mes</small></div><span style="color:#666a72;font-size:12.5px">por usuario</span>
<ul><li>✔ Todo lo de Solo</li><li>✔ Avisos de vencidos y fecha rápida</li><li>✔ Formularios para recibir trabajo</li><li>✔ Atajos y tablero Kanban</li></ul>
${stripeActivo() ? '<a class=cta href="/stripe/checkout?plan=pro">Empezar con Pro</a>' : '<a class=cta href=/registro>Empezar</a>'}</div>
<div class=plan><h3>Equipo</h3><div class=precio>19&nbsp;<small>€/mes</small></div><span style="color:#666a72;font-size:12.5px">hasta 5 usuarios</span>
<ul><li>✔ Todo lo de Pro</li><li>✔ Vistas compartidas y responsables</li><li>✔ Soporte prioritario</li></ul>
${stripeActivo() ? '<a class="cta sec" href="/stripe/checkout?plan=equipo">Empezar con Equipo</a>' : '<a class="cta sec" href=/login>Hablar</a>'}</div>
</div>
<p class=nota>Precios de lanzamiento provisionales (${y}). Sin permanencia: baja cuando quieras. · <a class=volver href="/">Volver a Enfoque</a></p>
</div></body></html>`; };

// ---------- servidor ----------
const server = await import('node:http').then(({ createServer }) => createServer(async (req, res) => {
  const u = new URL(req.url, 'http://x');
  const p = u.pathname;
  let m; // resultado de p.match(...): los endpoints nuevos lo usan antes del `let m` de las rutas /api/tarea
  try {
    // login / salida
    if (p === '/login' && req.method === 'GET') {
      return send(res, 200, paginaLogin(u.searchParams.get('error') === '1'), 'text/html; charset=utf-8');
    }
    if (p === '/login' && req.method === 'POST') {
      const c = await cuerpo(req);
      const u = userPorId(c.usuario) || (NOAUTH && !c.usuario ? ADMIN : null);
      const claveLimites = 'login:' + ipDe(req);
      if (u && (NOAUTH || c.clave === u.clave)) {
        LIMITES.delete(claveLimites); // acierto: el contador de fallos empieza de cero
        const exp = Date.now() + 30 * 864e5;
        return send(res, 302, '', 'text/plain', { 'Set-Cookie': `matriz=${firm(u.id, exp)}; Path=/; Max-Age=2592000; HttpOnly; Secure; SameSite=Lax`, Location: '/' });
      }
      // 12 fallos por IP cada 10 min: frena la fuerza bruta sin molestar a nadie que acierta al primer intento
      if (limitado(claveLimites, 12, 10 * 60e3)) return send(res, 429, paginaLogin('Demasiados intentos seguidos. Espera 10 minutos y prueba otra vez.'), 'text/html; charset=utf-8');
      return send(res, 401, paginaLogin(true, c.usuario), 'text/html; charset=utf-8');
    }
    if (p === '/salir') return send(res, 302, '', 'text/plain', { 'Set-Cookie': 'matriz=; Path=/; Max-Age=0; HttpOnly; Secure; SameSite=Lax', Location: '/login' });

    // precios: página pública, visible sin sesión
    if (p === '/precios' && req.method === 'GET') return send(res, 200, paginaPrecios(), 'text/html; charset=utf-8');

    // ---------- Stripe: checkout y webhook ----------
    // POST /stripe/checkout?plan=pro|equipo — crea una sesión de Checkout y redirige a Stripe.
    // Requiere cookie (el comprador ya está registrado); el plan llega en client_reference_id.
    if (p === '/stripe/checkout' && req.method === 'GET') {
      if (!stripeActivo()) return send(res, 503, { error: 'Stripe aún no está configurado (falta data/stripe.json)' });
      const ua = usuarioActual(req);
      if (!ua) return send(res, 302, '', 'text/plain', { Location: '/login' });
      const plan = u.searchParams.get('plan') === 'equipo' ? 'equipo' : 'pro';
      const base = (CFG.publicUrl || 'https://matriz.solvex.works').replace(/\/$/, '');
      let sesion;
      try {
        sesion = await stripeApi('POST', '/checkout/sessions', {
          mode: 'subscription',
          'line_items[0][price_data][currency]': 'eur',
          'line_items[0][price_data][unit_amount]': String(PLANES[plan].precio),
          'line_items[0][price_data][product_data][name]': 'Enfoque ' + PLANES[plan].nombre,
          'line_items[0][price_data][recurring][interval]': 'month',
          'line_items[0][quantity]': '1',
          'client_reference_id': ua.id,
          success_url: base + '/stripe/ok?session_id={CHECKOUT_SESSION_ID}',
          cancel_url: base + '/precios',
          customer_email: ua.id === ADMIN.id ? 'cristian@solvex.works' : undefined, // sin email real en usuarios.json
          metadata: { uid: ua.id, plan },
        });
      } catch (e) { return send(res, 502, { error: 'Stripe: ' + String(e?.message || e).slice(0, 160) }); }
      return send(res, 302, '', 'text/plain', { Location: sesion.url });
    }
    // /stripe/ok — vuelve de Stripe tras pagar: confirma el estado contra la API (nunca por palabra del navegador)
    if (p === '/stripe/ok' && req.method === 'GET') {
      const sid = String(u.searchParams.get('session_id') || '').trim();
      const uid = sesiona(cookieDe(req));
      if (sid && uid && stripeActivo()) await confirmarPago(uid, sid);
      const ua2 = uid ? userPorId(uid) : null;
      const plan = planDe(ua2);
      return send(res, 200, paginaForm(plan !== 'solo'
        ? `<p style="font-size:19px">✅ Pago recibido: <b>${escHtml(PLANES[plan].nombre)}</b> activo.</p><p>Ya puedes usar todo lo del plan. <a href="/">Ir a mi Enfoque</a></p>`
        : `<p>El pago todavía no consta (Stripe puede tardar unos segundos). <a href="/">Ir a mi Enfoque</a> y recarga; si el plan no aparece, avisa a Cristian.</p>`), 'text/html; charset=utf-8');
    }
    // /webhook/stripe — Stripe avisa aquí SIN cookie; se verifica la firma HMAC sobre el cuerpo EXACTO.
    if (p === '/webhook/stripe' && req.method === 'POST') {
      const chunks = []; let n = 0;
      const raw = await new Promise((ok) => { req.on('data', (c) => { chunks.push(c); n += c.length; }); req.on('end', () => ok(Buffer.concat(chunks))); });
      // con whsec_ se verifica la firma; sin ella pero con stripe.json (secret) se acepta el evento
      // sin firma — solo para probar el checkout de punta a punta en modo test.
      const firmaOk = stripeFirmaOk(raw.toString('utf8'), req.headers['stripe-signature']);
      if (!firmaOk && !(stripeWebhookActivo() && !stripeWebhookVerificable())) return send(res, 401, { ok: false, error: 'firma no válida' });
      let ev;
      try { ev = JSON.parse(raw.toString('utf8')); } catch { return send(res, 400, { ok: false, error: 'cuerpo no es JSON' }); }
      // solo nos interesan los eventos de cobro; el resto se contesta 200 sin hacer nada
      if (ev.type === 'checkout.session.completed') {
        const ses = ev.data?.object || {};
        const uid = ses.client_reference_id || ses.metadata?.uid || ses.customer_email;
        const u = uid ? userPorId(uid) : null;
        if (u && planDe(u) === 'solo') { u.plan = 'pro'; u.pago = { sesion: ses.id, en: new Date().toISOString() }; guardarUsuarios(); }
        else if (u) { u.pago = { sesion: ses.id, en: new Date().toISOString() }; guardarUsuarios(); }
        setMeta('stripe_ultimo_pago', new Date().toISOString());
      }
      if (ev.type === 'invoice.payment_failed') console.log('[matriz] stripe: pago fallido', ev.data?.object?.id || '');
      if (ev.type === 'customer.subscription.deleted') {
        // cancela la suscripción: si el usuario no tenía otra suscripción, baja a 'solo'
        const sub = ev.data?.object || {};
        const uid = sub.client_reference_id || sub.metadata?.uid || null;
        const u = uid ? userPorId(uid) : null;
        if (u && u.plan !== 'solo') { u.plan = 'solo'; u.pago = null; guardarUsuarios(); }
      }
      return send(res, 200, { ok: true });
    }
    // GET /api/stripe/estado — qué plan tiene el usuario logueado (el menú del navegador lo pinta con esto)
    if (p === '/api/stripe/estado' && req.method === 'GET') {
      const ua3 = usuarioActual(req);
      if (!ua3) return send(res, 401, { error: 'no autenticado' });
      return send(res, 200, { plan: planDe(ua3), pago: ua3.pago || null });
    }

    // registro de usuarios random: página pública, crea usuario limitada al momento
    if (p === '/registro' && req.method === 'GET') return send(res, 200, paginaRegistro(null, {}), 'text/html; charset=utf-8');
    if (p === '/registro' && req.method === 'POST') {
      if (limitado('registro:' + ipDe(req), 5, 10 * 60e3)) return send(res, 429, paginaRegistro('Demasiados registros desde esta dirección. Espera 10 minutos.'), 'text/html; charset=utf-8');
      const c = await cuerpo(req);
      const nombre = String(c.nombre || '').trim().slice(0, 60);
      const usuario = String(c.usuario || '').trim().toLowerCase();
      const clave = String(c.clave || '');
      const err = (!nombre ? 'Falta el nombre.'
        : !idUsuarioValido(usuario) ? 'El usuario debe tener 2-24 caracteres: minúsculas, números, . _ -'
        : userPorId(usuario) ? 'Ya existe ese usuario. Prueba con otro o entra con esa.'
        : clave.length < 8 ? 'La clave debe tener al menos 8 caracteres.'
        : null);
      if (err) return send(res, 400, paginaRegistro(err, { nombre, usuario }), 'text/html; charset=utf-8');
      USERS.push({ id: usuario, nombre, clave, vista: 'limitada', asana: [nombre], proyectos: [] });
      guardarUsuarios();
      const exp = Date.now() + 30 * 864e5;
      return send(res, 302, '', 'text/plain', { 'Set-Cookie': `matriz=${firm(usuario, exp)}; Path=/; Max-Age=2592000; HttpOnly; Secure; SameSite=Lax`, Location: '/' });
    }

    // ---------- pendientes del producto (lo que falta por configurar) ----------
    // Solo el admin: son huecos del propio Enfoque (claves de Stripe, usuarios sin proyectos,
    // sync rota), no tareas de Asana. Se muestran en Ajustes → «Pendientes de lanzamiento».
    if (p === '/api/pendientes' && req.method === 'GET') {
      if (!usuarioActual(req)?.admin) return send(res, 403, { error: 'solo el admin ve los pendientes' });
      return send(res, 200, { pendientes: pendientesProducto() });
    }

    // ---------- pruebas de UI: simular «la tarea aún no está en el espejo» ----------
    // Solo en modo de pruebas (MATRIZ_TEST=1): borran y devuelven la fila del espejo para
    // poder comprobar el panel de error de abrirFicha sin depender del timing de la sync.
    if (process.env.MATRIZ_TEST && p.match(/^\/api\/test\/borrar-espejo\/([^/]+)$/)) {
      const m2 = p.match(/^\/api\/test\/borrar-espejo\/([^/]+)$/);
      db.prepare('DELETE FROM tareas WHERE gid=?').run(m2[1]);
      return send(res, 200, { ok: true });
    }
    if (process.env.MATRIZ_TEST && p.match(/^\/api\/test\/devolver-espejo\/([^/]+)$/)) {
      const m2 = p.match(/^\/api\/test\/devolver-espejo\/([^/]+)$/);
      await syncSegura().catch(() => {});
      return send(res, 200, { ok: true });
    }
    // prueba: borra los avisos ya vistos (notifs_vistas) para que el badge vuelva a contarlos.
    // Así un test puede comprobar «el badge baja al abrir la ficha y aguanta una recarga»
    // sin depender de que el mock recuerde el read=true en memoria.
    if (process.env.MATRIZ_TEST && p === '/api/test/reset-notifs') {
      db.prepare('DELETE FROM notifs_vistas').run();
      return send(res, 200, { ok: true });
    }

    // ---------- administración de usuarios (solo el admin): deja de editarse data/usuarios.json a mano ----------
    if (p === '/api/usuarios' && req.method === 'GET') {
      if (!usuarioActual(req)?.admin) return send(res, 403, { error: 'solo el admin gestiona usuarios' });
      // sin claves: el navegador solo necesita saber a quién ve, qué proyectos y qué plan
      return send(res, 200, { usuarios: USERS.map((u) => ({ id: u.id, nombre: u.nombre, admin: !!u.admin, vista: u.vista, proyectos: u.proyectos || [], asana: u.asana || [], plan: planDe(u) })) });
    }
    if (p === '/api/usuarios' && req.method === 'POST') {
      const ua = usuarioActual(req);
      if (!ua?.admin) return send(res, 403, { error: 'solo el admin crea usuarios' });
      if (limitado('crear-us: ' + ua.id, 10, 10 * 60e3)) return send(res, 429, { error: 'demasiados usuarios creados en 10 min' });
      const { nombre, id, clave, proyectos, vista } = await cuerpo(req);
      const n = String(nombre || '').trim().slice(0, 60);
      const uid = String(id || '').trim().toLowerCase();
      const cl = String(clave || '');
      if (!n) return send(res, 400, { error: 'falta el nombre' });
      if (!idUsuarioValido(uid)) return send(res, 400, { error: 'el usuario debe tener 2-24 caracteres: minúsculas, números, . _ -' });
      if (userPorId(uid)) return send(res, 409, { error: `ya existe «${uid}»` });
      if (cl.length < 8) return send(res, 400, { error: 'la clave debe tener al menos 8 caracteres' });
      const proys = (Array.isArray(proyectos) ? proyectos : []).map((x) => String(x).trim()).filter(Boolean).slice(0, 20);
      USERS.push({ id: uid, nombre: n, clave: cl, vista: vista === 'completa' ? 'completa' : 'limitada', asana: [n], proyectos: proys });
      guardarUsuarios();
      return send(res, 200, { ok: true, id: uid });
    }
    if ((m = p.match(/^\/api\/usuario\/([^/]+)$/)) && req.method === 'PATCH') {
      const ua = usuarioActual(req);
      if (!ua?.admin) return send(res, 403, { error: 'solo el admin edita usuarios' });
      const objetivo = userPorId(m[1]);
      if (!objetivo) return send(res, 404, { error: `no existe «${m[1]}»` });
      const c = await cuerpo(req);
      if (c.proyectos !== undefined) {
        if (!Array.isArray(c.proyectos)) return send(res, 400, { error: 'proyectos debe ser un array' });
        objetivo.proyectos = [...new Set(c.proyectos.map((x) => String(x).trim()).filter(Boolean))].slice(0, 20);
      }
      if (c.vista !== undefined) {
        if (!['limitada', 'completa'].includes(c.vista)) return send(res, 400, { error: 'vista ha de ser limitada|completa' });
        objetivo.vista = c.vista;
      }
      if (c.admin !== undefined) {
        if (objetivo.id !== ADMIN.id || USERS.filter((x) => x.admin).length > 1) return send(res, 400, { error: 'el rol admin no se cambia desde aquí' });
        objetivo.admin = !!c.admin;
      }
      if (c.plan !== undefined) {
        if (!['solo', 'pro', 'equipo'].includes(c.plan)) return send(res, 400, { error: 'plan ha de ser solo|pro|equipo' });
        objetivo.plan = c.plan; // el admin concede el plan por código (cobro directo o cortesia)
      }
      guardarUsuarios();
      return send(res, 200, { ok: true, id: objetivo.id });
    }
    if ((m = p.match(/^\/api\/usuario\/([^/]+)\/clave$/)) && req.method === 'POST') {
      const ua = usuarioActual(req);
      if (!ua?.admin) return send(res, 403, { error: 'solo el admin cambia claves' });
      const objetivo = userPorId(m[1]);
      if (!objetivo) return send(res, 404, { error: `no existe «${m[1]}»` });
      const { clave } = await cuerpo(req);
      const cl = String(clave || '');
      if (cl.length < 8) return send(res, 400, { error: 'la clave debe tener al menos 8 caracteres' });
      objetivo.clave = cl;
      guardarUsuarios();
      return send(res, 200, { ok: true, id: objetivo.id });
    }
    if ((m = p.match(/^\/api\/usuario\/([^/]+)$/)) && req.method === 'DELETE') {
      const ua = usuarioActual(req);
      if (!ua?.admin) return send(res, 403, { error: 'solo el admin borra usuarios' });
      const idx = USERS.findIndex((x) => x.id === m[1]);
      if (idx < 0) return send(res, 404, { error: `no existe «${m[1]}»` });
      if (USERS[idx].id === ADMIN.id) return send(res, 400, { error: 'el admin no se borra' });
      USERS.splice(idx, 1);
      guardarUsuarios();
      return send(res, 200, { ok: true, id: m[1] });
    }

    // assets de la PWA SIN auth: el navegador los pide sin cookie y un 302 a /login rompía instalación y avisos
    if (req.method === 'GET' && /^\/(manifest\.webmanifest|sw\.js|icon-\d+\.png)$/.test(p)) {
      const tipo = p === '/sw.js' ? 'text/javascript; charset=utf-8'
        : p.endsWith('.png') ? 'image/png' : 'application/manifest+json; charset=utf-8';
      try { return send(res, 200, fs.readFileSync(path.join(HERE, p)), tipo, { 'Cache-Control': 'no-cache' }); } catch { return send(res, 404, { error: 'no existe ' + p }); }
    }

    // formularios de intake: públicos por slug (que otros te metan trabajo sin darles acceso)
    const mf = p.match(/^\/f\/([a-z0-9-]+)$/);
    if (mf) {
      const f = db.prepare('SELECT * FROM formularios WHERE slug=?').get(mf[1]);
      if (!f) return send(res, 404, paginaForm('<p>No existe ese formulario (o lo borramos).</p><p><a href="/">Ir al Enfoque</a></p>'));
      if (req.method === 'GET') return send(res, 200, paginaForm(paginaFormCampos(f)), 'text/html; charset=utf-8');
      // el enlace es público: 10 envíos por IP y formulario cada 10 min (el honeypot solo para bots tontos)
      if (limitado('form:' + ipDe(req) + ':' + mf[1], 10, 10 * 60e3)) return send(res, 429, paginaForm('<p>Has enviado varias tareas seguidos desde esta dirección. Espera 10 minutos y prueba otra vez.</p><p><a href="javascript:history.back()">Volver</a></p>'), 'text/html; charset=utf-8');
      const c = await cuerpo(req);
      const titulo = String(c.titulo || '').trim().slice(0, 160);
      if (!titulo) return send(res, 400, paginaForm('<p>Hace falta un título para la tarea.</p><p><a href="javascript:history.back()">Volver</a></p>'));
      if (String(c.hp || '').length) return send(res, 200, paginaForm('<p>Recibido (gracias, bot).</p>')); // honeypot rellenado
      const proy = (await fuente.projects()).find((x) => String(x.name).toLowerCase() === String(f.proyecto).toLowerCase());
      if (!proy) return send(res, 502, paginaForm('<p>El proyecto de este formulario ya no existe en Asana. Avisa a Cristian.</p>'));
      const quien = String(c.quien || '').trim().slice(0, 60);
      const fch = /^\d{4}-\d{2}-\d{2}$/.test(String(c.due || '').trim()) ? String(c.due).trim() : null;
      const notas = String(c.detalle || '').trim().slice(0, 2000);
      let nueva;
      try {
        nueva = await crearTareaSegura({ nombre: titulo + (quien ? ` — de ${quien}` : ''), proyecto_gid: proy.gid, due: fch, seccion: f.seccion || null });
        if (notas) await fuente.addStory(nueva.gid, `📨 Formulario «${f.titulo}"${quien ? ` por ${quien}` : ''}:\n${notas}`);
      } catch (e) { return send(res, 502, paginaForm(`<p>Asana dijo no: ${String(e?.message || e).slice(0, 140)}</p><p><a href="javascript:history.back()">Reintentar</a></p>`)); }
      db.prepare('INSERT INTO intake (slug,titulo,quien,created) VALUES (?,?,?,?)').run(f.slug, titulo, quien || null, new Date().toISOString());
      syncSegura().catch(() => {});
      return send(res, 200, paginaForm(`<p style="font-size:19px">✅ Recibido: <b>${escHtml(titulo)}</b></p><p>En «${escHtml(f.proyecto)}"${f.seccion ? ` / ${escHtml(f.seccion)}` : ''}. <a href="/f/${f.slug}">Meter otra</a> · <a href="/">Enfoque</a></p>`));
    }

    // webhook de Asana entra SIN cookie (Asana no la manda); se protege con la cabecera X-Hook-Secret
    if (p === WEBHOOK_RUTA && req.method === 'POST') {
      const secreto = req.headers['x-hook-secret'];
      const b = await cuerpo(req).catch(() => ({}));
      // Comprobado contra la API real (7-dic): el handshake de alta es un POST con cuerpo {} y una
      // cabecera X-Hook-Secret con un secreto que Asana genera (NO ecoa el `secret` del POST). Hay
      // que devolversele en la respuesta y adoptarlo: es el que traerán luego las notificaciones.
      const handshake = !!secreto && !Array.isArray(b?.events) && (Object.keys(b).length === 0 || !!b?.webhook);
      console.log(`[matriz] webhook POST: x-hook-secret=${secreto ? secreto.slice(0, 8) + '…' : '(ninguna)'} handshake=${handshake} ok=${WEBHOOK_SECRETOS.has(secreto)} cuerpo=${JSON.stringify(b).slice(0, 120)}`);
      if (handshake) {
        adoptarSecreto(secreto); // Asana manda el suyo propio por cada webhook de alta: lo admitimos y le devolvemos
        return send(res, 200, { ok: true }, 'application/json; charset=utf-8', { 'X-Hook-Secret': secreto || WEBHOOK_SECRETO });
      }
      // Asana manda además un keepalive periódico POST {"events":[]} SIN cabecera secreto: es un ping, se contesta 200.
      if (!secreto && Array.isArray(b?.events) && b.events.length === 0) return send(res, 200, { ok: true, ping: true });
      // Comprobado contra la API real (8-dic): las notificaciones de eventos llegan SIN cabecera
      // X-Hook-Secret (sólo el handshake la trae). El cuerpo no manda datos de verdad —sólo dispara
      // un sync que re-pulsa Asana con NUESTRO token—, así que aceptar eventos sin secreto es seguro
      // (lo peor es un sync extra, ya con debounce). Con secreto presente sí exigimos que sea conocido.
      if (secreto && !WEBHOOK_SECRETOS.has(secreto)) return send(res, 401, { ok: false, error: 'secreto no coincide' });
      setMeta('webhook_ultimo_aviso', new Date().toISOString());
      syncPorWebhook();
      return send(res, 200, { ok: true });
    }

    if (!autenticado(req)) {
      const quiereJson = p.startsWith('/api/');
      return quiereJson ? send(res, 401, { error: 'no autenticado' }) : send(res, 302, '', 'text/plain', { Location: '/login' });
    }

    // una sola app (variantes/a-tabla.html): las vistas son pestañas, no variantes; lo viejo redirige a /
    if (req.method === 'GET' && (p === '/antigua' || p === '/variante/b')) return send(res, 302, '', 'text/plain', { Location: '/' });
    if (req.method === 'GET' && p === '/') {
      return send(res, 200, fs.readFileSync(path.join(HERE, 'variantes', 'a-tabla.html')), 'text/html; charset=utf-8', { 'Cache-Control': 'no-cache' });
    }
    // assets compartidos de la vista (CSS/JS); ya no hay A/B
    if (req.method === 'GET' && /^\/variante\/(a|comun\.css|comun\.js|font\/[a-z0-9-]+\.woff2)$/.test(p)) {
      const f = p === '/variante/a' ? 'a-tabla.html' : p.slice(10);
      const tipo = f.endsWith('.css') ? 'text/css; charset=utf-8' : f.endsWith('.js') ? 'text/javascript; charset=utf-8' : f.endsWith('.woff2') ? 'font/woff2' : 'text/html; charset=utf-8';
      return send(res, 200, fs.readFileSync(path.join(HERE, 'variantes', f)), tipo, { 'Cache-Control': 'no-cache' });
    }
    if (req.method === 'GET' && p === '/api/estado') {
      return send(res, 200, { ok: true, modo: fuente.modo, usuario, synced_at: getMeta('synced_at'), last_sync_error: getMeta('last_sync_error') || null, tareas: db.prepare('SELECT COUNT(*) c FROM tareas').get().c, token_configurado: !!leerToken(), webhook: { url: webhookUrl(), gid: getMeta('webhook_gid') || null, gids: (JSON.parse(getMeta('webhook_gids') || '[]')).length, secretos: WEBHOOK_SECRETOS.size, ultimo_aviso: getMeta('webhook_ultimo_aviso') || null } });
    }
    if (req.method === 'POST' && p === '/api/sync') {
      const r = await syncSegura();
      return send(res, 200, { ok: true, ...r });
    }
    // ---- web push: el navegador (portátil o móvil) se apunta aquí ----
    if (req.method === 'GET' && p === '/api/push/vapid') return send(res, 200, { key: vapid.publicKey });
    if (req.method === 'POST' && p === '/api/push/subscribe') {
      const s = await cuerpo(req);
      if (!s?.endpoint) return send(res, 400, { error: 'falta endpoint' });
      const uid = usuarioActual(req)?.id || ADMIN.id;
      db.prepare('INSERT INTO suscripciones (endpoint, creado, usuario, keys) VALUES (?,?,?,?) ON CONFLICT(endpoint) DO UPDATE SET creado=excluded.creado, usuario=excluded.usuario, keys=excluded.keys').run(s.endpoint, new Date().toISOString(), uid, s.keys ? JSON.stringify(s.keys) : null);
      // prueba solo al que se acaba de apuntar, no a todos los dispositivos
      try { await webpush.sendNotification({ endpoint: s.endpoint, keys: s.keys }, JSON.stringify({ title: 'Enfoque', body: 'Prueba de aviso: así te llegará cuando algo te necesite 🔔', url: '/', tag: 'test' })); }
      catch (e) { return send(res, 200, { ok: true, aviso_de_prueba: 'no llegó (' + (e.message || 'error') + ')', usuario: uid }); }
      return send(res, 200, { ok: true, aviso_de_prueba: 'enviado', usuario: uid });
    }
    if (req.method === 'POST' && p === '/api/push/unsubscribe') {
      const s = await cuerpo(req);
      if (s?.endpoint) db.prepare('DELETE FROM suscripciones WHERE endpoint=?').run(s.endpoint);
      return send(res, 200, { ok: true });
    }
    if (req.method === 'GET' && p === '/api/board') return send(res, 200, board(usuarioActual(req) || ADMIN));

    if ((m = p.match(/^\/api\/tarea\/([^/]+)\/completar$/)) && req.method === 'POST') {
      const { completed } = await cuerpo(req);
      const val = completed === undefined ? 0 : (completed ? 1 : 0);
      await fuente.complete(m[1], !!val);
      const camb = db.prepare('UPDATE tareas SET completed=?, completed_at=?, actualizado=? WHERE gid=?').run(val, val ? new Date().toISOString() : null, new Date().toISOString(), m[1]).changes;
      if (!camb) await syncSegura().catch(() => {}); // era una subtarea: el contador del padre solo se arregla sincronizando
      return send(res, 200, { ok: true, gid: m[1], completed: !!val });
    }
    // estado: quita la etiqueta de estado anterior y pone la nueva en Asana; el espejo se actualiza al acto
    if ((m = p.match(/^\/api\/tarea\/([^/]+)\/estado$/)) && req.method === 'POST') {
      const { estado } = await cuerpo(req);
      if (!ESTADOS.includes(estado)) return send(res, 400, { error: `estado ha de ser: ${ESTADOS.join(' | ')}` });
      const t = db.prepare('SELECT * FROM tareas WHERE gid=?').get(m[1]);
      if (!t) return send(res, 404, { error: 'tarea no está en el espejo (sincroniza)' });
      const anterior = ESTADOS_CON_TAG.includes(t.estado) ? t.estado : null;
      const nuevo = estado === 'Sin empezar' ? null : estado;
      if (anterior !== nuevo) {
        try {
          if (anterior) await fuente.removeTag(m[1], await fuente.ensureTag(anterior));
          if (nuevo) await fuente.addTag(m[1], await fuente.ensureTag(nuevo));
        } catch (e) { return send(res, 502, { error: 'Asana: ' + String(e?.message || e).slice(0, 160) }); }
      }
      db.prepare('UPDATE tareas SET estado=?, actualizado=? WHERE gid=?').run(estado, new Date().toISOString(), m[1]);
      return send(res, 200, { ok: true, gid: m[1], estado });
    }
    if ((m = p.match(/^\/api\/tarea\/([^/]+)\/detalle$/)) && req.method === 'GET') {
      const t = db.prepare('SELECT * FROM tareas WHERE gid=?').get(m[1]);
      if (!t) return send(res, 404, { error: 'tarea no está en el espejo (sincroniza)' });
      const [d, subs, sts] = await Promise.all([
        fuente.detail(m[1]).catch(() => null),
        fuente.subtasks(m[1]).catch(() => []),
        fuente.stories ? fuente.stories(m[1]).catch(() => []) : Promise.resolve([]),
      ]);
      const depCols = 't.nombre, t.completed, t.proyecto, t.due';
      const bloqueaPor = db.prepare(`SELECT d.dep_gid AS gid, ${depCols} FROM dependencias d LEFT JOIN tareas t ON t.gid = d.dep_gid WHERE d.task_gid = ?`).all(m[1]);
      const bloqueaA = db.prepare(`SELECT d.task_gid AS gid, ${depCols} FROM dependencias d LEFT JOIN tareas t ON t.gid = d.task_gid WHERE d.dep_gid = ?`).all(m[1]);
      return send(res, 200, {
        tarea: { ...t, notas: d?.notes ?? t.notas ?? '' },
        subtasks: subs.map((s) => ({ gid: s.gid, nombre: s.name, completed: !!s.completed, due: s.due_on || null, asignado: s.assignee?.name || null })),
        comentarios: (sts || []).map((s) => ({ gid: s.gid, texto: s.text, cuando: s.created_at, quien: s.created_by?.name || null })),
        dependencias: { bloquea_por: bloqueaPor, bloquea: bloqueaA },
      });
    }
    if ((m = p.match(/^\/api\/tarea\/([^/]+)\/subtarea$/)) && req.method === 'POST') {
      const { nombre } = await cuerpo(req);
      if (!nombre || !String(nombre).trim()) return send(res, 400, { error: 'nombre requerido' });
      const st = await fuente.addSubtask(m[1], String(nombre).trim());
      await syncSegura().catch(() => {}); // refresca el contador de subtareas de la fila
      return send(res, 200, { ok: true, gid: st.gid });
    }
    // mover de proyecto: setProject en la fuente + espejo al instante; la sync de fondo confirma
    if ((m = p.match(/^\/api\/tarea\/([^/]+)\/proyecto$/)) && req.method === 'POST') {
      const { proyecto } = await cuerpo(req);
      const t = db.prepare('SELECT * FROM tareas WHERE gid=?').get(m[1]);
      if (!t) return send(res, 404, { error: 'tarea no está en el espejo (sincroniza)' });
      const proy = (await fuente.projects()).find((x) => String(x.name).toLowerCase() === String(proyecto || '').trim().toLowerCase());
      if (!proy) return send(res, 400, { error: `proyecto no conocido (${proyecto || 'vacío'})` });
      if (proy.gid === t.proyecto_gid) return send(res, 200, { ok: true, gid: m[1], proyecto: proy.name, cambio: false });
      try { await fuente.setProject(m[1], proy.gid); }
      catch (e) { return send(res, 502, { error: 'Asana: ' + String(e?.message || e).slice(0, 160) }); }
      db.prepare('UPDATE tareas SET proyecto=?, proyecto_gid=?, seccion=NULL, actualizado=? WHERE gid=?')
        .run(proy.name, proy.gid, new Date().toISOString(), m[1]);
      syncSegura().catch(() => {});
      return send(res, 200, { ok: true, gid: m[1], proyecto: proy.name, cambio: true });
    }
    // fecha: viaja a Asana (due_on) y al espejo; vacío = sin fecha
    if ((m = p.match(/^\/api\/tarea\/([^/]+)\/fecha$/)) && req.method === 'POST') {
      const { due } = await cuerpo(req);
      const v = String(due ?? '').trim();
      if (v && !/^\d{4}-\d{2}-\d{2}$/.test(v)) return send(res, 400, { error: 'fecha ha de ser AAAA-MM-DD' });
      const t = db.prepare('SELECT gid FROM tareas WHERE gid=?').get(m[1]);
      if (!t) return send(res, 404, { error: 'tarea no está en el espejo (sincroniza)' });
      try { await fuente.setDue(m[1], v || null); } catch (e) { return send(res, 502, { error: 'Asana: ' + String(e?.message || e).slice(0, 160) }); }
      db.prepare('UPDATE tareas SET due=?, actualizado=? WHERE gid=?').run(v || null, new Date().toISOString(), m[1]);
      return send(res, 200, { ok: true, due: v || null });
    }
    // comentarios = historias tipo «comment» de Asana: viven en Asana, no en el espejo
    if ((m = p.match(/^\/api\/tarea\/([^/]+)\/comentarios$/)) && req.method === 'GET') {
      if (!fuente.stories) return send(res, 200, { comentarios: [] });
      const sts = await fuente.stories(m[1]).catch(() => []);
      return send(res, 200, { comentarios: (sts || []).map((s) => ({ gid: s.gid, texto: s.text, cuando: s.created_at, quien: s.created_by?.name || null })) });
    }
    if ((m = p.match(/^\/api\/tarea\/([^/]+)\/comentarios$/)) && req.method === 'POST') {
      const { texto } = await cuerpo(req);
      if (!texto || !String(texto).trim()) return send(res, 400, { error: 'texto requerido' });
      const q = usuarioActual(req);
      const t = String(texto).trim();
      // el token de Asana es de Cristian: si comenta otro, su nombre va en el texto para no perder la autoría
      const textoAsana = q && !q.admin ? `${q.nombre}: ${t}` : t;
      await fuente.addStory(m[1], textoAsana);
      // espejo local: la bandeja de avisos lee de aquí. `espejo=1` para que la recogida de
      // Asana no vuelva a copiar este comentario (llega con otro gid en /stories)
      try {
        const sgid = 'c' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
        db.prepare('INSERT OR IGNORE INTO comentarios (gid, task_gid, texto, quien, cuando, espejo) VALUES (?,?,?,?,?,1)')
          .run(sgid, m[1], textoAsana, q?.nombre || 'Alguien', new Date().toISOString());
      } catch {}
      return send(res, 200, { ok: true });
    }
    // notificaciones de Asana. La ruta /notifications NO existe con este token (verificado
    // 12-dic: «No matching route for request»), así que se usa solo si la fuente la tiene
    // (fixtures/demo). En real, la bandeja se alimenta de /api/comentarios/recientes, que
    // lee los comentarios copiados de /tasks/:gid/stories durante la sync.
    if (p === '/api/notificaciones' && req.method === 'GET') {
      const vistas = new Set(db.prepare('SELECT gid FROM notifs_vistas').all().map((x) => x.gid));
      if (!fuente.notifications) return send(res, 200, { notificaciones: [] });
      const sts = await fuente.notifications().catch(() => []);
      return send(res, 200, {
        notificaciones: (sts || []).map((s) => ({
          gid: s.gid,
          // leída = Asana la marca leída O el usuario ya abrió la ficha de esa tarea
          leida: !!s.read || vistas.has(String(s.gid)),
          cuando: s.created_at,
          quien: s.created_by?.name || null,
          tarea: s.entity?.resource?.name || null,
          tarea_gid: s.entity?.resource?.gid || null,
        })).filter((x) => x.tarea_gid),
      });
    }
    // al abrir la ficha de una tarea, sus avisos dejan de contar en el badge. Se guarda el gid
    // de la notificación (no la tarea: hay varias por tarea) y se avisa a Asana con mejor esfuerzo.
    if (p === '/api/notificaciones/leida' && req.method === 'POST') {
      const { gids } = await cuerpo(req);
      const arr = (Array.isArray(gids) ? gids : []).map((x) => String(x)).filter(Boolean).slice(0, 60);
      if (!arr.length) return send(res, 400, { error: 'gids requerido' });
      const ins = db.prepare('INSERT OR IGNORE INTO notifs_vistas (gid, cuando) VALUES (?,?)');
      for (const g of arr) ins.run(g, new Date().toISOString());
      // Asana marca sus notificaciones leídas con PATCH /notifications/:gid; si no está la ruta
      // (o el token no puede), da igual: el espejo local ya las cuenta como vistas.
      if (fuente.marcarNotifLeida) for (const g of arr) fuente.marcarNotifLeida(g).catch(() => {});
      return send(res, 200, { ok: true });
    }
    // comentarios recientes como avisos. La fuente son los comentarios copiados de Asana
    // (/tasks/:gid/stories, verificado) más los que se escribieron en la app. «Leída» = el
    // gid está en notifs_vistas (se marca al abrir la ficha): antes esto devolvía siempre
    // leida:false y el badge volvía a contar los mismos comentarios para siempre.
    if (p === '/api/comentarios/recientes' && req.method === 'GET') {
      const u = usuarioActual(req) || ADMIN;
      const vistas = new Set(db.prepare('SELECT gid FROM notifs_vistas').all().map((x) => x.gid));
      const filas = db.prepare(`SELECT c.gid, c.task_gid, c.texto, c.quien, c.cuando, t.nombre, t.asignado
        FROM comentarios c LEFT JOIN tareas t ON t.gid = c.task_gid
        WHERE t.gid IS NOT NULL ORDER BY c.cuando DESC LIMIT 40`).all().filter((r) => visible(u, r));
      return send(res, 200, {
        notificaciones: filas.map((r) => ({
          gid: r.gid, leida: vistas.has(String(r.gid)), cuando: r.cuando, quien: r.quien, texto: r.texto,
          tarea: r.nombre || null, tarea_gid: r.task_gid,
        })),
      });
    }
    // dependencias (campo Enfoque): «depende de» como lista de gids; sustituye la anterior
    if ((m = p.match(/^\/api\/tarea\/([^/]+)\/dependencias$/)) && req.method === 'POST') {
      const { depende } = await cuerpo(req);
      const gid = m[1];
      if (!db.prepare('SELECT gid FROM tareas WHERE gid=?').get(gid)) return send(res, 404, { error: 'tarea no está en el espejo (sincroniza)' });
      const arr = [...new Set((Array.isArray(depende) ? depende : []).map((x) => String(x).trim()).filter(Boolean))].filter((d) => d !== gid).slice(0, 12);
      for (const d of arr) if (!db.prepare('SELECT 1 FROM tareas WHERE gid=?').get(d)) return send(res, 400, { error: `dependencia ${d} no está en el espejo (sincroniza)` });
      // bucle: si subiendo desde las deps se llega otra vez a gid, no se cambia nada
      const adj = new Map();
      for (const x of db.prepare('SELECT task_gid a, dep_gid b FROM dependencias').all()) {
        if (x.a === gid) continue;
        if (!adj.has(x.a)) adj.set(x.a, []); adj.get(x.a).push(x.b);
      }
      adj.set(gid, arr);
      const vistos = new Set(); const pila = [...arr];
      while (pila.length) {
        const x = pila.pop();
        if (x === gid) return send(res, 400, { error: 'eso crearía un bucle de dependencias' });
        if (vistos.has(x)) continue;
        vistos.add(x);
        for (const y of adj.get(x) || []) pila.push(y);
      }
      db.prepare('DELETE FROM dependencias WHERE task_gid=?').run(gid);
      const insDep = db.prepare('INSERT OR IGNORE INTO dependencias (task_gid, dep_gid) VALUES (?,?)');
      for (const d of arr) insDep.run(gid, d);
      return send(res, 200, { ok: true, depende: arr });
    }
    // crear tarea nueva: sí existe en plan gratis (a diferencia de dependencias y custom fields)
    if (p === '/api/tareas' && req.method === 'POST') {
      const u2 = usuarioActual(req);
      if (!u2?.admin) return send(res, 403, { error: 'solo el admin crea tareas (el token de Asana es suyo)' });
      const { nombre, proyecto, seccion, due } = await cuerpo(req);
      if (!nombre || !String(nombre).trim()) return send(res, 400, { error: 'nombre requerido' });
      const fch = String(due ?? '').trim();
      if (fch && !/^\d{4}-\d{2}-\d{2}$/.test(fch)) return send(res, 400, { error: 'fecha ha de ser AAAA-MM-DD' });
      const proy = (await fuente.projects()).find((x) => String(x.name).toLowerCase() === String(proyecto || '').trim().toLowerCase());
      if (!proy) return send(res, 400, { error: `proyecto no conocido (${proyecto || 'vacío'})` });
      // ¿ya existe una tarea con este título en este proyecto? (doble clic, doble Enter, reintento
      // tras un 5xx): en vez de crear un duplicado, se devuelve la que hay y se avisa.
      const ya = db.prepare('SELECT gid FROM tareas WHERE nombre=? AND proyecto_gid=?').get(String(nombre).trim(), proy.gid);
      if (ya) return send(res, 200, { ok: true, gid: ya.gid, nombre: String(nombre).trim(), duplicada: true });
      let nueva;
      try { nueva = await crearTareaSegura({ nombre: String(nombre).trim(), proyecto_gid: proy.gid, due: fch || null, seccion: String(seccion || '').trim() || null }); }
      catch (e) { return send(res, 502, { error: 'Asana: ' + String(e?.message || e).slice(0, 160) }); }
      // alta en el espejo al instante (optimista): la fila aparece ya; la sync/webhook de fondo la confirma con su forma definitiva
      recienCreados.set(nueva.gid, Date.now());
      try { db.prepare(`INSERT INTO tareas (gid,nombre,proyecto,proyecto_gid,seccion,asignado,due,completed,estado,num_subtasks,num_completed_subtasks,actualizado)
        VALUES (?,?,?,?,?,?,?,0,'Sin empezar',0,0,?)
        ON CONFLICT(gid) DO UPDATE SET nombre=excluded.nombre, proyecto=excluded.proyecto, proyecto_gid=excluded.proyecto_gid, seccion=excluded.seccion, due=excluded.due, completed=0, actualizado=excluded.actualizado`)
        .run(nueva.gid, nueva.name || String(nombre).trim(), proy.name, proy.gid, String(seccion || '').trim() || null, null, fch || null, new Date().toISOString()); } catch { /* si el espejo va ocupado, la sync ya la traerá */ }
      syncSegura().catch(() => {}); // espejo completo en diferido (el webhook de Asana lo trae en segundos); no hacemos esperar al usuario por la sync
      return send(res, 200, { ok: true, gid: nueva.gid, nombre: nueva.name });
    }
    // ---------- plantillas: recetarios propios en config.json ----------
    if (p === '/api/plantillas' && req.method === 'GET') {
      return send(res, 200, { plantillas: CFG.plantillas || [] });
    }
    if (p === '/api/plantillas' && req.method === 'POST') {
      const u2 = usuarioActual(req);
      if (!u2?.admin) return send(res, 403, { error: 'solo el admin edita plantillas' });
      const { plantillas } = await cuerpo(req);
      if (!Array.isArray(plantillas)) return send(res, 400, { error: 'plantillas debe ser un array' });
      const limpia = plantillas.slice(0, 24).map((x) => ({
        nombre: String(x?.nombre || '').trim().slice(0, 80),
        proyecto: String(x?.proyecto || '').trim().slice(0, 80),
        seccion: x?.seccion ? String(x.seccion).trim().slice(0, 80) : null,
        dias: Number.isFinite(Number(x?.dias)) && Number(x.dias) >= 0 ? Math.round(Number(x.dias)) : null,
        subtareas: (Array.isArray(x?.subtareas) ? x.subtareas : []).map((s) => String(s).trim().slice(0, 120)).filter(Boolean).slice(0, 15),
      })).filter((x) => x.nombre && x.proyecto);
      CFG.plantillas = limpia;
      try { fs.writeFileSync(CFG_PATH, JSON.stringify(CFG, null, 2) + '\n'); } catch { /* config de solo lectura: vive en memoria */ }
      return send(res, 200, { ok: true, plantillas: limpia });
    }
    if (p === '/api/plantillas/usar' && req.method === 'POST') {
      const u2 = usuarioActual(req);
      if (!u2?.admin) return send(res, 403, { error: 'solo el admin crea tareas' });
      const { nombre, titulo } = await cuerpo(req);
      const pl = (CFG.plantillas || []).find((x) => x.nombre === String(nombre || '').trim());
      if (!pl) return send(res, 404, { error: 'plantilla no existe' });
      const proy = (await fuente.projects()).find((x) => String(x.name).toLowerCase() === String(pl.proyecto).trim().toLowerCase());
      if (!proy) return send(res, 400, { error: `proyecto no conocido (${pl.proyecto})` });
      const due = pl.dias != null ? new Date(Date.now() + pl.dias * 864e5).toLocaleDateString('en-CA', { timeZone: 'Europe/Madrid' }) : null;
      const tituloFinal = (String(titulo || '').trim() || pl.nombre).slice(0, 200);
      let nueva;
      try { nueva = await crearTareaSegura({ nombre: tituloFinal, proyecto_gid: proy.gid, due, seccion: pl.seccion || null }); }
      catch (e) { return send(res, 502, { error: 'Asana: ' + String(e?.message || e).slice(0, 160) }); }
      let subs = 0;
      for (const s of pl.subtareas || []) { try { await fuente.addSubtask(nueva.gid, s); subs++; } catch { break; } }
      await syncSegura().catch(() => {});
      return send(res, 200, { ok: true, gid: nueva.gid, nombre: tituloFinal, subtareas: subs });
    }
    // responsables (campo Enfoque): solo espejo local, Asana no lo soporta en plan gratis
    if ((m = p.match(/^\/api\/tarea\/([^/]+)\/responsables$/)) && req.method === 'POST') {
      const { responsables } = await cuerpo(req);
      const arr = [...new Set((Array.isArray(responsables) ? responsables : []).map((x) => String(x).trim()).filter(Boolean))].slice(0, 8);
      const t = db.prepare('SELECT gid FROM tareas WHERE gid=?').get(m[1]);
      if (!t) return send(res, 404, { error: 'tarea no está en el espejo (sincroniza)' });
      db.prepare('UPDATE tareas SET responsables=?, actualizado=? WHERE gid=?').run(JSON.stringify(arr), new Date().toISOString(), m[1]);
      return send(res, 200, { ok: true, responsables: arr });
    }
    if ((m = p.match(/^\/api\/tarea\/([^/]+)\/notas$/)) && req.method === 'POST') {
      const { notas } = await cuerpo(req);
      await fuente.setNotes(m[1], String(notas ?? ''));
      db.prepare('UPDATE tareas SET notas=?, actualizado=? WHERE gid=?').run(String(notas ?? ''), new Date().toISOString(), m[1]);
      return send(res, 200, { ok: true });
    }
    if ((m = p.match(/^\/api\/tarea\/([^/]+)\/titulo$/)) && req.method === 'POST') {
      const { titulo } = await cuerpo(req);
      const nombre = String(titulo ?? '').trim().slice(0, 300);
      if (!nombre) return send(res, 400, { error: 'el título no puede quedar vacío' });
      await fuente.renameTask(m[1], nombre);
      db.prepare('UPDATE tareas SET nombre=?, actualizado=? WHERE gid=?').run(nombre, new Date().toISOString(), m[1]);
      return send(res, 200, { ok: true, nombre });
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
      await syncSegura().catch(() => {}); // si la sync de después falla, la decisión ya está escrita: se ve en last_sync_error
      return send(res, 200, { ok: true, decision, tarea: t.nombre });
    }
    // ---------- formularios de intake (admin): links públicos que crean tareas ----------
    if (p === '/api/formularios' && req.method === 'POST') {
      const u2 = usuarioActual(req);
      if (!u2?.admin) return send(res, 403, { error: 'solo el admin crea formularios' });
      const { titulo, proyecto, seccion, nota } = await cuerpo(req);
      if (!titulo || !proyecto) return send(res, 400, { error: 'titulo y proyecto son obligatorios' });
      const base = String(titulo).toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 40) || 'form';
      let slug = base, k = 2;
      while (db.prepare('SELECT 1 FROM formularios WHERE slug=?').get(slug)) slug = `${base}-${k++}`;
      db.prepare('INSERT INTO formularios (slug,titulo,proyecto,seccion,nota,creado) VALUES (?,?,?,?,?,?)')
        .run(slug, String(titulo).trim().slice(0, 80), String(proyecto).trim(), String(seccion || '').trim() || null, String(nota || '').trim() || null, new Date().toISOString());
      return send(res, 200, { ok: true, slug });
    }
    if (p === '/api/formularios/borrar' && req.method === 'POST') {
      const u2 = usuarioActual(req);
      if (!u2?.admin) return send(res, 403, { error: 'solo el admin borra formularios' });
      const { slug } = await cuerpo(req);
      db.prepare('DELETE FROM formularios WHERE slug=?').run(String(slug || ''));
      db.prepare('DELETE FROM intake WHERE slug=?').run(String(slug || ''));
      return send(res, 200, { ok: true });
    }
    // mover tarea de cuadrante en la Matriz: arrastrar en el tablero → sección de Asana
    if ((m = p.match(/^\/api\/tarea\/([^/]+)\/cuadrante$/)) && req.method === 'POST') {
      const { cuadrante } = await cuerpo(req);
      const idx = Number(cuadrante);
      if (![0, 1, 2, 3].includes(idx)) return send(res, 400, { error: 'cuadrante ha de ser 0-3' });
      const t = db.prepare('SELECT * FROM tareas WHERE gid=?').get(m[1]);
      if (!t) return send(res, 404, { error: 'tarea no está en el espejo (sincroniza)' });
      if (!t.proyecto_gid) return send(res, 400, { error: 'tarea sin proyecto en Asana' });
      const secs = await fuente.sections(t.proyecto_gid);
      const candidatas = secs.filter((x) => cuadranteDeSec(x.name) === idx);
      if (!candidatas.length) return send(res, 404, { error: `no hay sección de cuadrante ${idx} en el proyecto` });
      const objetivo = (CFG.cuadrantes && candidatas.find((x) => x.name === CFG.cuadrantes[idx])) || candidatas[0];
      if (objetivo.name === t.seccion) return send(res, 200, { ok: true, seccion: objetivo.name, igual: true });
      await fuente.moveSection(m[1], t.proyecto_gid, objetivo.name);
      await syncSegura().catch(() => {});
      return send(res, 200, { ok: true, seccion: objetivo.name });
    }
    // cola de decisiones para los agentes: qué he aprobado y aún no han recogido
    if (req.method === 'GET' && p === '/api/decisiones') {
      const desde = u.searchParams.get('desde');
      let q = db.prepare('SELECT * FROM decisiones ORDER BY resuelta_en DESC LIMIT 100');
      let filas = q.all();
      if (desde) filas = filas.filter((f) => f.resuelta_en > desde);
      return send(res, 200, { decisiones: filas });
    }
    // KPI manual ( Goals de Asana clonadas): update de la fila propia de SQLite
    if (req.method === 'POST' && p === '/api/objetivo') {
      const { id, actual, meta, nombre } = await cuerpo(req);
      const fila = db.prepare('SELECT * FROM objetivos WHERE id=?').get(Number(id));
      if (!fila) return send(res, 404, { ok: false, error: 'objetivo inexistente' });
      const campos = {};
      if (actual !== undefined && actual !== null && actual !== '') campos.actual = Number(actual);
      if (meta !== undefined && meta !== null && meta !== '') campos.meta = Number(meta);
      if (nombre !== undefined && String(nombre).trim()) campos.nombre = String(nombre).trim();
      if (Object.keys(campos).some((k) => !Number.isFinite(campos[k]))) return send(res, 400, { ok: false, error: 'cifra no numérica' });
      if (!Object.keys(campos).length) return send(res, 400, { ok: false, error: 'nada que guardar' });
      db.prepare(`UPDATE objetivos SET ${Object.keys(campos).map((k) => `${k}=?`).join(',')} WHERE id=?`)
        .run(...Object.values(campos), Number(id));
      return send(res, 200, { ok: true, objetivo: db.prepare('SELECT * FROM objetivos WHERE id=?').get(Number(id)) });
    }
    if (req.method === 'POST' && p === '/api/objetivos') {
      const { nombre, meta, unidad } = await cuerpo(req);
      if (!nombre || !String(nombre).trim()) return send(res, 400, { ok: false, error: 'falta nombre' });
      const r = db.prepare('INSERT INTO objetivos (nombre, meta, actual, unidad, principal) VALUES (?,?,?,?,0)')
        .run(String(nombre).trim(), Number(meta) || 0, 0, (unidad || '€').slice(0, 4));
      return send(res, 200, { ok: true, objetivo: db.prepare('SELECT * FROM objetivos WHERE id=?').get(r.lastInsertRowid) });
    }
    if (req.method === 'POST' && p === '/api/token') {
      if (!usuarioActual(req)?.admin) return send(res, 403, { error: 'solo el admin cambia el token de Asana' });
      const { token } = await cuerpo(req);
      if (!token || token.length < 10) return send(res, 400, { error: 'token demasiado corto' });
      const nueva = crearFuente({ token: token.trim(), base: ASANA_BASE, workspace: CFG.workspace || undefined });
      // valido el token ANTES de conmutar la fuente: si no vale, el panel se queda como estaba
      let u;
      try { u = await nueva.me(); }
      catch (e) { return send(res, 401, { ok: false, error: 'token no válido: ' + String(e.message || e).slice(0, 160), modo: fuente.modo }); }
      fs.mkdirSync(DATA, { recursive: true });
      fs.writeFileSync(tokenPath, token.trim() + '\n', { mode: 0o600 });
      fuente = nueva;
      usuario = u?.name || null;
      registrarWebhook().catch((e) => console.log('[matriz] webhook (al cambiar token):', e.message));
      const r = await sync().catch((e) => ({ error: String(e.message || e) }));
      return send(res, r.error ? 502 : 200, { ok: !r.error, usuario, ...r });
    }
    if (req.method === 'DELETE' && p === '/api/token') {
      if (!usuarioActual(req)?.admin) return send(res, 403, { error: 'solo el admin borra el token de Asana' });
      fs.rmSync(tokenPath, { force: true });
      fuente = crearFuente({});
      usuario = 'demo';
      const r = await sync().catch((e) => ({ error: String(e.message || e) }));
      return send(res, 200, { ok: !r.error, modo: 'demo', ...r });
    }
    return send(res, 404, { error: `no existe ${p}` });
  } catch (e) {
    if (e instanceof CuerpoGrande) return send(res, 413, { error: e.message });
    return send(res, 500, { error: String(e?.message || e) });
  }
}));

server.listen(PORT, () => {
  fs.writeFileSync(path.join(DATA, 'server.pid'), String(process.pid));
  console.log(`[matriz] :${PORT} modo=${fuente.modo} pid=${process.pid}`);
  if (fuente.modo === 'real') fuente.me().then((u) => { usuario = u?.name || null; }).catch(() => {});
  syncSegura().then((r) => console.log('[matriz] sync inicial', JSON.stringify(r))).catch((e) => console.error('[matriz] sync inicial FALLA:', e.message));
  if (CFG.webhook !== false) registrarWebhook().catch((e) => console.log('[matriz] webhook no registrado:', e.message));
});
const intervalo = (CFG.minutosSync || 10) * 60e3;
setInterval(() => syncSegura().catch((e) => console.error('[matriz] sync:', e.message)), intervalo);

// nunca morir en silencio: SIGTERM/SIGINT/SIGHUP dejan rastro (SIGKILL/OOM lo
// registra supervisa.sh con code=137). Los handlers de errores evitan que un
// fallo puntual de un request tumbe el proceso entero.
for (const sig of ['SIGTERM', 'SIGINT', 'SIGHUP']) {
  process.on(sig, () => {
    console.log(`[matriz] ${sig} recibido -> salgo en orden`);
    server.close(() => process.exit(0));
    setTimeout(() => process.exit(0), 2000).unref();
  });
}
process.on('uncaughtException', (e) => console.error('[matriz] uncaughtException:', e?.stack || String(e)));
process.on('unhandledRejection', (e) => console.error('[matriz] unhandledRejection:', e?.stack || String(e)));
