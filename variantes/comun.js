// variantes/comun.js — lo que comparten las dos variantes de vista (A tabla, B tablero).
// Solo consume el contrato actual: GET /api/board, POST /api/tarea/:gid/completar|decidir, POST /api/sync.
const $ = (s, el = document) => el.querySelector(s);
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const hoyISO = () => new Date().toLocaleDateString('en-CA', { timeZone: 'Europe/Madrid' });
const masDias = (iso, n) => { const d = new Date(iso + 'T12:00'); d.setDate(d.getDate() + n); return d.toISOString().slice(0, 10); };

function fechaChip(t) {
  if (!t.due) return '<span class="fch vacia">—</span>';
  const h = hoyISO();
  const txt = t.due === h ? 'Hoy' : t.due === masDias(h, 1) ? 'Mañana'
    : new Date(t.due + 'T12:00').toLocaleDateString('es-ES', { day: 'numeric', month: 'short' });
  const cls = t.due < h ? 'venc' : t.due === h ? 'hoy' : '';
  return `<span class="fch ${cls}">${txt}</span>`;
}
// grupo de fecha tipo «Mis tareas» de Asana, calculado en el navegador con lo que ya trae el board
function grupoFecha(t) {
  const h = hoyISO();
  if (!t.due) return '4|Sin fecha';
  if (t.due < h) return '0|Atrasadas';
  if (t.due === h) return '1|Hoy';
  if (t.due <= masDias(h, 7)) return '2|Próximos 7 días';
  return '3|Más adelante';
}
// ---- fecha en lenguaje natural para el alta rápida (estilo Asana) ----
// Reconoce: hoy, mañana, pasado, «el viernes», «semana que viene», 12/03, 5 de enero.
// Devuelve { iso, start, end, label } sobre el texto normalizado, o null.
const _MESES = { ene: 0, enero: 0, feb: 1, febrero: 1, mar: 2, marzo: 2, abr: 3, abril: 3, may: 4, mayo: 4, jun: 5, junio: 5, jul: 6, julio: 6, ago: 7, agosto: 7, sep: 8, sept: 8, septiembre: 8, oct: 9, octubre: 9, nov: 10, noviembre: 10, dic: 11, diciembre: 11 };
const _DIAS = { dom: 0, domingo: 0, lun: 1, lunes: 1, mar: 2, martes: 2, mien: 3, mie: 3, miercoles: 3, jue: 4, jueves: 4, vie: 5, viernes: 5, sab: 6, sabado: 6 };
const _sinAc = (s) => s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
function parseFechaNatural(texto) {
  const t = _sinAc(String(texto || ''));
  const hoy = hoyISO();
  const diaHoy = new Date(hoy + 'T12:00').getDay();
  const pone = (iso, start, end) => ({ iso, start, end, label: String(texto).slice(start, end) });
  let m;
  // semana que viene → +7
  if ((m = /\b(?:la\s+)?(?:semana que viene|proxima semana)\b/.exec(t))) return pone(masDias(hoy, 7), m.index, m.index + m[0].length);
  // pasado (mañana) → +2; mañana → +1; hoy → 0
  if ((m = /\bpasado(?:\s+manana)?\b/.exec(t))) return pone(masDias(hoy, 2), m.index, m.index + m[0].length);
  if ((m = /\bmanana\b/.exec(t))) return pone(masDias(hoy, 1), m.index, m.index + m[0].length);
  if ((m = /\bhoy\b/.exec(t))) return pone(hoy, m.index, m.index + m[0].length);
  // 12/03, 12/03/27, 12/03/2027 (si el año queda atrás, para el año que viene)
  if ((m = /\b(0?[1-9]|[12]\d|3[01])\/(0?[1-9]|1[0-2])(?:\/(\d{2}|\d{4}))?\b/.exec(t))) {
    const dd = String(+m[1]).padStart(2, '0'), mm = String(+m[2]).padStart(2, '0');
    let yy = m[3] ? (+m[3] < 100 ? 2000 + +m[3] : +m[3]) : new Date(hoy + 'T12:00').getFullYear();
    let iso = `${yy}-${mm}-${dd}`;
    if (!m[3] && iso < hoy) { yy++; iso = `${yy}-${mm}-${dd}`; }
    return pone(iso, m.index, m.index + m[0].length);
  }
  // 5 de enero, 5 enero (año: el actual; si ya pasó, el que viene)
  if ((m = /\b(0?[1-9]|[12]\d|3[01])\s+(?:de\s+)?([a-z]+)\b/.exec(t)) && _MESES[m[2]] != null) {
    const mm = String(_MESES[m[2]] + 1).padStart(2, '0'), dd = String(+m[1]).padStart(2, '0');
    let yy = new Date(hoy + 'T12:00').getFullYear();
    let iso = `${yy}-${mm}-${dd}`;
    if (iso < hoy) { yy++; iso = `${yy}-${mm}-${dd}`; }
    return pone(iso, m.index, m.index + m[0].length);
  }
  // día de la semana: el próximo (hoy mismo si cae hoy)
  if ((m = /\b(?:el\s+)?(domingo|dom|lunes|lun|martes|miercoles|mien|mie|jueves|jue|viernes|vie|sabado|sab)\b/.exec(t)) && _DIAS[m[1]] != null) {
    const delta = (_DIAS[m[1]] - diaHoy + 7) % 7;
    return pone(masDias(hoy, delta), m.index, m.index + m[0].length);
  }
  return null;
}
// quita la frase de fecha del título y limpia restos («Llamar el viernes» → «Llamar»)
function sinFraseFecha(texto, f) {
  if (!f) return String(texto).trim();
  let t = String(texto).slice(0, f.start) + ' ' + String(texto).slice(f.end);
  t = t.replace(/\s+/g, ' ').replace(/[\s,;]+$/, '').replace(/^[\s,;]+/, '');
  t = t.replace(/\s+(de|el|la|para|que|manana)\s*$/i, '').replace(/^\s*(de|el|la|para|que)\s+/i, '');
  return t.trim();
}

