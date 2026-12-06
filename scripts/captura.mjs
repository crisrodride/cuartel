// captura.mjs — foto real de la UI con Chromium headless. node scripts/captura.mjs [salida] [js-extra]
// Auto-configura sysroot de libs + fontconfig (sin sudo). Requiere sesión válida de Cuartel.
import { chromium } from '/workspace/constructor/proyectos/vinted-ledger/node_modules/playwright-core/index.mjs';

const CH = process.env.HOME + '/.local/chromelibs';
process.env.LD_LIBRARY_PATH = [CH + '/usr/lib/aarch64-linux-gnu', CH + '/lib/aarch64-linux-gnu', process.env.LD_LIBRARY_PATH].filter(Boolean).join(':');
process.env.FONTCONFIG_FILE = process.env.HOME + '/.local/fontsconf/fonts.conf';
process.env.FONTCONFIG_PATH = process.env.HOME + '/.local/fontsconf';
if (!process.env.FOTO_CLAVE) { try { process.env.FOTO_CLAVE = (await import('node:fs')).readFileSync(new URL('../data/auth.txt', import.meta.url), 'utf8').trim().split(':').slice(1).join(':'); } catch {} }

const SALIDA = process.argv[2] || '/tmp/captura.png';
const EXTRA = process.argv[3] || '';
const BASE = process.env.BASE_URL || 'http://localhost:8878';
const U = process.env.FOTO_USUARIO || 'carda';
const K = process.env.FOTO_CLAVE || '';

const browser = await chromium.launch();
try {
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
  const errs = [];
  page.on('pageerror', (e) => errs.push(e.message));
  await page.goto(BASE + '/login', { waitUntil: 'domcontentloaded' });
  await page.fill('input[name=usuario]', U);
  await page.fill('input[name=clave]', K);
  await Promise.all([page.waitForNavigation({ waitUntil: 'domcontentloaded' }), page.click('button')]);
  await page.waitForSelector('.fila, .cal-dia, .vacio-txt', { timeout: 15000 });
  await page.waitForTimeout(700);
  if (EXTRA) { await page.evaluate(EXTRA); await page.waitForTimeout(500); }
  await page.screenshot({ path: SALIDA });
  console.log('captura:', SALIDA, errs.length ? 'ERRORES: ' + errs.join(' | ') : '');
} finally {
  await browser.close();
}
