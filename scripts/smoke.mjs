// smoke.mjs — E2E contra el mock de Asana (sin token real). node scripts/smoke.mjs
import { spawn } from 'node:child_process';
import { rmSync } from 'node:fs';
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
const post = (url, body) => get(url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body || {}) });

let fallos = 0;
function check(nombre, cond, detalle = '') {
  console.log(`${cond ? 'OK ' : 'FAIL'} ${nombre}${cond ? '' : '  << ' + detalle}`);
  if (!cond) fallos++;
}

try {
  arrancar('node', ['scripts/mock-asana.mjs'], { MOCK_PORT: '8999' });
  await sleep(600);
  arrancar('node', ['server.mjs'], { PORT: '8881', MATRIZ_NOAUTH: '1', MATRIZ_DB: DB, MATRIZ_DATA: SDATA, ASANA_TOKEN: 'smoke', ASANA_API: 'http://localhost:8999/1.0' });
  await sleep(1200);

  const est = await get('http://localhost:8881/api/estado');
  check('estado ok', est.ok === true && est.modo === 'real', JSON.stringify(est));

  const s = await post('http://localhost:8881/api/sync');
  check('sync trae tareas', s.total >= 25, JSON.stringify(s));

  let b = await get('http://localhost:8881/api/board');
  check('matriz con 4 cuadrantes', b.matriz.length === 4);
  check('cuadrante 1 con 5 tareas', b.matriz[0].tareas.length === 5, String(b.matriz[0]?.tareas.length));
  check('regla del 3 = 3 tarjetas top', b.top3.length === 3);
  check('3 bloqueados por Cristian', b.bloqueados.length === 3, String(b.bloqueados.length));
  check('cartera con rojo (Rentals 3 vencidas)', b.proyectos.find((p) => p.nombre === 'Rentals')?.color === 'rojo');

  // completar la primera tarea del cuadrante 1
  const g1 = b.matriz[0].tareas[0].gid;
  await post(`http://localhost:8881/api/tarea/${g1}/completar`, { completed: true });
  b = await get('http://localhost:8881/api/board');
  check('completar quita la tarjeta', !b.matriz[0].tareas.some((t) => t.gid === g1));
  check('top3 recalculado', !b.top3.includes(g1));

  // aprobar un bloqueado -> sale de bloqueados y queda en la cola para el agente
  const gb = b.bloqueados[0].gid;
  const nombreB = b.bloqueados[0].nombre;
  await post(`http://localhost:8881/api/tarea/${gb}/decidir`, { decision: 'aprobado' });
  b = await get('http://localhost:8881/api/board');
  check('aprobar saca de Bloqueados', b.bloqueados.length === 2, String(b.bloqueados.length));
  const dec = await get('http://localhost:8881/api/decisiones');
  check('cola de decisiones tiene la aprobación', dec.decisiones.some((d) => d.gid === gb && d.decision === 'aprobado' && d.nombre === nombreB));

  // rechazar y cambios no rompen
  await post(`http://localhost:8881/api/tarea/${b.bloqueados[0].gid}/decidir`, { decision: 'rechazado' });
  await post(`http://localhost:8881/api/tarea/${(await get('http://localhost:8881/api/board')).bloqueados[0]?.gid || 'x'}/decidir`, { decision: 'cambios', nota: 'prueba' }).catch(() => {});

  // objetivo editable
  await post('http://localhost:8881/api/objetivo', { id: 1, actual: 600000 });
  b = await get('http://localhost:8881/api/board');
  check('objetivo actualizado', b.objetivos.principal.actual === 600000);

  // decisión inválida -> 400
  const r = await fetch('http://localhost:8881/api/tarea/xxx/decidir', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{"decision":"nop"}' });
  check('decisión inválida 400', r.status === 400, String(r.status));
} catch (e) {
  console.error('SMOKE EXCEPCIÓN:', e.message);
  fallos++;
} finally {
  for (const h of hijos) h.kill();
}
console.log(fallos ? `SMOKE CON ${fallos} FALLOS` : 'SMOKE OK');
process.exit(fallos ? 1 : 0);