// color estable por proyecto (8 tonos que se leen en claro y oscuro)
const TONOS = [210, 340, 150, 30, 270, 190, 0, 95];
function tono(nombre) { let h = 0; for (const c of String(nombre)) h = (h * 31 + c.charCodeAt(0)) >>> 0; return TONOS[h % TONOS.length]; }
const chipProy = (p) => `<span class="cp" style="--h:${tono(p)}"><i></i>${esc(p)}</span>`;
const iniciales = (n) => !n ? '' : n.includes('@') ? n[0].toUpperCase() : n.split(/\s+/).map((x) => x[0]).slice(0, 2).join('').toUpperCase();
const avatar = (n) => n ? `<span class="av" title="${esc(n)}" style="--h:${tono(n)}">${esc(iniciales(n))}</span>` : '<span class="av vacio" title="Sin asignar"></span>';
const enlaceAsana = (t) => `https://app.asana.com/0/${t.proyecto_gid}/${t.gid}`;

async function api(path, opts) {
  const r = await fetch(path, Object.assign({ headers: { 'Content-Type': 'application/json' } }, opts));
  if (r.status === 401) { location = '/login'; throw new Error('401'); }
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(j.error || r.status);
  return j;
}
function toast(m) {
  let t = $('#toast'); if (!t) { t = document.createElement('div'); t.id = 'toast'; document.body.append(t); }
  t.textContent = m; t.classList.add('ver'); clearTimeout(toast._h); toast._h = setTimeout(() => t.classList.remove('ver'), 2400);
}
// tema: claro/oscuro del sistema, con interruptor que se recuerda
function aplicarTema() { const t = localStorage.getItem('enfoque-tema'); document.documentElement.dataset.tema = t || ''; }
function cambiarTema() {
  const oscuroAhora = document.documentElement.dataset.tema === 'oscuro' || (!document.documentElement.dataset.tema && matchMedia('(prefers-color-scheme: dark)').matches);
  localStorage.setItem('enfoque-tema', oscuroAhora ? 'claro' : 'oscuro'); aplicarTema();
}
aplicarTema();

async function completarTarea(gid) {
  await api(`/api/tarea/${gid}/completar`, { method: 'POST', body: JSON.stringify({ completed: true }) });
  toast('Hecha ✓');
}
async function decidirTarea(gid, decision, nota = '') {
  await api(`/api/tarea/${gid}/decidir`, { method: 'POST', body: JSON.stringify({ decision, nota }) });
  toast({ aprobado: 'Aprobado — el agente se pone', rechazado: 'Rechazado', cambios: 'Cambios pedidos' }[decision]);
}
async function sincronizarAhora() {
  toast('Sincronizando…');
  const r = await api('/api/sync', { method: 'POST' });
  toast(`${r.total} tareas al día`);
}
// el mismo POST /api/sync con el indicador de arriba encendido: pinta «⟳ sincronizando…»
// mientras dura y, al terminar, recarga el board (los toasts de sincronizarAhora los repiten
// los propios call sites de a-tabla.html, que es donde vive la UI de esa vista)
async function syncConIndicador() {
  if (typeof SINCRONIZANDO !== 'undefined' && SINCRONIZANDO) return;
  SINCRONIZANDO = true; pintar();
  try { return await api('/api/sync', { method: 'POST' }); }
  finally { SINCRONIZANDO = false; await cargar().catch(() => {}); }
}
const haceCuanto = (iso) => { if (!iso) return 'sin sincronizar'; const m = Math.round((Date.now() - new Date(iso)) / 60000); return m < 1 ? 'al día' : m < 60 ? `hace ${m} min` : `hace ${Math.round(m / 60)} h`; };
