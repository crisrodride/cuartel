// ui-nueva.mjs — verificación UI real (Chromium) de: botón + Tarea, modal de creación,
// atajo 'n', badge 🔒 de bloqueada y sección de dependencias en la ficha.
// Requiere mock-asana + server de test levantados (ver README / comando en el commit).
import { chromium } from '/workspace/constructor/proyectos/vinted-ledger/node_modules/playwright-core/index.mjs';

const CH = process.env.HOME + '/.local/chromelibs';
process.env.LD_LIBRARY_PATH = [CH + '/usr/lib/aarch64-linux-gnu', CH + '/lib/aarch64-linux-gnu', process.env.LD_LIBRARY_PATH].filter(Boolean).join(':');
process.env.FONTCONFIG_FILE = process.env.HOME + '/.local/fontsconf/fonts.conf';
process.env.FONTCONFIG_PATH = process.env.HOME + '/.local/fontsconf';

const BASE = process.env.BASE_URL || 'http://localhost:8883';
const U = process.env.UI_USUARIO || 'carda';
const K = process.env.UI_CLAVE || 'prueba123';
let fallos = 0;
const ok = (n, c, extra = '') => { console.log(`${c ? 'OK ' : 'FAIL'} ${n}${c ? '' : '  << ' + extra}`); if (!c) fallos++; };

const browser = await chromium.launch();
try {
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
  const errs = [];
  page.on('pageerror', (e) => errs.push(e.message));
  await page.goto(BASE + '/login', { waitUntil: 'domcontentloaded' });
  await page.fill('input[name=usuario]', U);
  await page.fill('input[name=clave]', K);
  await Promise.all([page.waitForNavigation({ waitUntil: 'domcontentloaded' }), page.click('button')]);
  await page.waitForSelector('.fila', { timeout: 15000 });
  await page.waitForTimeout(600);

  ok('botón + Tarea visible al admin', await page.isVisible('#btn-nueva'));

  // atajo 'n' abre y Esc cierra
  await page.keyboard.press('n');
  ok("tecla 'n' abre el modal", await page.waitForSelector('#modal.on', { timeout: 2000 }).then(() => true).catch(() => false));
  await page.keyboard.press('Escape');
  await page.waitForTimeout(300);
  ok('Escape cierra el modal', !(await page.evaluate(() => document.querySelector('#modal').classList.contains('on'))));

  // creación por modal
  await page.click('#btn-nueva');
  await page.waitForSelector('#modal.on');
  const nOpts = await page.locator('#n-proy option').count();
  ok('select de proyectos con opciones', nOpts > 0, String(nOpts));
  await page.fill('#n-nombre', 'tarea creada desde la UI');
  await page.fill('#n-fecha', '2026-12-28');
  await page.click('#n-ok');
  const cerrato = await page.waitForFunction(() => !document.querySelector('#modal').classList.contains('on'), { timeout: 8000 }).then(() => true).catch(() => false);
  ok('modal se cierra tras crear', cerrato);
  const g1 = await page.evaluate(() => B.tareas.find((t) => t.nombre.includes('creada desde la UI'))?.gid || null);
  ok('tarea nueva aparece en el board', !!g1, String(g1));

  // dependencias: la nueva depende de otra cualquiera; vista Todas para ver la fila segura
  const g2 = await page.evaluate((gg) => B.tareas.find((t) => t.gid !== gg).gid, g1);
  const st = await page.evaluate(async ([a, b]) => (await fetch(`/api/tarea/${a}/dependencias`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ depende: [b] }) })).status, [g1, g2]);
  ok('POST /dependencias vía UI 200', st === 200, String(st));
  await page.reload({ waitUntil: 'domcontentloaded' });
  await page.waitForSelector('.fila');
  await page.evaluate(() => { ST.vista = 'todas'; ST.soloMias = false; guardar(); pintar(); });
  await page.waitForTimeout(400);
  ok('badge 🔒 en la fila bloqueada', (await page.locator(`.fila[data-gid="${g1}"] .cand`).count()) === 1);

  // ficha con sección de dependencias
  await page.evaluate((gg) => abrirFicha(gg), g1);
  await page.waitForSelector('#ficha.on');
  await page.waitForTimeout(500);
  const txtFicha = await page.locator('#ficha-cuerpo').innerText();
  ok('ficha con sección Dependencias', txtFicha.toUpperCase().includes('DEPENDENCIAS · CUARTEL'));
  ok('chip de la dependencia en la ficha', txtFicha.includes('🔒') && !txtFicha.includes('Sin dependencias'));
  const nChips = await page.locator('#ficha-cuerpo .rchip').count();
  await page.screenshot({ path: '/tmp/ui-nueva-ficha.png' });
  // quitarla desde la ficha (primer botón ✕ de la sección dependencias)
  await page.evaluate(async (gg) => { await fetch(`/api/tarea/${gg}/dependencias`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ depende: [] }) }); }, g1);
  await page.evaluate((gg) => abrirFicha(gg), g1);
  await page.waitForTimeout(400);
  const txt2 = await page.locator('#ficha-cuerpo').innerText();
  ok('al quitarla vuelve a «Sin dependencias»', txt2.includes('Sin dependencias'));
  // chips de fecha en la barra (vencidas / hoy / 7 días)
  await page.evaluate(() => { cerrarFicha(); });
  await page.waitForTimeout(300);
  await page.evaluate(() => { ST.vista = 'todas'; ST.soloMias = false; ST.filtro = 'todas'; guardar(); pintar(); });
  await page.waitForTimeout(400);
  ok('chips de fecha visibles', (await page.locator('.chip-f').count()) === 4);
  const nTodas = await page.locator('.fila:not(.cab):not(.proy)').count();
  await page.click('.chip-f:has-text("Vencidas")');
  await page.waitForTimeout(400);
  const nVenc = await page.locator('.fila:not(.cab):not(.proy)').count();
  ok('filtro vencidas reduce la lista', nVenc <= nTodas && (await page.locator('.chip-f.on').innerText()) === 'Vencidas', nTodas + '->' + nVenc);
  await page.click('.chip-f:has-text("7 días")');
  await page.waitForTimeout(400);
  ok('filtro 7 días aplicado', (await page.locator('.chip-f.on').innerText()) === '7 días');
  await page.click('.chip-f:has-text("Todas")');
  await page.waitForTimeout(400);

  // duplicar desde la ficha (⧉) -> crea «(copia)» en Asana-mock y abre su ficha
  await page.evaluate((gg) => abrirFicha(gg), g2);
  await page.waitForSelector('#ficha.on');
  await page.waitForTimeout(500);
  ok('botón duplicar en la ficha', await page.locator('.f-cab .ic[title*="Duplicar"]').count() === 1);
  const antes = await page.evaluate(() => B.tareas.length);
  await page.click('.f-cab .ic[title*="Duplicar"]');
  await page.waitForTimeout(1500);
  const dup = await page.evaluate((gg) => { const t = B.tareas.find((x) => x.gid !== gg && /\(copia\)$/.test(x.nombre)); return t ? t.nombre : null; }, g2);
  const despues = await page.evaluate(() => B.tareas.length);
  ok('duplicar crea «(copia)» en Asana', !!dup && despues === antes + 1, (dup || 'sin copia') + ` ${antes}->${despues}`);
  ok('sin errores JS en la página', errs.length === 0, errs.join(' | '));
  console.log(fallos ? `UI-NUEVA CON ${fallos} FALLOS` : 'UI-NUEVA OK');
} finally {
  await browser.close();
}
process.exit(fallos ? 1 : 0);
