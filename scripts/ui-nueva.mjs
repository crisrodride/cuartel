// ui-nueva.mjs — verificación UI real (Chromium) de: botón + Tarea, modal de creación,
// atajo 'n', badge 🔒 de bloqueada y sección de dependencias en la ficha.
// Requiere mock-asana + server de test levantados (ver README / comando en el commit).
// playwright-core se busca en varios sitios: en el DGX vive en /workspace, en el portátil
// en ~/Proyectos. La primera ruta que exista gana; PW_PATH la fuerza desde fuera.
import { existsSync } from 'node:fs';
const PW_CANDIDATOS = [
  process.env.PW_PATH,
  '/workspace/constructor/proyectos/vinted-ledger/node_modules/playwright-core/index.mjs',
  process.env.HOME + '/Proyectos/clinicas/node_modules/playwright-core/index.mjs',
  process.env.HOME + '/Proyectos/vinted-ledger/node_modules/playwright-core/index.mjs',
].filter(Boolean);
const pw = PW_CANDIDATOS.find((p) => existsSync(p));
if (!pw) throw new Error('no hay playwright-core; define PW_PATH=/ruta/al/playwright-core/index.mjs');
const { chromium } = await import(pw);

const CH = process.env.HOME + '/.local/chromelibs';
if (existsSync(CH)) {
  process.env.LD_LIBRARY_PATH = [CH + '/usr/lib/aarch64-linux-gnu', CH + '/lib/aarch64-linux-gnu', process.env.LD_LIBRARY_PATH].filter(Boolean).join(':');
  process.env.FONTCONFIG_FILE = process.env.HOME + '/.local/fontsconf/fonts.conf';
  process.env.FONTCONFIG_PATH = process.env.HOME + '/.local/fontsconf';
}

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
  ok('panel por defecto: la Matriz integrada', await page.evaluate(() => ST.vista === 'matriz'));
  ok('Matriz lista: tira de flujo (4 estados + decidir) bajo los cuadrantes', (await page.locator('.tira .kcol').count()) === 5);
  // el botón de vistas se ve desde el principio, sin necesidad de haber guardado ninguna
  ok('botón Vistas visible sin vistas guardadas', await page.isVisible('#barra .vista-env button'));
  await page.click('#barra .vista-env button');
  await page.waitForTimeout(250);
  ok('menú de vistas abre con explicación de vacío', await page.isVisible('#vista-pop.on') && ((await page.textContent('#vista-pop')) || '').includes('Sin vistas guardadas'));
  await page.keyboard.press('Escape');
  await page.waitForTimeout(250);

  // contenedor de tareas estilo Asana: ancho, sin caja
  {
    const est = await page.evaluate(() => {
      const m = document.querySelector('main');
      const tb = document.querySelector('.tabla');
      const cs = getComputedStyle(tb);
      const f = document.querySelector('.fila');
      return { ancho: m.getBoundingClientRect().width, borde: cs.borderTopWidth, radio: cs.borderTopLeftRadius, alto: getComputedStyle(f).minHeight };
    });
    ok('lista: main más ancho que 1180', est.ancho > 1180, 'ancho=' + est.ancho);
    ok('lista: .tabla sin borde ni esquinas (plana estilo Asana)', est.borde === '0px' && est.radio === '0px', JSON.stringify(est));
    ok('lista: fila más alta (50px)', parseFloat(est.alto) >= 50, 'alto=' + est.alto);
  }

  // el campo de alta visible bajo las pestañas: existe, está vacío y recibe el foco con 'n'
  ok('campo de alta visible bajo las pestañas', await page.isVisible('#nuevo-fijo'));
  await page.keyboard.press('n');
  ok("tecla 'n' enfoca el campo de alta", await page.waitForFunction(() => document.activeElement?.id === 'nf-in', null, { timeout: 2000 }).then(() => true).catch(() => false));
  await page.keyboard.press('Escape');
  await page.waitForTimeout(100);

  // 'n' ahora enfoca el campo fijo (arriba). El modal completo se abre con «+ Tarea» o con la
  // tecla 'm': así el atajo de siempre no desaparece del todo.
  await page.evaluate(() => { const i = document.querySelector('#nf-in'); i.blur(); });
  await page.waitForTimeout(50);
  await page.keyboard.press('m');
  await page.waitForTimeout(150);
  ok("tecla 'm' abre el modal de nueva tarea", await page.waitForSelector('#modal.on', { timeout: 2000 }).then(() => true).catch(() => false));
  // el foco del modal llega con un retardo (60ms); hay que dejarlo llegar y luego dejar que
  // sueltaFoco lo devuelva, o el Escape se lo come el input y N no abre nada
  await page.waitForFunction(() => document.activeElement?.id === 'n-nombre', null, { timeout: 2000 }).catch(() => {});
  await page.keyboard.press('Escape');
  await page.waitForFunction(() => !document.querySelector('#modal').classList.contains('on'), null, { timeout: 3000 }).catch(() => {});
  await page.waitForFunction(() => document.activeElement?.id !== 'n-nombre', null, { timeout: 3000 }).catch(() => {});
  ok('Escape cierra el modal', await page.evaluate(() => !document.querySelector('#modal').classList.contains('on')));
  await page.keyboard.press('N');
  ok('Shift+n enfoca el campo fijo (no abre otra barra)', await page.waitForFunction(() => document.activeElement?.id === 'nf-in', null, { timeout: 2000 }).then(() => true).catch(() => false));
  await page.keyboard.press('Escape');
  await page.waitForTimeout(200);
  ok('Escape sale del campo sin crear nada', await page.evaluate(() => document.querySelector('#nf-in').value === '' && document.activeElement?.id !== 'nf-in'));

  // creación por el campo fijo (antes la barra Shift+n), texto con fecha natural
  await page.keyboard.press('N');
  await page.waitForFunction(() => document.activeElement?.id === 'nf-in', null, { timeout: 2000 });
  const manianaQ = await page.evaluate(() => new Date(Date.now() + 864e5).toLocaleDateString('en-CA', { timeZone: 'Europe/Madrid' }));
  await page.fill('#nf-in', 'Llamar al banco mañana');
  await page.keyboard.press('Enter');
  const qa = await page.waitForFunction(() => B.tareas.some((t) => t.nombre === 'Llamar al banco' && t.due), null, { timeout: 10000 }).then(() => true).catch(() => false);
  const gQ = await page.evaluate(() => B.tareas.find((t) => t.nombre === 'Llamar al banco')?.gid || null);
  ok('campo fijo: crea al pulsar Enter', qa, String(gQ));
  ok('campo fijo: quita la fecha del título y la pone en due', await page.evaluate((mm) => B.tareas.find((t) => t.nombre === 'Llamar al banco')?.due === mm, manianaQ));
  ok('campo fijo: se queda limpio para encadenar', await page.evaluate(() => document.querySelector('#nf-in').value === ''));
  // mientras se escribe, avisa de la fecha detectada y de cómo quedará el título
  await page.fill('#nf-in', 'Pagar la luz pasado');
  await page.waitForTimeout(150);
  const hintQ = await page.textContent('#nf-hint');
  ok('campo fijo: hint con la fecha detectada y el título limpio', /📅/.test(hintQ) && hintQ.includes('Pagar la luz'), String(hintQ));

  // el proyecto se sigue eligiendo por filtro (pestaña de proyecto) o por el último usado
  await page.keyboard.press('N');
  await page.waitForFunction(() => document.activeElement?.id === 'nf-in', null, { timeout: 2000 });
  await page.fill('#nf-in', 'Tarea en proyecto elegido');
  await page.evaluate(() => {
    window.__proyQ = ST.ultProy || (B.proyectos || [])[0]?.nombre;
  });
  const proyQ = await page.evaluate(() => window.__proyQ);
  await page.keyboard.press('Enter');
  const qOk = await page.waitForFunction((mm) => B.tareas.some((t) => t.nombre === 'Tarea en proyecto elegido' && t.proyecto === mm), proyQ, { timeout: 10000 }).then(() => true).catch(() => false);
  ok('campo fijo: crea en el último proyecto usado', qOk, proyQ);
  await page.waitForTimeout(300);
  const ultQ = await page.evaluate(() => ST.ultProy === window.__proyQ);
  ok('campo fijo: recuerda el proyecto para la próxima', ultQ);
  await page.keyboard.press('Escape');
  await page.waitForTimeout(150);

  // arranca con lo que haya en el buscador: no se escribe dos veces
  await page.evaluate(() => { ST.q = 'buscar y crear'; guardar(); pintar(); });
  await page.waitForTimeout(150);
  await page.keyboard.press('N');
  await page.waitForFunction(() => document.activeElement?.id === 'nf-in', null, { timeout: 2000 });
  const prefill = await page.inputValue('#nf-in');
  ok('campo fijo: arranca con el texto del buscador', prefill === 'buscar y crear', prefill);
  await page.fill('#nf-in', 'Tarea del buscador');
  await page.keyboard.press('Enter');
  const pb = await page.waitForFunction(() => B.tareas.some((t) => t.nombre === 'Tarea del buscador'), null, { timeout: 10000 }).then(() => true).catch(() => false);
  ok('campo fijo: crea la tarea del buscador', pb);
  await page.keyboard.press('Escape');
  await page.waitForTimeout(150);
  // el modal de nueva tarea también arranca con el texto del buscador
  await page.evaluate(() => abrirNueva());
  await page.waitForSelector('#modal.on', { timeout: 2000 });
  ok('modal: arranca con el texto del buscador', (await page.inputValue('#n-nombre')) === 'buscar y crear');
  await page.keyboard.press('Escape');
  await page.waitForFunction(() => !document.querySelector('#modal').classList.contains('on'), null, { timeout: 3000 }).catch(() => {});
  await page.evaluate(() => { ST.q = ''; guardar(); pintar(); });

  // creación por el campo fijo (donde está la lista): fecha natural al due_on, hint mientras se
  // escribe, y el mismo título dos veces no duplica (doble clic / doble Enter)
  ok('campo fijo: se queda con el último proyecto usado', await page.evaluate(() => document.querySelector('#nuevo-fijo') && ST.ultProy));
  // el modal acaba de cerrarse; el foco tiene que estar en el campo de alta, no en el input
  // invisible del modal (ese fallo se colaba antes: el Enter se lo comía el modal)
  await page.waitForFunction(() => document.activeElement?.id === 'nf-in' || document.activeElement === document.body, null, { timeout: 2000 }).catch(() => {});
  await page.click('#nf-in');
  await page.fill('#nf-in', 'Pagar el alquiler pasado');
  await page.waitForTimeout(200);
  const hintNf = await page.textContent('#nf-hint');
  ok('campo fijo: hint con fecha detectada y título limpio', /📅/.test(hintNf) && hintNf.includes('Pagar el alquiler'), String(hintNf));
  await page.keyboard.press('Enter');
  // wait for the input to clear (indicating the creation completed and cargar() ran)
  await page.waitForFunction(() => document.querySelector('#nf-in').value === '', null, { timeout: 12000 }).catch(() => {});
  const pasaNf = await page.evaluate(() => new Date(Date.now() + 2 * 864e5).toLocaleDateString('en-CA', { timeZone: 'Europe/Madrid' }));
  const nfOk = await page.waitForFunction((mm) => B.tareas.some((t) => t.nombre === 'Pagar el alquiler' && t.due === mm), pasaNf, { timeout: 10000 }).then(() => true).catch(() => false);
  const gNf = await page.evaluate(() => B.tareas.find((t) => t.nombre === 'Pagar el alquiler')?.gid || null);
  if (!nfOk) console.log('DIAG nf:', await page.evaluate(() => JSON.stringify({ active: document.activeElement?.id, val: document.querySelector('#nf-in').value, toast: document.querySelector('#toast')?.textContent })));
  ok('campo fijo: crea con Enter y pone la fecha en due', nfOk, String(gNf));
  ok('campo fijo: se limpia para encadenar', await page.evaluate(() => document.querySelector('#nf-in').value === ''));
  await page.fill('#nf-in', 'Pagar el alquiler');
  await page.keyboard.press('Enter');
  // wait for dedup response (input clears after cargar())
  await page.waitForFunction(() => document.querySelector('#nf-in').value === '', null, { timeout: 12000 }).catch(() => {});
  const nfDup = await page.waitForFunction(() => {
    const n = B.tareas.filter((t) => t.nombre === 'Pagar el alquiler').length;
    return n === 1;
  }, null, { timeout: 10000 }).then(() => true).catch(() => false);
  const nDup = await page.evaluate(() => B.tareas.filter((t) => t.nombre === 'Pagar el alquiler').length);
  ok('campo fijo: título repetido no duplica', nfDup, String(nDup));

  // creación por modal completo (el botón «+ Tarea» abre el modal, no la rápida)
  await page.evaluate(() => cerrarQadd());
  await page.click('#btn-nueva');
  await page.waitForSelector('#modal.on');
  const nOpts = await page.locator('#n-proy option').count();
  ok('select de proyectos con opciones', nOpts > 0, String(nOpts));
  const pre = await page.evaluate(() => ({ sel: document.querySelector('#n-proy').value, ult: ST.ultProy }));
  ok('modal precarga el último proyecto usado', !!pre.ult && pre.sel === pre.ult, JSON.stringify(pre));
  await page.fill('#n-nombre', 'tarea creada desde la UI');
  await page.fill('#n-fecha', '2026-12-28');
  await page.click('#n-ok');
  const cerrato = await page.waitForFunction(() => !document.querySelector('#modal').classList.contains('on'), { timeout: 8000 }).then(() => true).catch(() => false);
  ok('modal se cierra tras crear', cerrato);
  const creaOk = await page.waitForFunction(() => B.tareas.some((t) => t.nombre.includes('creada desde la UI')), null, { timeout: 10000 }).then(() => true).catch(() => false);
  const g1 = await page.evaluate(() => B.tareas.find((t) => t.nombre.includes('creada desde la UI'))?.gid || null);
  ok('tarea nueva aparece en el board', creaOk, String(g1));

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
  ok('ficha con sección Dependencias', txtFicha.toUpperCase().includes('DEPENDENCIAS · ENFOQUE'));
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
  ok('chips de fecha visibles', (await page.locator('#barra .chips .chip-f').count()) === 4);
  const nTodas = await page.locator('.fila:not(.cab):not(.proy)').count();
  await page.click('#barra .chips .chip-f:has-text("Vencidas")');
  await page.waitForTimeout(400);
  const nVenc = await page.locator('.fila:not(.cab):not(.proy)').count();
  ok('filtro vencidas reduce la lista', nVenc <= nTodas && (await page.locator('.chip-f.on').innerText()) === 'Vencidas', nTodas + '->' + nVenc);
  await page.click('#barra .chips .chip-f:has-text("7 días")');
  await page.waitForTimeout(400);
  ok('filtro 7 días aplicado', (await page.locator('.chip-f.on').innerText()) === '7 días');
  await page.click('#barra .chips .chip-f:has-text("Todas")');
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
  // duplicar con subtareas: pregunta y, si se aceptan, las copia a la nueva
  const nomG2 = await page.evaluate((gg) => B.tareas.find((t) => t.gid === gg)?.nombre, g2);
  await page.evaluate(async (gg) => {
    await fetch(`/api/tarea/${gg}/subtarea`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ nombre: 'sub de prueba' }) });
    await syncConIndicador(); // la sync del servidor va en diferido: sin esperar, el espejo sigue con el contador viejo
  }, g2);
  await page.waitForFunction((gg) => (B.tareas.find((t) => t.gid === gg) || {}).num_subtasks >= 1, g2, { timeout: 5000 });
  // abrir la ficha con la subtarea ya puesta y duplicar aceptando el diálogo
  await page.evaluate((gg) => abrirFicha(gg), g2);
  await page.waitForSelector('#ficha.on');
  await page.waitForTimeout(400);
  page.once('dialog', (dlg) => dlg.accept());
  await page.click('.f-cab .ic[title*="Duplicar"]');
  await page.waitForTimeout(2500);
  // la copia queda abierta (duplicarFicha hace abrirFicha(r.gid)): su detalle consulta a
  // Asana-mock, la fuente de verdad; el contador del espejo puede ir por detrás
  const copiaSubs = await page.evaluate(async () => {
    const d = await (await fetch(`/api/tarea/${FICHA}/detalle`)).json();
    return (d.subtasks || []).filter((s) => !s.completed).length;
  });
  ok('duplicar copia las subtareas cuando se aceptan', copiaSubs >= 1, 'subtasks de la copia: ' + copiaSubs);

  // mover de proyecto desde la ficha: la miga tiene un selector (admin) y POST /proyecto lo aplica
  await page.evaluate((gg) => abrirFicha(gg), g2);
  await page.waitForSelector('#ficha.on .f-proy-mov');
  const movOpts = await page.evaluate(() => [...document.querySelectorAll('#ficha-cuerpo .f-proy-mov option')].map((o) => o.value));
  ok('ficha ofrece mover de proyecto (selector en la miga)', movOpts.length >= 2, String(movOpts.length));
  const movSt = await page.evaluate(async (gg) => {
    const otro = [...document.querySelectorAll('#ficha-cuerpo .f-proy-mov option')].map((o) => o.value).find((n) => n !== (B.tareas.find((t) => t.gid === gg) || {}).proyecto);
    return await fetch(`/api/tarea/${gg}/proyecto`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ proyecto: otro }) }).then(async (r) => ({ status: r.status, json: await r.json(), otro }));
  }, g2);
  ok('POST /proyecto 200 y cambio real', movSt.status === 200 && movSt.json.cambio === true, JSON.stringify(movSt));
  await page.waitForFunction((gg) => (B.tareas.find((t) => t.gid === gg) || {}).proyecto !== undefined, g2, { timeout: 8000 }).catch(() => {});
  const proyFinal = await page.evaluate(async (gg) => { const d = await (await fetch(`/api/tarea/${gg}/detalle`)).json(); return d.tarea.proyecto; }, g2);
  ok('la tarea queda en el proyecto nuevo', proyFinal === movSt.otro, `espejo=${proyFinal} esperado=${movSt.otro}`);

  await page.evaluate(() => cerrarFicha());
  // ---- plantillas: menú, creación con subtareas y fecha escalonada ----
  await page.evaluate(() => { cerrarFicha(); });
  await page.waitForTimeout(300);
  // el data dir de test puede venir sin config.json: sembramos plantillas por la API real
  await page.evaluate(() => fetch('/api/plantillas', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ plantillas: [
    { nombre: 'Alta de alquiler', proyecto: 'Rentals', dias: 2, subtareas: ['Contraseña', 'Fotocopias', 'Inventario', 'Fianza'] },
    { nombre: 'Cierre contable', proyecto: 'Rentals', dias: 5, subtareas: ['Bancos', 'Facturas'] },
  ] }) }));
  await page.reload({ waitUntil: 'domcontentloaded' });
  await page.waitForSelector('.fila', { timeout: 15000 });
  ok('botón Plantilla visible al admin', await page.isVisible('#btn-plant'));
  await page.click('#btn-plant');
  await page.waitForSelector('#plant-menu.on', { timeout: 2000 });
  const nItems = await page.locator('#plant-menu .p-item').count();
  ok('menú de plantillas con opciones', nItems >= 2, String(nItems));
  const antesP = await page.evaluate(() => B.tareas.length);
  // el título ya no se pide con prompt() del navegador: se escribe en el modal de la app
  await page.click('#plant-menu .p-item >> nth=0');
  await page.waitForSelector('.nota-caja', { timeout: 2000 });
  await page.fill('.nota-in', 'Alta UI desde plantilla');
  await page.click('.nota-pie [data-si]');
  await page.waitForTimeout(2000);
  const creadoP = await page.evaluate(() => B.tareas.find((t) => t.nombre === 'Alta UI desde plantilla') || null);
  ok('plantilla crea tarea con el título del diálogo', !!creadoP, creadoP ? '' : 'no aparece en el board');
  ok('plantilla crea sus subtareas', !!creadoP && creadoP.num_subtasks >= 4, creadoP ? 'subs=' + creadoP.num_subtasks : '-');
  ok('plantilla escalona la fecha (+N días)', !!creadoP && !!creadoP.due && creadoP.due >= new Date().toLocaleDateString('en-CA', { timeZone: 'Europe/Madrid' }), creadoP ? String(creadoP.due) : '-');
  ok('menú de plantillas se cierra tras usar', !(await page.evaluate(() => document.querySelector('#plant-menu').classList.contains('on'))));
  // ---- vista Resumen ----
  await page.click('#pest button:has-text("Resumen")');
  await page.waitForTimeout(500);
  ok('Resumen: 5 tarjetas', (await page.locator('.res-card').count()) === 5);
  ok('Resumen: barras de 14 días', (await page.locator('.barras .col').count()) === 14);
  ok('Resumen: día sin trabajo no pinta barra', (await page.locator('.barras .col.zero .bar').count()) === 0);
  ok('Resumen: tarjeta «Qué toca hoy» con vencidas o de hoy', /vencida|hoy|Nada para hoy/.test((await page.textContent('.res-card:nth-child(2) .res-cuerpo')) || ''));
  await page.screenshot({ path: '/tmp/ui-res.png' });
  // «Vencidas por proyecto»: cada fila filtra por ese proyecto, no por una búsqueda con su nombre
  const hayVen = await page.evaluate(() => B.tareas.some((t) => t.vencida));
  if (hayVen) {
    await page.locator('.res-card:nth-child(3) .res-row').first().click();
    await page.waitForTimeout(500);
    ok('Resumen: vencidas por proyecto filtra por proyecto', await page.evaluate(() => ST.vista === 'todas' && !!FILT.proy), await page.evaluate(() => ST.vista + '|' + FILT.proy));
    ok('Resumen: el filtro puesto se ve en la barra', (await page.locator('#barra .chip-quit').count()) >= 1, 'chips=' + (await page.locator('#barra .chip-quit').count()));
    ok('Resumen: la búsqueda se queda vacía', await page.evaluate(() => ST.q === ''), JSON.stringify(await page.evaluate(() => ST.q)));
    await page.evaluate(() => { limpiarFiltros(); pintar(); });
    await page.click('#pest button:has-text("Resumen")');
    await page.waitForTimeout(400);
    // el botón de filtros tiene que estar también en el Resumen: los chips se veían allí
    // pero no había con qué ponerlos ni quitarlos salvo «Limpiar todo».
    ok('Resumen: el botón de filtros está en la barra', (await page.locator('#barra .filt-env button').count()) === 1, 'bots=' + (await page.locator('#barra .filt-env button').count()));
    await page.click('#barra .filt-env button');
    await page.waitForTimeout(300);
    ok('Resumen: el panel de filtros abre', await page.isVisible('#filt-pop.on'));
    await page.fill('#filt-pop input[list="fp-resp-list"]', 'Nadie con este nombre');
    await page.waitForTimeout(400);
    ok('Resumen: escribir en el panel pone el filtro', await page.evaluate(() => FILT.resp === 'Nadie con este nombre'), await page.evaluate(() => FILT.resp));
    ok('Resumen: el chip del panel se ve en la barra', /Responsable/.test((await page.textContent('#barra')) || ''), (await page.textContent('#barra'))?.slice(0, 100));
    // el panel sigue abierto y el foco se queda donde se escribe: la barra se repinta entera
    // pero el panel no, porque si no se perdería lo que se está tecleando.
    ok('Resumen: el panel no se cierra al escribir', await page.isVisible('#filt-pop.on'));
    ok('Resumen: el foco se queda en el campo del panel', await page.evaluate(() => document.activeElement?.getAttribute('list') === 'fp-resp-list'));
    // con ese filtro no queda nada: el mensaje tiene que decir qué se está filtrando, en el
    // mismo lenguaje que los chips (el rango de fechas se nombra igual, no «Desde: X»).
    await page.click('#pest button:has-text("Mis tareas")');
    await page.waitForTimeout(500);
    const txtSin = (await page.textContent('#tabla')) || '';
    ok('Sin resultados: dice qué se filtra, no un «Nada por aquí» mudo', txtSin.includes('Sin resultados') && txtSin.includes('Nadie con este nombre'), txtSin.slice(0, 120));
    ok('Sin resultados: el rango de fechas se nombra como en el chip', !/Desde: /.test(txtSin), txtSin.slice(0, 120));
    await page.evaluate(() => { limpiarFiltros(); pintar(); });
    await page.click('#pest button:has-text("Resumen")');
    await page.waitForTimeout(400);
  }
  await page.click('#pest button:has-text("Mis tareas")');
  await page.waitForTimeout(400);
  ok('Resumen: vuelve a Mis tareas', await page.locator('.fila').count() > 0);
  // ---- pestaña Objetivos (KPIs manuales) ----
  await page.click('#pest button:has-text("Objetivos")');
  await page.waitForTimeout(600);
  ok('Objetivos: tarjetas con barra visibles', (await page.locator('.res-card.obj').count()) >= 6);
  ok('Objetivos: sin meta se dice qué falta (no un «0 %» mudo)', /sin meta|faltan|cubierto/.test((await page.textContent('.res-card.obj')) || ''));
  await page.locator('.res-card.obj .obj-edit input').first().fill('500000');
  await page.locator('.res-card.obj .obj-edit button').first().click();
  await page.waitForTimeout(1000);
  ok('Objetivos: guardar sube la barra al 50%', ((await page.locator('.obj-bar > div').first().getAttribute('style')) || '').includes('50%'));
  await page.fill('#ob-nombre', 'Prueba UI'); await page.fill('#ob-meta', '100');
  await page.click('.res-card button:has-text("crear")');
  await page.waitForTimeout(1000);
  ok('Objetivos: crear añade tarjeta', (await page.locator('.res-card.obj').count()) >= 7);
  await page.click('#pest button:has-text("Mis tareas")');
  await page.waitForTimeout(400);
  // ---- calendario mensual ----
  await page.click('#pest button:has-text("Calendario")');
  await page.waitForTimeout(500);
  ok('Calendario: pinta la rejilla', (await page.locator('.cal-rejilla .cal-dia').count()) >= 28);
  ok('Calendario: cabecera con los 7 días', (await page.locator('.cal-cab > div').count()) === 7);
  ok('Calendario: las tareas del mes salen como chips', (await page.locator('.cal-t').count()) > 0, 'chips=' + (await page.locator('.cal-t').count()));
  // los títulos reales del calendario son largos («Decide: ¿compramos el dominio vinted.solvex.works
  // con SSL anual?»). El chip tiene que dejar leer al menos dos líneas; si se queda en una sola
  // línea con puntos, el calendario sirve para ver cuántas cosas hay y no para saber cuáles.
  {
    const med = await page.evaluate(() => {
      const chips = [...document.querySelectorAll('.cal-t')].map((c) => {
        const cs = getComputedStyle(c);
        return {
          texto: c.textContent.trim(),
          clamp: cs.webkitLineClamp,
          display: cs.display,
          alto: c.getBoundingClientRect().height,
          altoLinea: parseFloat(cs.lineHeight) || parseFloat(cs.fontSize) * 1.3,
          scrollAlto: c.scrollHeight,
        };
      });
      return { n: chips.length, masLargas: chips.filter((c) => c.texto.length > 24).length, chips };
    });
    ok('Calendario: los títulos se cortan a 2 líneas, no a 1 con puntos', med.chips.every((c) => c.clamp === '2'), JSON.stringify(med.chips.slice(0, 3).map((c) => c.clamp)));
    ok('Calendario: el chip de título largo crece más de una línea',
      med.chips.some((c) => c.texto.length > 24 && c.alto > c.altoLinea * 1.4),
      JSON.stringify(med.chips.filter((c) => c.texto.length > 24).slice(0, 3)));
    ok('Calendario: hay títulos largos que medir en el mes', med.masLargas > 0, 'largos=' + med.masLargas);
  }
  // los días con más de 3 tareas se marcan y el «+N más» abre el detalle del día sin salir del calendario
  const hayCarga = await page.locator('.cal-dia.carga').count();
  const hayMas = await page.locator('.cal-mas').count();
  ok('Calendario: día cargado marcado o «+N más» clicable', hayCarga > 0 || hayMas > 0, `carga=${hayCarga} mas=${hayMas}`);
  if (hayMas) {
    await page.locator('.cal-mas').first().click();
    await page.waitForTimeout(500);
    ok('Calendario: «+N más» abre el detalle del día en la propia vista', await page.evaluate(() => ST.vista === 'cal' && !!CAL_DIA && CAL_DIA.slice(0, 7) === ST.calMes), await page.evaluate(() => ST.vista + '|' + CAL_DIA));
    ok('Calendario: el detalle lista las tareas del día', await page.locator('.cal-dia-det .cd-fila').count() > 0);
    ok('Calendario: el detalle no pisa la búsqueda', await page.evaluate(() => ST.q === ''), JSON.stringify(await page.evaluate(() => ST.q)));
    // la ✕ cierra el detalle y el calendario queda como estaba
    await page.locator('.cal-dia-det .cd-cab .bt').first().click();
    await page.waitForTimeout(300);
    ok('Calendario: la ✕ cierra el detalle del día', await page.evaluate(() => CAL_DIA === '' && !document.querySelector('.cal-dia-det')));
  }
  // navegar de mes y volver a hoy
  const mesAntes = await page.evaluate(() => ST.calMes);
  await page.click('.cal-nav button:has-text("›")');
  await page.waitForTimeout(400);
  ok('Calendario: «›» avanza de mes', (await page.evaluate(() => ST.calMes)) !== mesAntes, `${mesAntes} -> ${await page.evaluate(() => ST.calMes)}`);
  await page.click('.cal-nav button:has-text("‹")');
  await page.waitForTimeout(300);
  ok('Calendario: «‹» vuelve al mes anterior', (await page.evaluate(() => ST.calMes)) === mesAntes, await page.evaluate(() => ST.calMes));
  await page.click('.cal-nav button:has-text("Hoy")');
  await page.waitForTimeout(400);
  ok('Calendario: «Hoy» vuelve al mes actual', await page.evaluate(() => ST.calMes === hoyISO().slice(0, 7)), await page.evaluate(() => ST.calMes));
  await page.screenshot({ path: '/tmp/ui-cal.png' });
  await page.click('#pest button:has-text("Mis tareas")');
  await page.waitForTimeout(400);
  // ---- timeline / gantt ----
  await page.click('#pest button:has-text("Timeline")');
  await page.waitForTimeout(500);
  const filasTl = await page.locator('.tl-row:not(.tl-cab)').count();
  ok('Timeline: pinta filas con fecha', filasTl > 0, 'filas=' + filasTl);
  ok('Timeline: barra de hoy visible', await page.locator('.tl-hoy').count() > 0);
  // la etiqueta lleva el punto del proyecto; las vencidas se marcan para no tener que leer títulos
  ok('Timeline: etiqueta con el punto del proyecto', (await page.locator('.tl-lab .tl-proy').count()) === filasTl, 'proy=' + (await page.locator('.tl-lab .tl-proy').count()));
  const hayVenc = await page.evaluate(() => B.tareas.some((t) => t.vencida));
  if (hayVenc) ok('Timeline: las vencidas llevan marca roja', (await page.locator('.tl-lab .tl-venc').count()) > 0, 'marcas=' + (await page.locator('.tl-lab .tl-venc').count()));
  await page.screenshot({ path: '/tmp/ui-tl.png' });
  const t1 = page.locator('.tl-bar').first();
  const box = await t1.boundingBox();
  ok('Timeline: barras con ancho real', !!box && box.width >= 4, box ? 'w=' + Math.round(box.width) : 'sin barras');
  await page.click('#pest button:has-text("Mis tareas")');
  await page.waitForTimeout(400);
  ok('Timeline: vuelve a Mis tareas', await page.locator('.fila').count() > 0);
  // ---- modo tablero (dentro de la misma app) ----
  ok('toggle Lista/Tablero visible en Mis tareas', (await page.locator('.vto .vbt').count()) === 2);
  await page.click('.vto .vbt:has-text("Tablero")');
  await page.waitForTimeout(500);
  {
    const est = await page.evaluate(() => {
      const tb = document.querySelector('.tabla') || document.querySelector('.ktab');
      const cs = getComputedStyle(tb.closest('main') || document.body);
      const k = document.querySelector('.kcol');
      const kc = k ? getComputedStyle(k) : null;
      return { ancho: (document.querySelector('main') || document.body).getBoundingClientRect().width, kcolBg: kc ? kc.backgroundColor : null, kcolBorder: kc ? kc.borderTopWidth : null };
    });
    ok('tablero: columna sin caja (fondo transparente, sin borde)', est.kcolBg === 'rgba(0, 0, 0, 0)' && est.kcolBorder === '0px', JSON.stringify(est));
  }
  const ncols = await page.locator('.kcol').count();
  ok('Tablero: columnas por estado', ncols >= 4, 'cols=' + ncols);
  ok('Tablero: sin filas de lista', (await page.locator('.fila').count()) === 0);
  const ncards = await page.locator('.kcard').count();
  ok('Tablero: tarjetas con contenido', ncards > 0, 'cards=' + ncards);
  await page.screenshot({ path: '/tmp/ui-tablero.png' });
  await page.locator('.kcard .k-tit .t').first().click();
  await page.waitForTimeout(600);
  ok('Tablero: clic en tarjeta abre la ficha', !!(await page.evaluate(() => FICHA)));
  await page.keyboard.press('Escape');
  await page.waitForTimeout(300);
  await page.click('#pest button:has-text("Proyectos")');
  await page.waitForTimeout(400);
  ok('Tablero: también funciona en Proyectos', (await page.locator('.kcol').count()) >= 1 && (await page.locator('.kcol-cab').count()) === await page.evaluate(() => B.proyectos.length));
  await page.click('.vto .vbt:has-text("Lista")');
  await page.waitForTimeout(400);
  ok('Tablero: vuelve a lista', (await page.locator('.fila.proy').count()) > 0);
  ok('Proyectos: la fila tiene un «Ver tareas» clicable', (await page.locator('.fila.proy .ver-proy').count()) === await page.evaluate(() => B.proyectos.length));
  await page.locator('.fila.proy .ver-proy').first().click();
  await page.waitForTimeout(500);
  ok('Proyectos: «Ver tareas» filtra por proyecto, no por búsqueda', await page.evaluate(() => ST.vista === 'todas' && ST.agrupar === 'seccion' && !!FILT.proy && ST.q === ''), await page.evaluate(() => ST.vista + '/' + ST.agrupar + '/proy=' + FILT.proy + '/q=' + ST.q));
  ok('Proyectos: el filtro puesto se ve como chip en la barra', (await page.locator('#barra .chip-quit').count()) >= 1, 'chips=' + (await page.locator('#barra .chip-quit').count()));
  await page.evaluate(() => { limpiarFiltros(); ST.agrupar = 'fecha'; guardar(); pintar(); });
  await page.waitForTimeout(300);
  await page.click('#pest button:has-text("Mis tareas")');
  await page.waitForTimeout(400);
  // ---- Decide en tablero con botones de decisión en la tarjeta ----
  await page.click('#pest button:has-text("Decide")');
  await page.waitForTimeout(400);
  await page.click('.vto .vbt:has-text("Tablero")');
  await page.waitForTimeout(500);
  const decAntes = await page.locator('[data-col="Bloqueado por Cristian"] .kcard').count();
  ok('Decide tablero: tarjeta con Aprobar/Cambios/Rechazar', (await page.locator('.kcard .k-dec .bt').count()) === decAntes * 3 && decAntes > 0, 'cards=' + decAntes);
  await page.locator('.kcard .k-dec .bt.pri').first().click();
  await page.waitForTimeout(1500);
  const decDespues = await page.locator('[data-col="Bloqueado por Cristian"] .kcard').count();
  ok('Decide tablero: Aprobar retira la tarjeta', decDespues === decAntes - 1, decAntes + '→' + decDespues);
  await page.click('.vto .vbt:has-text("Lista")');
  await page.waitForTimeout(400);
  // ---- Decide en lista: búsqueda/filtros, selección en bloque y ficha ----
  {
    ok('Decide lista: filas con data-gid', (await page.locator('#tabla .fila.decide[data-gid]').count()) > 0);
    await page.evaluate(() => { ST.q = 'zzz-nada'; guardar(); pintar(); });
    await page.waitForTimeout(400);
    const txtDec = (await page.textContent('#tabla')) || '';
    ok('Decide lista: búsqueda vacía muestra «Sin resultados», no el mensaje mudo',
      txtDec.includes('Sin resultados') && txtDec.includes('zzz-nada') && !txtDec.includes('Nada esperando tu decisión'), txtDec.slice(0, 100));
    await page.click('#tabla button:has-text("Limpiar filtros")');
    await page.waitForTimeout(400);
    ok('Decide lista: «Limpiar filtros» vuelve a las filas', (await page.locator('#tabla .fila.decide[data-gid]').count()) > 0);
    // selección: primer clic marca, shift+clic marca el rango (la barra de selección aparece)
    const gids = await page.evaluate(() => [...document.querySelectorAll('#tabla .fila.decide')].map((f) => f.dataset.gid));
    if (gids.length >= 2) {
      await page.click(`#tabla .fila.decide[data-gid="${gids[0]}"]`);
      await page.waitForTimeout(150);
      await page.click(`#tabla .fila.decide[data-gid="${gids[1]}"]`, { modifiers: ['Shift'] });
      await page.waitForTimeout(250);
      const selN = await page.evaluate(() => document.querySelectorAll('#tabla .fila.decide.sel').length);
      ok('Decide lista: shift+clic selecciona en bloque', selN === 2, 'sel=' + selN);
      ok('Selección: la barra muestra el estado común', await page.isVisible('#selbar') && (await page.textContent('#selbar-est')).includes('—'));
      // +1d en lote (primero, con la selección intacta): suma un día sobre la fecha de cada seleccionada
      const antesSel = await page.evaluate((gg) => gg.map((g) => B.tareas.find((t) => t.gid === g)?.due || null), gids.slice(0, 2));
      await page.click('#selbar button:has-text("+1d")');
      await page.waitForTimeout(1800);
      const masSel = await page.evaluate(([gg, an]) => {
        const esp = (dd) => { if (!dd) return new Date(Date.now() + 864e5).toLocaleDateString('en-CA', { timeZone: 'Europe/Madrid' }); const b = new Date(dd + 'T12:00'); b.setDate(b.getDate() + 1); return b.toLocaleDateString('en-CA', { timeZone: 'Europe/Madrid' }); };
        return gg.every((g, i) => { const t = B.tareas.find((x) => x.gid === g); return t && t.due === esp(an[i]); });
      }, [gids.slice(0, 2), antesSel]);
      ok('Selección: +1d suma un día a cada seleccionada', masSel);
      // re-seleccionar y cambiar el estado a «En proceso»
      await page.click(`#tabla .fila.decide[data-gid="${gids[0]}"]`);
      await page.waitForTimeout(150);
      await page.click(`#tabla .fila.decide[data-gid="${gids[1]}"]`, { modifiers: ['Shift'] });
      await page.waitForTimeout(250);
      await page.selectOption('#selbar-est', 'En proceso');
      await page.waitForTimeout(1500);
      const estOk = await page.evaluate(() => B.tareas.filter((t) => t.estado === 'En proceso').length >= 1);
      ok('Selección: el estado se aplica a las seleccionadas', estOk);
      await page.keyboard.press('Escape');
      await page.waitForTimeout(200);
    } else ok('Decide lista: shift+clic selecciona en bloque', true, 'menos de 2 filas, se omite');
    // el título abre la ficha sin deseleccionar
    await page.click(`#tabla .fila.decide[data-gid="${gids[0]}"] .linkt`);
    const fichaAbre = await page.waitForSelector('#ficha.on', { timeout: 3000 }).then(() => true).catch(() => false);
    ok('Decide lista: el título abre la ficha', fichaAbre);
    await page.keyboard.press('Escape');
    await page.waitForTimeout(300);
  }
  // ---- arrastrar entre cuadrantes en el tablero de Matriz ----
  await page.click('#pest button:has-text("Matriz")');
  await page.waitForTimeout(400);
  await page.click('.vto .vbt:has-text("Tablero")');
  await page.waitForTimeout(600);
  const colsQ = ['Urgente e importante', 'Importante no urgente', 'Urgente no importante', 'No urgente, no importante'];
  let src = -1;
  for (let i = 0; i < 4; i++) if ((await page.locator(`.kcol[data-col="${colsQ[i]}"] .kcard`).count()) > 0) { src = i; break; }
  ok('Matriz tablero: tarjetas repartidas en cuadrantes', src >= 0, 'primera col con cartas=' + src);
  const tgt = src === 0 ? 3 : 0;
  const tit = (await page.locator(`.kcol[data-col="${colsQ[src]}"] .kcard .t`).first().textContent()).trim();
  await page.evaluate(([s, t]) => {
    const dt = new DataTransfer();
    const card = document.querySelector(`${s} .kcard`);
    card.dispatchEvent(new DragEvent('dragstart', { dataTransfer: dt, bubbles: true }));
    const body = document.querySelector(`${t} .kcol-body`);
    body.dispatchEvent(new DragEvent('dragover', { dataTransfer: dt, bubbles: true }));
    body.dispatchEvent(new DragEvent('drop', { dataTransfer: dt, bubbles: true }));
  }, [`[data-col="${colsQ[src]}"]`, `[data-col="${colsQ[tgt]}"]`]);
  await page.waitForTimeout(2500);
  const movida = await page.locator(`.kcol[data-col="${colsQ[tgt]}"] .kcard .t`, { hasText: tit }).count();
  ok('Matriz tablero: arrastrar mueve la tarea de cuadrante (Asana)', movida > 0, `«${tit.slice(0, 40)}» → ${colsQ[tgt]}`);
  // ---- Matriz integrada: el flujo (estados) y el Decide viven también dentro del panel ----
  ok('Matriz tablero: tira de flujo presente bajo los cuadrantes', (await page.locator('.tira .kcol').count()) === 5);
  {
    const d = await page.locator('.tira .kcol[data-col="decidir"] .kcard').count();
    const nbloq = await page.evaluate(() => B.bloqueados.length);
    const botones = await page.locator('.tira .kcol[data-col="decidir"] .k-dec .bt').count();
    ok('Matriz: columna Decidir con las tarjetas y botones de decisión', d === nbloq && botones === d * 3, `tarjetas=${d} bloqueados=${nbloq} botones=${botones}`);
  }
  {
    const tit2 = await page.locator('.tira .kcol[data-col="Sin empezar"] .kcard .t').first().textContent().catch(() => null);
    if (tit2) {
      const name = tit2.trim();
      await page.evaluate(() => {
        const dt = new DataTransfer();
        const card = document.querySelector('.tira .kcol[data-col="Sin empezar"] .kcard');
        card.dispatchEvent(new DragEvent('dragstart', { dataTransfer: dt, bubbles: true }));
        const body = document.querySelector('.tira .kcol[data-col="En proceso"] .kcol-body');
        body.dispatchEvent(new DragEvent('dragover', { dataTransfer: dt, bubbles: true }));
        body.dispatchEvent(new DragEvent('drop', { dataTransfer: dt, bubbles: true }));
      });
      await page.waitForTimeout(2500);
      const enProceso = await page.evaluate((n) => (B.tareas.find((x) => x.nombre === n) || {}).estado === 'En proceso', name);
      ok('Matriz: arrastrar en la tira a 🔥 En proceso cambia el estado (Asana)', enProceso, `«${name.slice(0, 40)}»`);
    } else ok('Matriz: arrastrar en la tira a 🔥 En proceso cambia el estado (Asana)', false, 'no hay pendientes en la tira');
  }
  // ---- mover de cuadrante desde la lista (sin arrastrar) ----
  await page.click('.vto .vbt:has-text("Lista")');
  await page.waitForTimeout(500);
  ok('Matriz lista: columna Mover presente', (await page.locator('#tabla .d-mover select').count()) > 0);
  {
    const gid = await page.evaluate(() => (B.matriz[1]?.tareas || [])[0]?.gid || null);
    if (gid) {
      await page.locator(`#tabla .fila[data-gid="${gid}"] .d-mover select`).first().selectOption('0');
      const mov = await page.waitForFunction((g) => (B.matriz[0]?.tareas || []).some((t) => t.gid === g), gid, { timeout: 12000 }).then(() => true).catch(() => false);
      ok('Matriz lista: mover a otro cuadrante mueve la tarea', mov, 'gid=' + gid);
    } else ok('Matriz lista: mover a otro cuadrante mueve la tarea', false, 'no hay tarea en cuadrante 1');
  }
  // ---- pestaña Formularios (admin) + formulario público ----
  await page.click('#pest button:has-text("Formularios")');
  await page.waitForTimeout(400);
  ok('Formularios: pestaña y creador visibles', await page.isVisible('#fo-tit') && await page.isVisible('#fo-proy'));
  await page.fill('#fo-tit', 'Incidencias UI'); await page.fill('#fo-proy', 'Rentals'); await page.fill('#fo-sec', 'En curso');
  await page.click('.form-nuevo button:has-text("Crear")');
  await page.waitForTimeout(1200);
  ok('Formularios: crear deja fila con /f/', (await page.locator('.fila.proy[data-slug="incidencias-ui"]').count()) > 0);
  const page2 = await browser.newPage();
  await page2.goto(BASE + '/f/incidencias-ui', { waitUntil: 'domcontentloaded' });
  ok('Form público: abre sin login', !(page2.url()).includes('/login') && await page2.isVisible('input[name=titulo]'));
  await page2.fill('input[name=titulo]', 'Fregadero tapado'); await page2.fill('input[name=quien]', 'Laura');
  await Promise.all([page2.waitForNavigation({ waitUntil: 'domcontentloaded' }), page2.click('button')]);
  ok('Form público: enviar crea tarea y confirma', (await page2.locator('text=Recibido').count()) > 0);
  await page2.close();
  await page.reload({ waitUntil: 'domcontentloaded' });
  await page.waitForSelector('.fila', { timeout: 15000 });
  ok('Formularios: la fila existe tras envío público', (await page.locator('.fila.proy[data-slug="incidencias-ui"]').count()) > 0);
  // los chips se veían en Formularios pero el botón para ponerlos no estaba
  ok('Formularios: el botón de filtros está en la barra', (await page.locator('#barra .filt-env button').count()) === 1, 'bots=' + (await page.locator('#barra .filt-env button').count()));
  await page.click('#barra .filt-env button');
  await page.waitForTimeout(300);
  ok('Formularios: el panel de filtros abre', await page.isVisible('#filt-pop.on'));
  await page.fill('#filt-pop input[list="fp-proy-list"]', 'Rentals');
  await page.waitForTimeout(400);
  ok('Formularios: el filtro puesto se ve como chip', /Proyecto: Rentals/.test((await page.textContent('#barra')) || ''), (await page.textContent('#barra'))?.slice(0, 100));
  await page.locator('#barra .chip-quit').first().click();
  await page.waitForTimeout(400);
  ok('Formularios: quitar el chip limpia el filtro', await page.evaluate(() => !FILT.proy), await page.evaluate(() => FILT.proy));
  await page.evaluate(() => { limpiarFiltros(); pintar(); });
  // ---- atajo t alterna lista/tablero ----
  await page.keyboard.press('t');
  await page.waitForTimeout(500);
  ok('atajo t vuelve a lista', (await page.locator('.fila').count()) > 0);
  await page.click('#pest button:has-text("Mis tareas")');
  await page.waitForTimeout(400);
  // ---- ficha rediseñada: segmento de estado, título editable, pie de acción ----
  const g3 = await page.evaluate(() => B.tareas.find((t) => !t.completed).gid);
  await page.evaluate((gg) => abrirFicha(gg), g3);
  await page.waitForSelector('#ficha.on');
  await page.waitForTimeout(600);
  ok('ficha: título editable #f-titulo', await page.isVisible('#f-titulo') && (await page.getAttribute('#f-titulo', 'contenteditable')) === 'true');
  ok('ficha: migas con proyecto › sección', (await page.locator('.f-migas').count()) === 1);
  const nSeg = await page.locator('.f-seg button').count();
  ok('ficha: segmento de 4 estados', nSeg === 4, 'botones=' + nSeg);
  ok('ficha: pie con acción principal', await page.isVisible('.f-pie .bt.ok'));
  ok('ficha: sin select de estado antiguo', (await page.locator('#ficha-cuerpo select.est').count()) === 0);
  // cambiar a «En espera» pulsando la pastilla
  await page.locator('.f-seg button:has-text("En espera")').click();
  await page.waitForTimeout(1500);
  const espOk = await page.evaluate((gg) => B.tareas.find((t) => t.gid === gg)?.estado, g3);
  ok('ficha: pastilla cambia estado en Asana', espOk === 'En espera', String(espOk));
  ok('ficha: pastilla activa resaltada', (await page.locator('.f-seg button.on').innerText()) === 'En espera');
  // renombrar desde el título
  await page.evaluate(() => { const el = document.querySelector('#f-titulo'); el.focus(); el.textContent = 'Título renombrado UI'; el.blur(); });
  const renOk = await page.waitForFunction((gg) => B.tareas.find((t) => t.gid === gg)?.nombre === 'Título renombrado UI', g3, { timeout: 9000 }).then(() => true).catch(() => false);
  ok('ficha: renombrar persiste en el board', renOk);
  const renSrv = await page.evaluate(async (gg) => (await (await fetch('/api/board')).json()).tareas.find((t) => t.gid === gg)?.nombre, g3);
  ok('ficha: renombrado confirmado en el servidor', String(renSrv) === 'Título renombrado UI', String(renSrv));
  // marcar hecha y devolver desde el pie (el pie ahora tiene dos botones ok: «Marcar hecha» y «Cerrar y salir»)
  await page.click('.f-pie .bt.ok:has-text("Marcar hecha")');
  const hechaOk = await page.waitForFunction((gg) => (B.hechas || []).some((t) => t.gid === gg), g3, { timeout: 9000 }).then(() => true).catch(() => false);
  ok('ficha: pie marca hecha', hechaOk);
  const devLbl = await page.waitForFunction(() => document.querySelector('.f-pie .bt')?.textContent?.includes('Devolver'), null, { timeout: 9000 }).then(() => true).catch(() => false);
  ok('ficha: hecha muestra «Devolver» en el pie', devLbl);
  await page.click('.f-pie .bt');
  const devOk = await page.waitForFunction((gg) => B.tareas.some((t) => t.gid === gg) && !(B.hechas || []).some((t) => t.gid === gg), g3, { timeout: 9000 }).then(() => true).catch(() => false);
  ok('ficha: devolver deja la tarea abierta', devOk);
  // cerrar y salir desde el pie: marca hecha, deja la ficha en modo completada y recarga
  await page.click('.f-pie .bt.ok:has-text("Cerrar y salir")');
  const cierraOk = await page.waitForFunction((gg) => (B.hechas || []).some((t) => t.gid === gg) && !B.tareas.some((t) => t.gid === gg), g3, { timeout: 9000 }).then(() => true).catch(() => false);
  ok('ficha: «Cerrar y salir» marca la tarea hecha', cierraOk);
  const fichaCierra = await page.waitForFunction(() => document.querySelector('.f-pie .bt')?.textContent?.includes('Devolver'), null, { timeout: 9000 }).then(() => true).catch(() => false);
  ok('ficha: «Cerrar y salir» deja la ficha en modo completada', fichaCierra);
  await page.evaluate(() => cerrarFicha());
  await page.waitForTimeout(300);
  // abrir ficha con Enter (fila marcada con j) y cerrarla con Esc: el foco vuelve a la fila,
  // no se queda en un panel invisible
  await page.click('#pest button:has-text("Mis tareas")');
  await page.waitForTimeout(400);
  await page.keyboard.press('j');
  await page.waitForTimeout(150);
  const filaGid = await page.evaluate(() => document.querySelector('.fila.sel')?.dataset.gid || null);
  ok('j marca la primera fila', !!filaGid, String(filaGid));
  await page.keyboard.press('Enter');
  await page.waitForSelector('#ficha.on', { timeout: 3000 });
  ok('Enter abre la ficha de la fila marcada', await page.evaluate(() => FICHA === document.querySelector('.fila.sel')?.dataset.gid));
  await page.keyboard.press('Escape');
  await page.waitForTimeout(400);
  ok('Esc cierra la ficha', await page.evaluate(() => !document.querySelector('#ficha').classList.contains('on')));
  ok('el foco vuelve a la fila de origen tras cerrar', await page.evaluate((gg) => {
    const fila = [...document.querySelectorAll('.fila')].find((f) => f.dataset.gid === gg);
    return !!fila && fila === document.activeElement;
  }, filaGid));
  await page.evaluate(() => cerrarFicha());
  await page.waitForTimeout(300);
  // ---- vista Hechas: el estado vacío explica qué es, no deja un «Nada hecho todavía» mudo ----
  // (se entra por la pestaña: si el modo fuera tablero, pintarTabla pinta el tablero y no la lista)
  await page.click('#pest button:has-text("Hechas")');
  await page.waitForTimeout(500);
  const txtHechas = (await page.textContent('#tabla')) || '';
  const vacHechas = txtHechas.includes('Todavía no has cerrado nada');
  ok('Hechas: estado vacío con explicación y salida',
    !vacHechas || (txtHechas.includes('Ir a la lista de trabajo') && txtHechas.includes('historial')),
    txtHechas.slice(0, 90));
  ok('Hechas: la pestaña lleva a la vista de hechas', await page.evaluate(() => ST.vista === 'hechas'));
  await page.click('#pest button:has-text("Mis tareas")');
  await page.waitForTimeout(400);
  // ---- cierre rápido desde la lista: ✓ visible sin hover, deshacer antes de desaparecer ----
  // vista limpia y estable: sin búsqueda ni filtros de los pasos anteriores
  await page.evaluate(() => { ST.q = ''; ST.filtro = 'todas'; ST.soloMias = false; ST.modo = 'lista'; guardar(); pintar(); });
  await page.waitForSelector('.fila[data-gid]:not(.hecha-fila)', { timeout: 8000 });
  const gQuick = await page.evaluate(() => {
    const f = document.querySelector('.fila[data-gid]:not(.hecha-fila)');
    return f ? f.dataset.gid : null;
  });
  ok('lista: hay una tarea abierta para el cierre rápido', !!gQuick, String(gQuick));
  // los dos botones de la fila se ven SIN pasar el ratón: en táctil no hay hover y antes el ✓
  // y el +1d eran invisibles ahí (opacity: 0 hasta .fila:hover). Se comprueba el opacity en reposo.
  const opacidades = await page.evaluate((gg) => {
    const f = document.querySelector(`.fila[data-gid="${gg}"]`);
    const o = (s) => { const b = f.querySelector(s); return b ? parseFloat(getComputedStyle(b).opacity) : -1; };
    return { hecha: o('.q-hecha'), mas: o('.q-mas'), ir: o('a.ir') };
  }, gQuick);
  ok('lista: el ✓ de cierre rápido se ve sin pasar el ratón', opacidades.hecha >= .5, JSON.stringify(opacidades));
  ok('lista: el +1d se ve sin pasar el ratón', opacidades.mas >= .5, JSON.stringify(opacidades));
  ok('lista: el ↗ a Asana se ve sin pasar el ratón', opacidades.ir >= .3, JSON.stringify(opacidades));
  await page.click(`.fila[data-gid="${gQuick}"] .q-hecha`);
  const limbo = await page.waitForFunction((gg) => { const f = document.querySelector(`.fila[data-gid="${gg}"]`); return !!f && f.classList.contains('hecha-desp') && !!f.querySelector('.deshacer'); }, gQuick, { timeout: 6000 }).then(() => true).catch(() => false);
  ok('lista: cerrar deja la fila en limbo con botón Deshacer', limbo);
  // se corta la recarga automática del cierre (650 ms) justo después del limbo: si no,
  // cargar() repinta la tabla y la fila del limbo desaparece antes de poder pulsar Deshacer
  await page.evaluate(() => clearTimeout(window.__hechaT));
  const enServidor = await page.waitForFunction(async (gg) => {
    const r = await (await fetch('/api/board')).json();
    return (r.hechas || []).some((t) => t.gid === gg);
  }, gQuick, { timeout: 9000 }).then(() => true).catch(() => false);
  ok('lista: el cierre rápido marca la tarea hecha en el servidor', enServidor);
  const sigueEnLimbo = await page.evaluate((gg) => {
    const f = document.querySelector(`.fila[data-gid="${gg}"]`);
    return !!f && !!f.querySelector('.deshacer');
  }, gQuick);
  ok('lista: el limbo aguanta el tiempo de pulsar Deshacer', sigueEnLimbo);
  await page.click(`.fila[data-gid="${gQuick}"] .deshacer`);
  const devuelto = await page.waitForFunction((gg) => B.tareas.some((t) => t.gid === gg) && !(B.hechas || []).some((t) => t.gid === gg), gQuick, { timeout: 9000 }).then(() => true).catch(() => false);
  ok('lista: Deshacer devuelve la tarea a pendientes', devuelto);
  ok('lista: la fila del limbo desaparece tras deshacer', await page.waitForFunction((gg) => !document.querySelector(`.fila[data-gid="${gg}"].hecha-desp`), gQuick, { timeout: 6000 }).then(() => true).catch(() => false));
  // ---- +1 día desde la fila: mueve la fecha sin abrir la ficha ----
  await page.waitForSelector(`.fila[data-gid="${gQuick}"] .q-mas`, { timeout: 5000 });
  const antesQ = await page.evaluate((gg) => B.tareas.find((t) => t.gid === gg)?.due || null, gQuick);
  const esperadoQ = antesQ ? await page.evaluate((dd) => {
    const b = new Date(dd + 'T12:00'); b.setDate(b.getDate() + 1);
    return b.toLocaleDateString('en-CA', { timeZone: 'Europe/Madrid' });
  }, antesQ) : await page.evaluate(() => new Date(Date.now() + 864e5).toLocaleDateString('en-CA', { timeZone: 'Europe/Madrid' }));
  ok('lista: el +1d es clicable sin pasar el ratón', await page.isVisible(`.fila[data-gid="${gQuick}"] .q-mas`));
  await page.click(`.fila[data-gid="${gQuick}"] .q-mas`);
  const masQ = await page.waitForFunction(([gg, esp]) => {
    const t = B.tareas.find((x) => x.gid === gg);
    return !!t && t.due === esp;
  }, [gQuick, esperadoQ], { timeout: 9000 }).then(() => true).catch(() => false);
  const dueQ = await page.evaluate((gg) => B.tareas.find((t) => t.gid === gg)?.due || null, gQuick);
  ok('lista: +1d mueve la fecha al día siguiente', masQ, `antes=${antesQ} ahora=${dueQ} esperado=${esperadoQ}`);
  await page.click('#pest button:has-text("Mis tareas")');
  await page.waitForTimeout(400);
  // ---- menú de usuario + ajustes + atajos + densidad ----
  ok('avatar de usuario visible', await page.isVisible('#u-av'));
  // el punto de avisos vive dentro del avatar: tiene que sobrevivir a pintaUsuario()
  // (que antes barría el textContent del botón y se lo llevaba)
  ok('el avatar muestra las iniciales y conserva el punto', await page.evaluate(() => {
    const av = document.querySelector('#u-av');
    const txt = [...av.childNodes].find((n) => n.nodeType === 3);
    return txt && txt.textContent.trim().length > 0 && !!av.querySelector('#u-av-punto');
  }));
  await page.click('#u-av');
  await page.waitForTimeout(300);
  ok('menú de usuario abre', await page.evaluate(() => document.querySelector('#u-menu').classList.contains('on')));
  ok('menú con ajustes y atajos', (await page.locator('#u-menu .u-item').count()) >= 3);
  await page.click('#u-menu .u-item:has-text("Ajustes")');
  await page.waitForTimeout(400);
  ok('modal de ajustes abre', await page.evaluate(() => document.querySelector('#cfg').classList.contains('on')));
  ok('ajustes: toggles de tema y densidad', (await page.locator('#cfg .sw').count()) === 2);
  await page.locator('#cfg .sw').nth(1).click();
  await page.waitForTimeout(400);
  const densD = await page.evaluate(() => (document.body.dataset.dens || '') + '|' + localStorage.getItem('matriz-a'));
  ok('ajustes: densidad compacta activa', densD.startsWith('compacta'), densD);
  await page.evaluate(() => { document.querySelectorAll('#cfg .sw')[1].click(); });
  await page.waitForTimeout(400);
  ok('ajustes: densidad vuelve a normal', (await page.evaluate(() => document.body.dataset.dens || 'normal')) === 'normal');
  await page.locator('#cfg .sw').nth(0).click();
  await page.waitForTimeout(400);
  const temaD = await page.evaluate(() => document.documentElement.dataset.tema || '');
  ok('ajustes: toggle de tema cambia', ['oscuro', 'claro'].includes(temaD), temaD);
  await page.locator('#cfg .sw').nth(0).click();
  await page.waitForTimeout(400);
  await page.keyboard.press('Escape');
  await page.waitForTimeout(300);
  ok('ajustes: Esc cierra el modal', !(await page.evaluate(() => document.querySelector('#cfg').classList.contains('on'))));
  await page.click('#u-av');
  await page.click('#u-menu .u-item:has-text("Atajos")');
  await page.waitForTimeout(400);
  ok('atajos: modal con teclas', (await page.locator('#atajos .kcap').count()) >= 6);
  await page.screenshot({ path: '/tmp/ui-atajos.png' });
  await page.keyboard.press('Escape');
  await page.waitForTimeout(300);
  // ---- pendientes de lanzamiento: huecos del propio Enfoque dentro de la app ----
  await page.click('#u-av');
  await page.waitForTimeout(250);
  ok('menú de usuario: entrada de Pendientes (admin)', await page.isVisible('#u-pendientes'));
  await page.click('#u-menu .u-item:has-text("Pendientes")');
  await page.waitForTimeout(600);
  ok('pendientes: sección visible en los ajustes', await page.isVisible('#cfg-pendientes'));
  const pendTxt = (await page.textContent('#cfg-pend-lista')) || '';
  ok('pendientes: lista con huecos de configuración', pendTxt.includes('Stripe') || pendTxt.includes('proyectos'), pendTxt.slice(0, 120));
  ok('pendientes: cada fila dice dónde se arregla', (await page.locator('#cfg-pendientes .pend-fila .donde').count()) >= 1);
  ok('pendientes: badge en el menú de usuario', (await page.locator('#u-pend-badge').count()) === 1);
  await page.screenshot({ path: '/tmp/ui-pendientes.png' });
  await page.keyboard.press('Escape');
  await page.waitForTimeout(300);
  ok('pendientes: Esc cierra', !(await page.evaluate(() => document.querySelector('#cfg').classList.contains('on'))));
  // ---- Equipo: crear usuario limitado, cambiar su vista y borrarlo ----
  await page.click('#u-av');
  await page.waitForTimeout(250);
  ok('menú de usuario: entrada de Equipo (admin)', await page.isVisible('#u-equipo'));
  await page.click('#u-menu .u-item:has-text("Equipo")');
  await page.waitForTimeout(600);
  ok('equipo: panel abre con la lista', await page.isVisible('#equipo.on') && (await page.locator('#eq-lista .eq-fila').count()) >= 1);
  await page.fill('#eq-nombre', 'Persona de prueba');
  await page.fill('#eq-clave', 'clavelarga123');
  await page.click('#equipo button:has-text("Añadir al equipo")');
  const creado = await page.waitForFunction(() => (document.querySelector('#eq-lista')?.textContent || '').includes('persona-de-prueba'), { timeout: 6000 }).then(() => true).catch(() => false);
  ok('equipo: crear usuario', creado);
  // cambiar su vista a completa y volver a limitada
  const cambioVista = await page.evaluate(async () => {
    const sel = [...document.querySelectorAll('#eq-lista .eq-fila')].find((f) => f.textContent.includes('persona-de-prueba'))?.querySelector('select');
    if (!sel) return false;
    sel.value = 'completa';
    sel.dispatchEvent(new Event('change'));
    await new Promise((r) => setTimeout(r, 700));
    const sel2 = [...document.querySelectorAll('#eq-lista .eq-fila')].find((f) => f.textContent.includes('persona-de-prueba'))?.querySelector('select');
    return !!sel2 && sel2.value === 'completa';
  });
  ok('equipo: cambiar la vista de una persona se guarda', cambioVista);
  // borrarla: el modal de confirmación de la app (antes el confirm() del navegador)
  const borrado = await page.evaluate(async () => {
    const fila = [...document.querySelectorAll('#eq-lista .eq-fila')].find((f) => f.textContent.includes('persona-de-prueba'));
    fila?.querySelector('.bt.pel')?.click();
    await new Promise((r) => setTimeout(r, 120));
    document.querySelector('.nota-pie [data-si]')?.click();
    await new Promise((r) => setTimeout(r, 1200));
    return !(document.querySelector('#eq-lista')?.textContent || '').includes('persona-de-prueba');
  });
  ok('equipo: borrar usuario con el modal de confirmación', borrado);
  await page.keyboard.press('Escape');
  await page.waitForTimeout(300);
  // ---- badge de avisos: baja al abrir la ficha y aguanta una recarga ----
  {
    // el badge es la suma de avisos de fecha (vencidas/hoy) + notificaciones de Asana. La
    // notificación demo apunta a la primera tarea del mock, que está VENCIDA: al abrir su ficha
    // la copia de Asana deja de contar pero la fecha sigue contando, así que el badge total no
    // baja. Se comprueba el componente correcto: avisosAsana().
    await page.evaluate(() => fetch('/api/test/reset-notifs', { method: 'POST' }));
    await page.evaluate(() => cargarNotifs());
    await page.waitForTimeout(400);
    // el badge solo pinta «9+» cuando hay 10 o más: '9+' no se puede convertir a número
    const badgeAntes = await page.evaluate(() => { const b = document.querySelector('#u-badge'); if (!b || b.style.display === 'none') return 0; const t = b.textContent.trim(); return t === '9+' ? 10 : Number(t); });
    ok('avisos: el badge cuenta las notificaciones sin leer', badgeAntes >= 1, 'badge=' + badgeAntes);
    const asanaAntes = await page.evaluate(() => avisosAsana().length);
    ok('avisos: hay una notificación de Asana que abrir', asanaAntes >= 1, 'avisosAsana=' + asanaAntes);
    const gNotif = await page.evaluate(() => (NOTIFS || []).find((n) => !n.leida)?.tarea_gid);
    if (gNotif) {
      await page.evaluate((gg) => abrirFicha(gg), gNotif);
      await page.waitForSelector('#ficha.on', { timeout: 5000 }).catch(() => {});
      await page.waitForTimeout(700);
      const asanaTras = await page.evaluate(() => avisosAsana().length);
      ok('avisos: abrir la ficha marca la notificación leída', asanaTras === asanaAntes - 1, `antes=${asanaAntes} despues=${asanaTras}`);
      await page.keyboard.press('Escape');
      await page.waitForTimeout(300);
      // la marca vive en el servidor (notifs_vistas): tras recargar no vuelve a contar.
      // Se fija una vista que SIEMPRE pinta filas (todas, sin filtro ni filtros del test
      // anterior) antes de recargar: si la vista heredada saliera vacía, .fila no llega nunca.
      await page.evaluate(() => {
        ST.vista = 'todas'; ST.soloMias = false; ST.filtro = 'todas'; ST.q = ''; ST.modo = 'lista';
        for (const k of Object.keys(FILT)) FILT[k] = '';
        guardar(); guardarFilt(); pintar();
      });
      await page.reload({ waitUntil: 'domcontentloaded' });
      // tras un reload, lo primero que existe es el shell; las filas dependen del /api/board.
      // Si la tabla se queda en blanco, el fallo lo dice el error de arranque (errs), no un
      // timeout mudo de 15 s.
      await page.waitForSelector('.fila', { timeout: 15000 }).catch(async () => {
        const diag = await page.evaluate(() => ({
          tablero: !!document.querySelector('#tabla')?.innerHTML.length,
          vacio: !!document.querySelector('#tabla .vacio-txt, #tabla .vacio-txt2'),
          hayB: !!(typeof B !== 'undefined' && B && B.tareas),
          nTareas: (typeof B !== 'undefined' && B) ? B.tareas.length : -1,
          vista: (typeof ST !== 'undefined') ? ST.vista : '?',
          soloMias: (typeof ST !== 'undefined') ? ST.soloMias : '?',
          nGrupos: document.querySelectorAll('#tabla .grupo').length,
          gruposCerrados: [...document.querySelectorAll('#tabla .grupo')].filter((g) => g.classList.contains('cerrado')).length,
          clavesCerradas: (typeof ST !== 'undefined') ? Object.keys(ST.cerrados || {}).filter((k) => ST.cerrados[k]) : [],
          htmlCola: (document.querySelector('#tabla')?.innerHTML || '').slice(0, 200),
        }));
        diag.errores = errs.slice(-3);
        ok('avisos: la tabla pinta filas tras recargar', false, JSON.stringify(diag));
      });
      await page.waitForTimeout(800);
      const asanaRecarga = await page.evaluate(() => avisosAsana().length);
      ok('avisos: la marca de leído aguanta una recarga', asanaRecarga === 0, `recarga=${asanaRecarga}`);
    } else ok('avisos: hay notificación de prueba que abrir', false, 'sin NOTIFS sin leer');
  }
  // ---- Avisos (buzón): se abre, agrupa y cada fila abre su ficha ----
  await page.click('#u-av');
  await page.waitForTimeout(250);
  ok('menú de usuario: entrada de Avisos', await page.isVisible('#u-buzon'));
  await page.click('#u-menu .u-item:has-text("Avisos")');
  await page.waitForTimeout(500);
  ok('avisos: panel abre', await page.isVisible('#buzon.on'));
  const hayAvisos = await page.evaluate(() => (document.querySelector('#buzon')?.textContent || '').length > 30);
  ok('avisos: tiene contenido o mensaje de todo al día', hayAvisos);
  // los huecos del propio producto (si los hay) también se ven en la bandeja
  const huecosBuzon = await page.evaluate(() => (document.querySelector('#buzon')?.textContent || '').includes('De la app'));
  const hayPend = await page.evaluate(() => (PENDIENTES || []).length > 0);
  ok('avisos: los huecos de la app salen en la bandeja si hay', !hayPend || huecosBuzon, 'pend=' + hayPend);
  const filaAviso = await page.locator('#buzon .bz-fila').first();
  if (await filaAviso.count()) {
    await filaAviso.click();
    const fichaPorAviso = await page.waitForSelector('#ficha.on', { timeout: 4000 }).then(() => true).catch(() => false);
    ok('avisos: una fila abre su ficha', fichaPorAviso);
    await page.keyboard.press('Escape');
    await page.waitForTimeout(300);
  } else ok('avisos: una fila abre su ficha', true, 'sin avisos que abrir, se omite');
  // ---- resumen SIN recuadro: planas y sin scroll interno ----
  await page.click('#pest button:has-text("Resumen")');
  await page.waitForTimeout(500);
  ok('Resumen: 5 cuerpos .res-cuerpo', (await page.locator('.res-card .res-cuerpo').count()) === 5);
  const plano = await page.evaluate(() => {
    const c = document.querySelector('.res-card'), b = document.querySelector('.res-cuerpo');
    if (!c || !b) return { mal: true };
    const cs = getComputedStyle(c), bs = getComputedStyle(b);
    return { borde: cs.borderTopWidth, fondo: cs.backgroundColor, sombra: cs.boxShadow, alto: bs.maxHeight, overflow: bs.overflow };
  });
  ok('resumen: .res-card sin borde ni fondo ni sombra (sin recuadro)', (plano.borde === '0px' || plano.borde === 0) && /rgba\(0, 0, 0, 0\)|transparent/.test(plano.fondo) && (plano.sombra === 'none' || !plano.sombra));
  ok('resumen: .res-cuerpo sin scroll interno (todo visible)', plano.alto === 'none' && /visible/.test(plano.overflow));
  await page.click('#pest button:has-text("Mis tareas")');
  await page.waitForTimeout(400);
  // ---- fecha rápida en la fila: chip pinchable → popover → persiste ----
  await page.evaluate(() => { ST.q = ''; ST.filtro = 'todas'; if (ST.modo !== 'lista') setModo('lista'); });
  await page.waitForTimeout(500);
  await page.waitForSelector('.fila[data-gid]', { timeout: 8000 });
  // una fila con fecha de verdad: el chip de «—» no se puede pinchar para cambiarla
  const g4 = await page.evaluate(() => {
    const mia = (t) => t.mia ?? t.asignado === B.usuario;
    const t = B.tareas.find((x) => x.due && mia(x) && document.querySelector(`.fila[data-gid="${x.gid}"]`));
    return t?.gid || null;
  });
  await page.locator(`.fila[data-gid="${g4}"] .fch-q`).first().click();
  ok('Fecha rápida: popover al pulsar el chip', await page.isVisible('#fmenu.on'));
  await page.locator('#fmenu button:has-text("Mañana")').click();
  const maniana = new Date(Date.now() + 864e5).toLocaleDateString('en-CA', { timeZone: 'Europe/Madrid' });
  const f4 = await page.waitForFunction(([gg, mm]) => B.tareas.find((t) => t.gid === gg)?.due === mm, [g4, maniana], { timeout: 9000 }).then(() => true).catch(() => false);
  ok('Fecha rápida: «Mañana» persiste en el board', f4);
  await page.locator(`.fila[data-gid="${g4}"] .fch-q`).first().click();
  await page.waitForTimeout(200);
  await page.keyboard.press('Escape');
  await page.waitForTimeout(200);
  ok('Fecha rápida: Esc cierra el popover', !(await page.evaluate(() => document.querySelector('#fmenu').classList.contains('on'))));
  await page.locator(`.fila[data-gid="${g4}"] .fch-q`).first().click();
  await page.waitForTimeout(200);
  await page.click('.cab', { position: { x: 5, y: 5 } });
  await page.waitForTimeout(200);
  ok('Fecha rápida: clic fuera cierra el popover', !(await page.evaluate(() => document.querySelector('#fmenu').classList.contains('on'))));
  // ---- fecha natural en el modal completo ----
  await page.click('#btn-nueva');
  await page.evaluate(() => abrirNueva());
  await page.waitForSelector('#modal.on');
  await page.fill('#n-nombre', 'Llamar al seguro mañana');
  await page.waitForTimeout(300);
  const maniana2 = new Date(Date.now() + 864e5).toLocaleDateString('en-CA', { timeZone: 'Europe/Madrid' });
  ok('fecha natural: «mañana» rellena el campo fecha', (await page.inputValue('#n-fecha')) === maniana2, await page.inputValue('#n-fecha'));
  ok('fecha natural: hint visible con la fecha detectada', await page.isVisible('#n-hint') && (await page.textContent('#n-hint')).includes('mañana'));
  await page.click('#n-ok');
  await page.waitForTimeout(400);
  const f5 = await page.waitForFunction(([mm]) => B.tareas.some((t) => t.nombre === 'Llamar al seguro' && t.due === mm), [maniana2], { timeout: 10000 }).then(() => true).catch(() => false);
  ok('fecha natural: título sin la frase y fecha persistida', f5,
    await page.evaluate(() => JSON.stringify(B.tareas.filter((t) => t.nombre.includes('Llamar al seguro')).map((t) => [t.nombre, t.due]))));
  // si el usuario toca la fecha a mano, el título se queda tal cual
  await page.evaluate(() => abrirNueva());
  await page.waitForSelector('#modal.on');
  await page.fill('#n-nombre', 'Comprar recambios');
  await page.waitForTimeout(250);
  await page.fill('#n-fecha', '2030-01-01');
  await page.waitForTimeout(200);
  await page.click('#n-ok');
  const f6 = await page.waitForFunction(() => B.tareas.some((t) => t.nombre === 'Comprar recambios' && t.due === '2030-01-01'), [], { timeout: 9000 }).then(() => true).catch(() => false);
  ok('fecha natural: fecha manual respeta el título intacto', f6);
  // onboarding de nuevos: sin tareas, la lista explica cómo empezar
  {
    const ob = await page.evaluate(() => {
      const BT = B.tareas; B.tareas = []; ST.vista = 'todas'; ST.soloMias = false; ST.q = '';
      pintarTabla();
      const txt = document.querySelector('#tabla').textContent;
      B.tareas = BT; pintarTabla();
      return txt.includes('Empieza por aquí') && txt.includes('Añadir mi primera tarea');
    });
    ok('onboarding: sin tareas muestra guía con CTA', ob);
  }
  // ---- enlace directo #tarea/<gid> que aún no está en el espejo: se sincroniza y abre ----
  {
    const gDl = await page.evaluate(() => B.tareas.find((t) => !t.completed).gid);
    // goto a la misma URL con hash no recarga: hay que forzar reload para que corra el arranque
    await page.goto(BASE + '/#tarea/' + gDl, { waitUntil: 'domcontentloaded' });
    await page.reload({ waitUntil: 'domcontentloaded' });
    await page.waitForSelector('.fila', { timeout: 15000 });
    const fichaDeep = await page.waitForSelector('#ficha.on', { timeout: 15000 }).then(() => true).catch(() => false);
    ok('enlace #tarea/ abre la ficha al cargar', fichaDeep);
    await page.keyboard.press('Escape');
    await page.waitForTimeout(300);
    // ahora simulamos «el enlace llegó antes de la sync»: la tarea sale del ESPEJO (borrado
    // de la base de datos, no solo de B — el polling de 60 s reasigna B entero). Con el espejo
    // sin la fila, /detalle responde 404 y abrirFicha debe dejar el panel de error con salida.
    const abreSinEspejo = await page.evaluate(async (gg) => {
      const db = window.__db || null;
      await fetch(`/api/test/borrar-espejo/${gg}`, { method: 'POST' }).catch(() => {});
      await abrirFicha(gg);
      const txt = document.querySelector('#ficha-cuerpo').textContent;
      const mal = txt.includes('no disponible') || txt.includes('reintentar');
      await fetch(`/api/test/devolver-espejo/${gg}`, { method: 'POST' }).catch(() => {});
      return mal;
    }, gDl);
    ok('ficha fuera del espejo: panel de error con salida, no panel vacío', abreSinEspejo, await page.evaluate(() => document.querySelector('#ficha-cuerpo')?.textContent?.slice(0, 80) || 'sin ficha'));
    await page.evaluate(() => cerrarFicha());
    await page.waitForTimeout(300);
    // al abrir una ficha la URL pasa a #tarea/<gid>: recargar o compartir no te devuelve a la lista
    await page.evaluate(() => abrirFicha(B.tareas.find((t) => !t.completed).gid));
    await page.waitForTimeout(400);
    ok('la URL refleja la ficha abierta', (await page.evaluate(() => location.hash)) === '#tarea/' + await page.evaluate(() => FICHA), await page.evaluate(() => location.hash));
    // el botón atrás devuelve a la lista sin abrir la ficha otra vez
    await page.goBack();
    await page.waitForTimeout(400);
    ok('el botón atrás cierra la ficha', await page.evaluate(() => !document.querySelector('#ficha').classList.contains('on') && !location.hash.startsWith('#tarea/')), await page.evaluate(() => location.hash));
  }
  // menú de usuario con enlace a precios
  await page.click('#u-av');
  await page.waitForTimeout(250);
  ok('menú de usuario: enlace a Precios', await page.isVisible('#u-menu a[href="/precios"]'));
  await page.evaluate(() => cerrarMenuU());
  // páginas públicas (nueva pestaña para no perder la sesión de la app)
  {
    const pg2 = await browser.newPage();
    await pg2.goto(BASE + '/precios', { waitUntil: 'domcontentloaded' });
    const prec = await pg2.textContent('body');
    ok('precios: pública sin login con 3 planes', prec.includes('Solo') && prec.includes('Pro') && prec.includes('Equipo') && prec.includes('9') && prec.includes('19'));
    await pg2.goto(BASE + '/login', { waitUntil: 'domcontentloaded' });
    ok('login: tarjeta con marca y eslogan', ((await pg2.textContent('body')) || '').includes('panel de prioridades'));
    await pg2.fill('input[name=usuario]', 'carda');
    await pg2.fill('input[name=clave]', 'no-es-la-clave');
    await pg2.click('button');
    await pg2.waitForTimeout(400);
    ok('login: clave incorrecta re-muestra el formulario con error y usuario', (((await pg2.textContent('.err')) || '').includes('incorrectos')) && (await pg2.inputValue('input[name=usuario]')) === 'carda');
    await pg2.close();
  }
  ok('sin errores JS en la página', errs.length === 0, errs.join(' | '));
  console.log(fallos ? `UI-NUEVA CON ${fallos} FALLOS` : 'UI-NUEVA OK');
} finally {
  await browser.close();
}
process.exit(fallos ? 1 : 0);
