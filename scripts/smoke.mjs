// smoke.mjs — E2E contra el mock de Asana (sin token real). node scripts/smoke.mjs
import { spawn } from 'node:child_process';
import net from 'node:net';
import { rmSync, writeFileSync } from 'node:fs';
import fs from 'node:fs';
import path from 'node:path';

const HERE = path.dirname(new URL(import.meta.url).pathname);
const DB = '/tmp/matriz-smoke.db';
const SDATA = '/tmp/matriz-smoke-data';
for (const f of [DB, DB + '-wal', DB + '-shm']) rmSync(f, { force: true });

const sleep = (ms) => new Promise((ok) => setTimeout(ok, ms));
const hijos = [];
function arrancar(cmd, args, env) {
  const h = spawn(cmd, args, { cwd: HERE + '/..', env: { ...process.env, ...env }, stdio: ['ignore', 'pipe', 'pipe'] });
  h.stdout.on('data', (d) => process.stdout.write(d));
  h.stderr.on('data', (d) => process.stderr.write(d));
  hijos.push(h);
  return h;
}
const get = async (url, opts) => {
  const r = await fetch(url, opts);
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(`${url} -> ${r.status} ${JSON.stringify(j)}`);
  return j;
};

// puertos libres de verdad: si algo de otra pasada sigue ocupando 8999/8881/8882,
// el mock o el server nuevo revientan con EADDRINUSE y el smoke da falsos fallos.
const ocupado = (p) => new Promise((res) => {
  const s = net.createServer();
  s.once('error', () => { s.close(); res(true); });
  s.once('listening', () => s.close(() => res(false)));
  s.listen(p, '0.0.0.0');
});
async function puertoLibre(base) {
  for (let p = base; p < base + 20; p++) if (!(await ocupado(p))) return p;
  return base;
}
const MOCK_PORT = await puertoLibre(8999);
const PORT_MAIN = await puertoLibre(8881);
const PORT_AUTH = await puertoLibre(8882);
const post = (url, body, cookie) => get(url, { method: 'POST', headers: { 'Content-Type': 'application/json', ...(cookie ? { Cookie: cookie } : {}) }, body: JSON.stringify(body || {}) });

let fallos = 0;
function check(nombre, cond, detalle = '') {
  console.log(`${cond ? 'OK ' : 'FAIL'} ${nombre}${cond ? '' : '  << ' + detalle}`);
  if (!cond) fallos++;
}

