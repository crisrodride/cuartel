// ui-run.mjs — levanta mock de Asana + server de prueba y ejecuta scripts/ui-nueva.mjs.
// Uso: node scripts/ui-run.mjs   (requiere el sysroot de Chromium en ~/.local/chromelibs)
import { spawn } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'

const HERE = path.dirname(new URL(import.meta.url).pathname)
const ROOT = path.join(HERE, '..')
const TMP = '/tmp/matriz-ui-data'
const DB = '/tmp/matriz-ui.db'

// puertos libres de verdad: si algo de otra pasada sigue ocupando 8883/8999, el mock
// o el server revientan con EADDRINUSE y el test da falsos fallos.
const ocupado = (p) => new Promise((res) => {
  const s = spawn('node', ['-e', `const n=require('net').createServer();n.once('error',()=>{n.close();process.exit(1)});n.once('listening',()=>n.close(()=>process.exit(0)));n.listen(${p},'0.0.0.0')`])
  s.on('exit', (c) => res(c !== 0))
})
async function puertoLibre(base) {
  for (let p = base; p < base + 20; p++) if (!(await ocupado(p))) return p
  return base
}
const PORT = String(process.env.UI_PORT || await puertoLibre(8883))
const MOCK = String(await puertoLibre(8999))

for (const f of [DB, DB + '-wal', DB + '-shm']) fs.rmSync(f, { force: true })
fs.rmSync(TMP, { recursive: true, force: true })
fs.mkdirSync(TMP, { recursive: true })

// usuarios de prueba con la clave que espera ui-nueva.mjs
const usuarios = JSON.parse(fs.readFileSync(path.join(ROOT, 'data/usuarios.json'), 'utf8'))
usuarios[0].clave = process.env.UI_CLAVE || 'prueba123'
fs.writeFileSync(path.join(TMP, 'usuarios.json'), JSON.stringify(usuarios, null, 2))
// auth.txt presente = NOAUTH off: así el test de clave incorrecta significa algo
fs.writeFileSync(path.join(TMP, 'auth.txt'), `carda:${process.env.UI_CLAVE || 'prueba123'}`)
// config (plantillas, workspace, flags) si existe la buena
const cfg = path.join(ROOT, 'data/config.json')
if (fs.existsSync(cfg)) fs.copyFileSync(cfg, path.join(TMP, 'config.json'))


const hijos = []
const arrancar = (cmd, args, env, label) => {
  const h = spawn(cmd, args, { cwd: ROOT, env: { ...process.env, ...env }, stdio: ['ignore', 'pipe', 'pipe'] })
  h.stdout.on('data', (d) => process.stdout.write(`[${label}] ${d}`))
  h.stderr.on('data', (d) => process.stderr.write(`[${label}] ${d}`))
  hijos.push(h)
  return h
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

arrancar('node', ['scripts/mock-asana.mjs'], { MOCK_PORT: MOCK }, 'mock')
await sleep(700)
arrancar('node', ['server.mjs'], {
  PORT, MATRIZ_DB: DB, MATRIZ_DATA: TMP,
  ASANA_TOKEN: 'prueba', ASANA_API: `http://localhost:${MOCK}/1.0`,
  // sin data/stripe.json el servidor avisa de las claves: así se puede comprobar el panel de pendientes
  STRIPE_SECRET_KEY: 'sk_test_ENFOQUE_PRUEBA',
  // habilita /api/test/borrar-espejo y /api/test/devolver-espejo (pruebas de UI)
  MATRIZ_TEST: '1'
}, 'server')
await sleep(1400)

const hijo = spawn('node', ['scripts/ui-nueva.mjs'], {
  cwd: ROOT,
  env: { ...process.env, BASE_URL: `http://localhost:${PORT}`, UI_CLAVE: process.env.UI_CLAVE || 'prueba123' },
  stdio: 'inherit'
})
const code = await new Promise((r) => hijo.on('exit', r))
for (const h of hijos) h.kill()
console.log(code === 0 ? 'UI OK' : `UI FAIL (exit ${code})`)
process.exit(code)