try {
  arrancar('node', ['scripts/mock-asana.mjs'], { MOCK_PORT: String(MOCK_PORT) });
  await sleep(600);
  arrancar('node', ['server.mjs'], { PORT: String(PORT_MAIN), MATRIZ_NOAUTH: '1', MATRIZ_DB: DB, MATRIZ_DATA: SDATA, ASANA_TOKEN: 'smoke', ASANA_API: `http://localhost:${MOCK_PORT}/1.0`, WEBHOOK_SECRETO: 'smokewh', STRIPE_SECRET_KEY: 'sk_test_prueba' });
  await sleep(1200);

  const est = await get(`http://localhost:${PORT_MAIN}/api/estado`);
  check('estado ok', est.ok === true && est.modo === 'real', JSON.stringify(est));

  // webhook de Asana: auto-alta + secreto + handshake + sync disparado por aviso.
  // El registro es asíncrono (uno por proyecto, con pausa entre ellos): se sondea hasta que aparezca.
  let wh = est.webhook;
  for (let i = 0; i < 40 && !wh?.gid; i++) { await sleep(250); wh = (await get(`http://localhost:${PORT_MAIN}/api/estado`)).webhook; }
  check('webhook auto-registrado al arrancar', !!wh?.gid, JSON.stringify(wh));
  check('un webhook por proyecto (8 en el mock)', (wh?.gids || 0) >= 8, JSON.stringify(wh));
  // aviso real (events + webhook) con secreto malo -> 401; cuerpo {} con secreto es handshake de alta
  const rWhMal = await fetch(`http://localhost:${PORT_MAIN}/webhook/asana`, { method: 'POST', headers: { 'content-type': 'application/json', 'x-hook-secret': 'el-que-sea' }, body: JSON.stringify({ events: [], webhook: { gid: '9' } }) });
  check('webhook con secreto malo -> 401', rWhMal.status === 401, String(rWhMal.status));
  const rWhHand = await fetch(`http://localhost:${PORT_MAIN}/webhook/asana`, { method: 'POST', headers: { 'content-type': 'application/json', 'x-hook-secret': 'smokewh' }, body: JSON.stringify({ webhook: { x_hook_response_required: true } }) });
  check('handshake devuelve su X-Hook-Secret', rWhHand.status === 200 && rWhHand.headers.get('x-hook-secret') === 'smokewh', `${rWhHand.status} ${rWhHand.headers.get('x-hook-secret')}`);
  // forma real de Asana (7-dic): POST con cuerpo {} y un secreto nuevo -> 200 con ese mismo secreto devuelto
  const rWhHandReal = await fetch(`http://localhost:${PORT_MAIN}/webhook/asana`, { method: 'POST', headers: { 'content-type': 'application/json', 'x-hook-secret': 'secreto-de-asana' }, body: '{}' });
  check('handshake real (cuerpo {} + secreto nuevo) lo devuelve', rWhHandReal.status === 200 && rWhHandReal.headers.get('x-hook-secret') === 'secreto-de-asana', `${rWhHandReal.status} ${rWhHandReal.headers.get('x-hook-secret')}`);
  const syncAntes = (await get(`http://localhost:${PORT_MAIN}/api/estado`)).synced_at;
  await fetch(`http://localhost:${PORT_MAIN}/webhook/asana`, { method: 'POST', headers: { 'content-type': 'application/json', 'x-hook-secret': 'smokewh' }, body: JSON.stringify({ events: [] }) });
  await sleep(2600);
  const estWh = await get(`http://localhost:${PORT_MAIN}/api/estado`);
  check('aviso del webhook dispara un sync', estWh.synced_at !== syncAntes && !!estWh.webhook?.ultimo_aviso, `${syncAntes} -> ${estWh.synced_at}`);

  const s = await post(`http://localhost:${PORT_MAIN}/api/sync`);
  check('sync trae tareas', s.total >= 25, JSON.stringify(s));

  let b = await get(`http://localhost:${PORT_MAIN}/api/board`);
  check('matriz con 4 cuadrantes', b.matriz.length === 4);
  check('cuadrante 1 con 5 tareas', b.matriz[0].tareas.length === 5, String(b.matriz[0]?.tareas.length));
  check('regla del 3 = 3 tarjetas top', b.top3.length === 3);
  check('3 bloqueados por Cristian', b.bloqueados.length === 3, String(b.bloqueados.length));
  check('cartera con rojo (Rentals 3 vencidas)', b.proyectos.find((p) => p.nombre === 'Rentals')?.color === 'rojo');

  // completar la primera tarea del cuadrante 1
  const g1 = b.matriz[0].tareas[0].gid;
  await post(`http://localhost:${PORT_MAIN}/api/tarea/${g1}/completar`, { completed: true });
  b = await get(`http://localhost:${PORT_MAIN}/api/board`);
  check('completar quita la tarjeta', !b.matriz[0].tareas.some((t) => t.gid === g1));
  check('top3 recalculado', !b.top3.includes(g1));

  // aprobar un bloqueado -> sale de bloqueados y queda en la cola para el agente
  const gb = b.bloqueados[0].gid;
  const nombreB = b.bloqueados[0].nombre;
  await post(`http://localhost:${PORT_MAIN}/api/tarea/${gb}/decidir`, { decision: 'aprobado' });
  b = await get(`http://localhost:${PORT_MAIN}/api/board`);
  check('aprobar saca de Bloqueados', b.bloqueados.length === 2, String(b.bloqueados.length));
  const dec = await get(`http://localhost:${PORT_MAIN}/api/decisiones`);
  check('cola de decisiones tiene la aprobación', dec.decisiones.some((d) => d.gid === gb && d.decision === 'aprobado' && d.nombre === nombreB));

  // rechazar y cambios no rompen
  await post(`http://localhost:${PORT_MAIN}/api/tarea/${b.bloqueados[0].gid}/decidir`, { decision: 'rechazado' });
  await post(`http://localhost:${PORT_MAIN}/api/tarea/${(await get(`http://localhost:${PORT_MAIN}/api/board`)).bloqueados[0]?.gid || 'x'}/decidir`, { decision: 'cambios', nota: 'prueba' }).catch(() => {});

  // objetivo editable
  await post(`http://localhost:${PORT_MAIN}/api/objetivo`, { id: 1, actual: 600000 });
  b = await get(`http://localhost:${PORT_MAIN}/api/board`);
  check('objetivo actualizado', b.objetivos.principal.actual === 600000);

  // decisión inválida -> 400
  const r = await fetch(`http://localhost:${PORT_MAIN}/api/tarea/xxx/decidir`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{"decision":"nop"}' });
  check('decisión inválida 400', r.status === 400, String(r.status));

  // P0-2: fantasma en el espejo -> la sync lo borra
  const Database = (await import('better-sqlite3')).default;
  const db2 = new Database(DB);
  const pg = db2.prepare('SELECT proyecto_gid g FROM tareas LIMIT 1').get().g;
  db2.prepare('INSERT INTO tareas (gid,nombre,proyecto,proyecto_gid,actualizado) VALUES (?,?,?,?,?)').run('fantasma-9', 'tarea borrada en Asana', 'x', pg, new Date().toISOString());
  db2.close();
  const s2 = await post(`http://localhost:${PORT_MAIN}/api/sync`);
  check('sync borra tareas desaparecidas', s2.borradas >= 1, JSON.stringify(s2));

  // ---- estados por etiquetas (plan gratis: sin Custom Fields; «Hecho» no es estado) ----
  b = await get(`http://localhost:${PORT_MAIN}/api/board`);
  const ge = b.tareas.find((t) => t.estado === 'Sin empezar').gid;
  check('estado por defecto Sin empezar', !!ge);
  await post(`http://localhost:${PORT_MAIN}/api/tarea/${ge}/estado`, { estado: 'En proceso' });
  b = await get(`http://localhost:${PORT_MAIN}/api/board`);
  check('estado En proceso en el board', b.tareas.find((t) => t.gid === ge)?.estado === 'En proceso');
  await post(`http://localhost:${PORT_MAIN}/api/sync`); // la etiqueta vive en Asana: tras re-sincronizar debe seguir ahí
  b = await get(`http://localhost:${PORT_MAIN}/api/board`);
  check('estado sobrevive a la sync (tag real)', b.tareas.find((t) => t.gid === ge)?.estado === 'En proceso');
  await post(`http://localhost:${PORT_MAIN}/api/tarea/${ge}/estado`, { estado: 'Sin empezar' });
  b = await get(`http://localhost:${PORT_MAIN}/api/board`);
  check('volver a Sin empezar quita la etiqueta', b.tareas.find((t) => t.gid === ge)?.estado === 'Sin empezar');
  const rEst = await fetch(`http://localhost:${PORT_MAIN}/api/tarea/${ge}/estado`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{"estado":"Hecho"}' });
  check('«Hecho» ya no es estado del selector -> 400', rEst.status === 400, String(rEst.status));

  // ---- ficha: detalle, notas, subtareas ----
  const det = await get(`http://localhost:${PORT_MAIN}/api/tarea/${ge}/detalle`);
  check('detalle con tarea y subtasks', !!det.tarea && Array.isArray(det.subtasks), JSON.stringify(det).slice(0, 120));
  await post(`http://localhost:${PORT_MAIN}/api/tarea/${ge}/notas`, { notas: 'nota de smoke' });
  check('notas viajan a Asana', (await get(`http://localhost:${PORT_MAIN}/api/tarea/${ge}/detalle`)).tarea.notas === 'nota de smoke');
  await post(`http://localhost:${PORT_MAIN}/api/tarea/${ge}/subtarea`, { nombre: 'paso 1' });
  const det2 = await get(`http://localhost:${PORT_MAIN}/api/tarea/${ge}/detalle`);
  check('subtarea creada', det2.subtasks.some((s) => s.nombre === 'paso 1' && !s.completed), JSON.stringify(det2.subtasks));
  b = await get(`http://localhost:${PORT_MAIN}/api/board`);
  check('contador de subtareas en la fila', b.tareas.find((t) => t.gid === ge)?.num_subtasks === 1, String(b.tareas.find((t) => t.gid === ge)?.num_subtasks));
  const stGid = det2.subtasks.find((s) => s.nombre === 'paso 1').gid;
  await post(`http://localhost:${PORT_MAIN}/api/tarea/${stGid}/completar`, { completed: true });
  const det3 = await get(`http://localhost:${PORT_MAIN}/api/tarea/${ge}/detalle`);
  check('subtarea completada', det3.subtasks.find((s) => s.gid === stGid)?.completed === true);
  b = await get(`http://localhost:${PORT_MAIN}/api/board`);
  check('contador 1/1 tras completar la subtarea', b.tareas.find((t) => t.gid === ge)?.num_completed_subtasks === 1);

  // ---- fecha, comentarios y responsables (lote Asana-like) ----
  await post(`http://localhost:${PORT_MAIN}/api/tarea/${ge}/fecha`, { due: '2026-12-20' });
  b = await get(`http://localhost:${PORT_MAIN}/api/board`);
  check('fecha nueva en el espejo', b.tareas.find((t) => t.gid === ge)?.due === '2026-12-20');
  await post(`http://localhost:${PORT_MAIN}/api/sync`);
  b = await get(`http://localhost:${PORT_MAIN}/api/board`);
  check('fecha sobrevive a la sync (due_on real en Asana)', b.tareas.find((t) => t.gid === ge)?.due === '2026-12-20');
  const rF = await fetch(`http://localhost:${PORT_MAIN}/api/tarea/${ge}/fecha`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{"due":"20-12"}' });
  check('fecha con formato malo -> 400', rF.status === 400, String(rF.status));
  await post(`http://localhost:${PORT_MAIN}/api/tarea/${ge}/fecha`, { due: '' });
  b = await get(`http://localhost:${PORT_MAIN}/api/board`);
  check('fecha vacía = sin fecha', b.tareas.find((t) => t.gid === ge)?.due == null);
  await post(`http://localhost:${PORT_MAIN}/api/tarea/${ge}/comentarios`, { texto: 'revisado, falta firma' });
  const detC = await get(`http://localhost:${PORT_MAIN}/api/tarea/${ge}/detalle`);
  check('comentario visible en el detalle', (detC.comentarios || []).some((c) => c.texto === 'revisado, falta firma'), JSON.stringify(detC.comentarios || []));
  const rC = await fetch(`http://localhost:${PORT_MAIN}/api/tarea/${ge}/comentarios`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{"texto":"  "}' });
  check('comentario vacío -> 400', rC.status === 400, String(rC.status));
  // ---- notificaciones reales de Asana ----
  const notifs = await get(`http://localhost:${PORT_MAIN}/api/notificaciones`);
  check('GET /api/notificaciones devuelve lista', Array.isArray(notifs.notificaciones), JSON.stringify(notifs));
  check('notificación apunta a una tarea con gid', (notifs.notificaciones || []).every((n) => n.tarea_gid), JSON.stringify(notifs.notificaciones));
  // marcar leída en el servidor: la notificación deja de salir como sin leer
  const gidN = (notifs.notificaciones || [])[0]?.gid;
  if (gidN) {
    await post(`http://localhost:${PORT_MAIN}/api/notificaciones/leida`, { gids: [gidN] });
    const notifs2 = await get(`http://localhost:${PORT_MAIN}/api/notificaciones`);
    check('la notificación marcada leída sale leida=true', (notifs2.notificaciones || []).find((n) => n.gid === gidN)?.leida === true, JSON.stringify(notifs2.notificaciones));
    const r400 = await fetch(`http://localhost:${PORT_MAIN}/api/notificaciones/leida`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{"gids":[]}' });
    check('marcar leída sin gids -> 400', r400.status === 400, String(r400.status));
  }
  // ---- comentarios recientes del espejo local (la fuente de avisos que sí funciona con el token real) ----
  await post(`http://localhost:${PORT_MAIN}/api/tarea/${ge}/comentarios`, { texto: 'avísame cuando esté' });
  const rec = await get(`http://localhost:${PORT_MAIN}/api/comentarios/recientes`);
  check('GET /api/comentarios/recientes devuelve lista', Array.isArray(rec.notificaciones), JSON.stringify(rec));
  check('el comentario recién hecho sale como aviso', (rec.notificaciones || []).some((n) => n.tarea_gid === ge && /avísame/.test(n.texto || '')), JSON.stringify(rec.notificaciones));
  check('todo aviso de comentarios apunta a una tarea con gid', (rec.notificaciones || []).every((n) => n.tarea_gid), JSON.stringify(rec.notificaciones));
  const pr = (v) => { try { return JSON.parse(v || '[]'); } catch { return []; } };
  await post(`http://localhost:${PORT_MAIN}/api/tarea/${ge}/responsables`, { responsables: ['Eric', 'Ana', 'Eric', ''] });
  b = await get(`http://localhost:${PORT_MAIN}/api/board`);
  check('responsables deduplicados y sin vacíos', JSON.stringify(pr(b.tareas.find((t) => t.gid === ge)?.responsables)) === '["Eric","Ana"]');
  check('sugerencias del board incluyen los nuevos', (b.responsables || []).includes('Eric') && (b.responsables || []).includes('Ana'));
  await post(`http://localhost:${PORT_MAIN}/api/sync`);
  b = await get(`http://localhost:${PORT_MAIN}/api/board`);
  check('responsables sobreviven a la sync (campo local)', JSON.stringify(pr(b.tareas.find((t) => t.gid === ge)?.responsables)) === '["Eric","Ana"]');

  // ---- vista de hechas con vuelta atrás ----
  check('hechas incluye la tarea completada antes', (b.hechas || []).some((h) => h.gid === g1));
  await post(`http://localhost:${PORT_MAIN}/api/tarea/${g1}/completar`, { completed: false });
  b = await get(`http://localhost:${PORT_MAIN}/api/board`);
  check('deshecha vuelve a abiertas', !b.hechas.some((h) => h.gid === g1) && b.tareas.some((t) => t.gid === g1));

  // ---- crear tareas (Asana gratis sí lo permite; dependencias y custom fields no) ----
  const nueva = await post(`http://localhost:${PORT_MAIN}/api/tareas`, { nombre: 'smoke: crear desde API', proyecto: 'Empresa', due: '2026-12-28' });
  check('crear tarea devuelve gid', !!nueva.gid, JSON.stringify(nueva));
  b = await get(`http://localhost:${PORT_MAIN}/api/board`);
  check('tarea nueva entra en el espejo con su fecha', b.tareas.some((t) => t.gid === nueva.gid && t.due === '2026-12-28'), JSON.stringify(nueva));
  const rN = await fetch(`http://localhost:${PORT_MAIN}/api/tareas`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{"nombre":"  ","proyecto":"Empresa"}' });
  check('crear sin título -> 400', rN.status === 400, String(rN.status));
  const rP = await fetch(`http://localhost:${PORT_MAIN}/api/tareas`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{"nombre":"x","proyecto":"Inventado"}' });
  check('proyecto no conocido -> 400', rP.status === 400, String(rP.status));
  // mismo título dos veces en el mismo proyecto: no duplica, devuelve la que hay
  const dup1 = await post(`http://localhost:${PORT_MAIN}/api/tareas`, { nombre: 'smoke: duplicada', proyecto: 'Empresa' });
  const dup2 = await post(`http://localhost:${PORT_MAIN}/api/tareas`, { nombre: 'smoke: duplicada', proyecto: 'Empresa' });
  check('título repetido: 200 y duplicada:true, mismo gid', dup2.duplicada === true && dup2.gid === dup1.gid, JSON.stringify({ dup1: dup1.gid, dup2 }));
  const bDup = await get(`http://localhost:${PORT_MAIN}/api/board`);
  check('título repetido: sigue una sola tarea en el espejo', bDup.tareas.filter((t) => t.nombre === 'smoke: duplicada').length === 1);

  // auto-asignacion: vencida + sin dueño -> duena del token (Cristian), con nota en Asana
  const tHuerf = await post(`http://localhost:${PORT_MAIN}/api/tareas`, { nombre: 'smoke: huerfana vencida', proyecto: 'Empresa', due: '2026-01-05' });
  await fetch(`http://localhost:${MOCK_PORT}/1.0/tasks/` + tHuerf.gid, { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ data: { assignee: null } }) });
  await post(`http://localhost:${PORT_MAIN}/api/sync`);
  const bHuerf = await get(`http://localhost:${PORT_MAIN}/api/board`);
  const tAuto = bHuerf.tareas.find((t) => t.gid === tHuerf.gid);
  check('vencida sin dueño se auto-asigna', tAuto && tAuto.asignado === 'Cristian', JSON.stringify(tAuto));
  const stAuto = await get(`http://localhost:${PORT_MAIN}/api/tarea/` + tHuerf.gid + '/detalle');
  check('la auto-asignacion deja nota en Asana', (stAuto.comentarios || []).some((c) => /te la asigno automaticamente/.test(c.texto || '')), JSON.stringify(stAuto).slice(0, 200));

  // ---- dependencias: campo propio de Cuartel (la API de Asana no las trae en plan gratis) ----
  const t1 = nueva.gid;
  const t2 = b.tareas.find((t) => t.gid !== t1)?.gid;
  await post(`http://localhost:${PORT_MAIN}/api/tarea/${t1}/dependencias`, { depende: [t2] });
  b = await get(`http://localhost:${PORT_MAIN}/api/board`);
  check('tarea queda bloqueada por dependencia', b.tareas.find((t) => t.gid === t1)?.bloqueada === true);
  const detD = await get(`http://localhost:${PORT_MAIN}/api/tarea/${t1}/detalle`);
  check('detalle lista bloquea_por', (detD.dependencias?.bloquea_por || []).some((x) => x.gid === t2), JSON.stringify(detD.dependencias));
  const detD2 = await get(`http://localhost:${PORT_MAIN}/api/tarea/${t2}/detalle`);
  check('al otro lado le ve bloquea', (detD2.dependencias?.bloquea || []).some((x) => x.gid === t1));
  const rCyc = await fetch(`http://localhost:${PORT_MAIN}/api/tarea/${t2}/dependencias`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ depende: [t1] }) });
  check('ciclo de dependencias -> 400', rCyc.status === 400, String(rCyc.status));
  const rDep = await fetch(`http://localhost:${PORT_MAIN}/api/tarea/${t1}/dependencias`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{"depende":["noexiste-9"]}' });
  check('dependencia fuera del espejo -> 400', rDep.status === 400, String(rDep.status));
  await post(`http://localhost:${PORT_MAIN}/api/tarea/${t2}/completar`, { completed: true });
  b = await get(`http://localhost:${PORT_MAIN}/api/board`);
  check('completada la dependencia deja de estar bloqueada', b.tareas.find((t) => t.gid === t1)?.bloqueada === false);
  await post(`http://localhost:${PORT_MAIN}/api/tarea/${t1}/dependencias`, { depende: [] });
  b = await get(`http://localhost:${PORT_MAIN}/api/board`);
  check('quitar dependencias limpia la tabla', !(b.dependencias || []).some((d) => d[0] === t1));
  await post(`http://localhost:${PORT_MAIN}/api/tarea/${t2}/completar`, { completed: false });

  // variantes de vista: se sirven y llaman al mismo /api/board
  const va = await fetch(`http://localhost:${PORT_MAIN}/variante/a`);
  const vaTxt = await va.text();
  check('la app se sirve en / y /variante/a', va.status === 200 && vaTxt.includes('/api/board') && vaTxt.includes('/variante/comun.js'), String(va.status));
  const vc = await fetch(`http://localhost:${PORT_MAIN}/variante/comun.js`);
  const vb = await fetch(`http://localhost:${PORT_MAIN}/variante/b`, { redirect: 'manual' });
  check('ya no hay variante B: redirige a / y comun.js vive', vb.status === 302 && vb.headers.get('location') === '/' && vc.status === 200 && (await vc.text()).includes('/api/tarea/'), `b=${vb.status} comun=${vc.status}`);

  // ---- stripe: con secret de prueba, el webhook acepta eventos sin firma (modo test) ----
  // el evento va contra el usuario 'carda' y reescribe usuarios.json (MATRIZ_DATA lo comparte el 8882),
  // así que el 8882 se arranca más abajo y ve la clave que espera. Ver bloque de auth.
  const whSinFirma = await fetch(`http://localhost:${PORT_MAIN}/webhook/stripe`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ type: 'checkout.session.completed', data: { object: { client_reference_id: 'carda' } } }) });
  check('webhook stripe sin firma pero con secret -> 200 (modo test)', whSinFirma.status === 200, String(whSinFirma.status));
  const checkoutPro = await fetch(`http://localhost:${PORT_MAIN}/stripe/checkout?plan=pro`, { headers: { Cookie: 'matriz=x' } });
  check('checkout pro con secret puesto no es 503', checkoutPro.status !== 503, String(checkoutPro.status));
  // P2-5: auth con clave que lleva ':' en el password
  fs.writeFileSync(path.join(SDATA, 'auth.txt'), 'carda:to:ken\n');
  fs.writeFileSync(path.join(SDATA, 'usuarios.json'), JSON.stringify([{ id: 'carda', nombre: 'Cristian', clave: 'to:ken', admin: true, vista: 'completa', asana: ['Cristian'] }], null, 2) + '\n');
  arrancar('node', ['server.mjs'], { PORT: String(PORT_AUTH), MATRIZ_DB: '/tmp/matriz-smoke-auth.db', MATRIZ_DATA: SDATA, ASANA_TOKEN: 'smoke', ASANA_API: `http://localhost:${MOCK_PORT}/1.0` });
  await sleep(1200);
  const rAuth = await fetch(`http://localhost:${PORT_AUTH}/api/board`);
  check('sin auth -> 401', rAuth.status === 401, String(rAuth.status));
  const rOk = await fetch(`http://localhost:${PORT_AUTH}/api/board`, { headers: { Authorization: 'Basic ' + Buffer.from('carda:to:ken').toString('base64') } });
  check('basic con clave con dos puntos -> 200', rOk.status === 200, String(rOk.status));
  const rMal = await fetch(`http://localhost:${PORT_AUTH}/api/board`, { headers: { Authorization: 'Basic ' + Buffer.from('carda:nope').toString('base64') } });
  check('basic con clave mala -> 401', rMal.status === 401, String(rMal.status));

  // ---- seguridad: cuerpo máximo, rate limit de login y de formularios, token solo-admin ----
  const rGordo = await fetch(`http://localhost:${PORT_MAIN}/api/tareas`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ nombre: 'x'.repeat(1024 * 1024 + 100), proyecto: 'Empresa' }) });
  check('cuerpo de más de 1 MB -> 413', rGordo.status === 413, String(rGordo.status));

  // login: sesión por cookie manda sobre el token; con cookie de admin el gate pasa (y el token corto falla después)
  const rLogin = await fetch(`http://localhost:${PORT_AUTH}/login`, { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body: 'usuario=carda&clave=to:ken', redirect: 'manual' });
  const cookieMatriz = (rLogin.headers.get('set-cookie') || '').split(';')[0];
  check('login devuelve cookie con Secure', rLogin.status === 302 && /Secure/.test(rLogin.headers.get('set-cookie') || ''), `${rLogin.status} ${rLogin.headers.get('set-cookie')}`);
  const rTokBasic = await fetch(`http://localhost:${PORT_AUTH}/api/token`, { method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: 'Basic ' + Buffer.from('carda:to:ken').toString('base64') }, body: '{"token":"cortísimo"}' });
  check('cambiar token con basic (sin sesión) -> 403', rTokBasic.status === 403, String(rTokBasic.status));
  const rTokCookie = await fetch(`http://localhost:${PORT_AUTH}/api/token`, { method: 'POST', headers: { 'Content-Type': 'application/json', Cookie: cookieMatriz }, body: '{"token":"cortísimo"}' });
  check('admin con sesión pasa el gate del token (400 por corto, no 403)', rTokCookie.status === 400, String(rTokCookie.status));

  // rate limit de login: 12 fallos seguidos -> el 13º es 429
  let rLoginMalo = null;
  for (let i = 0; i < 13; i++) rLoginMalo = await fetch(`http://localhost:${PORT_AUTH}/login`, { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body: 'usuario=carda&clave=incorrecta', redirect: 'manual' });
  check('13 fallos de login seguidos -> 429', rLoginMalo.status === 429, String(rLoginMalo.status));

  // ---- administración de usuarios (solo el admin): la UI de «Equipo» consume estos endpoints ----
  const rUsAdmin = await get(`http://localhost:${PORT_MAIN}/api/usuarios`); // NOAUTH -> ADMIN
  check('GET /api/usuarios devuelve los usuarios sin claves', Array.isArray(rUsAdmin.usuarios) && rUsAdmin.usuarios.length >= 1 && rUsAdmin.usuarios.every((u) => u.clave === undefined), JSON.stringify(rUsAdmin).slice(0, 120));
  const rUsCreate = await post(`http://localhost:${PORT_MAIN}/api/usuarios`, { nombre: 'Smoke Usuario', id: 'smoketest', clave: 'smokeclavé-1' });
  check('POST /api/usuarios crea usuario', rUsCreate.ok === true && rUsCreate.id === 'smoketest', JSON.stringify(rUsCreate));
  const rUsDuplicado = await fetch(`http://localhost:${PORT_MAIN}/api/usuarios`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ nombre: 'Otro', id: 'smoketest', clave: 'smokeclavé-1' }) });
  check('id duplicado -> 409', rUsDuplicado.status === 409, String(rUsDuplicado.status));
  const rUsCorto = await fetch(`http://localhost:${PORT_MAIN}/api/usuarios`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ nombre: 'Clave Corta', id: 'clavecorta', clave: 'corta' }) });
  check('clave de menos de 8 -> 400', rUsCorto.status === 400, String(rUsCorto.status));
  const rUsMal = await fetch(`http://localhost:${PORT_MAIN}/api/usuarios`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ nombre: 'Mal', id: 'MAYÚSCULAS x', clave: 'smokeclavé-1' }) });
  check('id inválido (mayúsculas/espacios) -> 400', rUsMal.status === 400, String(rUsMal.status));
  const rUsPatch = await fetch(`http://localhost:${PORT_MAIN}/api/usuario/smoketest`, { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ proyectos: ['Empresa'], vista: 'completa', plan: 'pro' }) });
  const rUsPatchJ = await rUsPatch.json();
  check('PATCH proyectos/vista/plan -> ok', rUsPatchJ.ok === true, JSON.stringify(rUsPatchJ));
  const rUsVista = await get(`http://localhost:${PORT_MAIN}/api/usuarios`);
  const sm = rUsVista.usuarios.find((u) => u.id === 'smoketest');
  check('el usuario guardado refleja los cambios', sm && sm.vista === 'completa' && sm.plan === 'pro' && JSON.stringify(sm.proyectos) === '["Empresa"]', JSON.stringify(sm));
  const rUsClave = await post(`http://localhost:${PORT_MAIN}/api/usuario/smoketest/clave`, { clave: 'nueva-clave-1' });
  check('POST /clave cambia la clave', rUsClave.ok === true, JSON.stringify(rUsClave));
  const rUsLogin = await fetch(`http://localhost:${PORT_MAIN}/login`, { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body: 'usuario=smoketest&clave=nueva-clave-1', redirect: 'manual' });
  check('el usuario creado puede entrar con su nueva clave', rUsLogin.status === 302, String(rUsLogin.status));
  const rUsBorra = await fetch(`http://localhost:${PORT_MAIN}/api/usuario/smoketest`, { method: 'DELETE' });
  check('DELETE borra el usuario', rUsBorra.ok === true && !(await get(`http://localhost:${PORT_MAIN}/api/usuarios`)).usuarios.some((u) => u.id === 'smoketest'), JSON.stringify(rUsBorra));
  // el rol admin solo se toca sobre el admin; para los demás el PATCH admin -> 400 (auth real, sesión de carda en 8882)
  const rLogin2 = await fetch(`http://localhost:${PORT_AUTH}/login`, { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body: 'usuario=carda&clave=to:ken', redirect: 'manual' });
  const cookie2 = (rLogin2.headers.get('set-cookie') || '').split(';')[0];
  await post(`http://localhost:${PORT_AUTH}/api/usuarios`, { nombre: 'No Admin', id: 'noadmin', clave: 'noadminclave-1' }, cookie2);
  const rUsAdmin2 = await fetch(`http://localhost:${PORT_AUTH}/api/usuario/noadmin`, { method: 'PATCH', headers: { 'Content-Type': 'application/json', Cookie: cookie2 }, body: JSON.stringify({ admin: true }) });
  check('el rol admin de otro usuario no se cambia desde la API -> 400', rUsAdmin2.status === 400, String(rUsAdmin2.status));
  await fetch(`http://localhost:${PORT_AUTH}/api/usuario/noadmin`, { method: 'DELETE' }); // limpieza para la próxima pasada

  // rate limit del formulario público: 10 envíos van, el 11º es 429
  const fForm = await post(`http://localhost:${PORT_MAIN}/api/formularios`, { titulo: 'Formulario de humo', proyecto: 'Empresa' });
  let rForm = null;
  for (let i = 0; i < 11; i++) rForm = await fetch(`http://localhost:${PORT_MAIN}/f/${fForm.slug}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ titulo: 'envío de prueba ' + i }) });
  check('11º envío al formulario público -> 429', rForm.status === 429, String(rForm.status));
} catch (e) {
  console.error('SMOKE EXCEPCIÓN:', e.message);
  fallos++;
} finally {
  for (const h of hijos) h.kill();
}
console.log(fallos ? `SMOKE CON ${fallos} FALLOS` : 'SMOKE OK');
process.exit(fallos ? 1 : 0);
