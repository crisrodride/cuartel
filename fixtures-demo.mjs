// fixtures-demo.mjs — imita la forma de la API de Asana con datos de muestra.
// Misma interfaz que el cliente real; mutatea en memoria para que completar/mover se note.
const hoy = () => new Date().toISOString().slice(0, 10);
const d = (n) => { const x = new Date(); x.setDate(x.getDate() + n); return x.toISOString().slice(0, 10); };

const store = {
  usuario: { gid: 'u-cristian', name: 'Cristian' },
  projects: [
    { gid: 'p-matriz', name: 'Matriz' },
    { gid: 'p-agentes', name: 'Agentes' },
    { gid: 'p-rentals', name: 'Rentals' },
    { gid: 'p-inverpro', name: 'Inverpro' },
    { gid: 'p-pizzeria', name: 'PizzeríaOS' },
    { gid: 'p-metaads', name: 'Meta Ads' },
    { gid: 'p-halo', name: 'Halo' },
    { gid: 'p-empresa', name: 'Empresa' },
  ],
  sections: {
    'p-matriz': [
      { gid: 's-m1', name: 'Urgente e importante' },
      { gid: 's-m2', name: 'Importante no urgente' },
      { gid: 's-m3', name: 'Urgente no importante' },
      { gid: 's-m4', name: 'No urgente, no importante' },
    ],
    'p-agentes': [
      { gid: 's-a1', name: 'Claude Code' },
      { gid: 's-a2', name: 'OpenClaw/DGX' },
      { gid: 's-a3', name: 'Bloqueado por Cristian' },
      { gid: 's-a4', name: 'Hechos' },
    ],
    'p-rentals': [{ gid: 's-r1', name: 'En curso' }, { gid: 's-r2', name: 'Esperando a terceros' }],
    'p-inverpro': [{ gid: 's-i1', name: 'En curso' }, { gid: 's-i2', name: 'Esperando a terceros' }],
    'p-pizzeria': [{ gid: 's-p1', name: 'En curso' }],
    'p-metaads': [{ gid: 's-ma1', name: 'En curso' }],
    'p-halo': [{ gid: 's-h1', name: 'En curso' }],
    'p-empresa': [{ gid: 's-e1', name: 'En curso' }],
  },
  tasks: [],
};
const CR = { gid: 'u-cristian', name: 'Cristian' };
const CC = { gid: 'u-claude', name: 'Claude Code' };
const ER = { gid: 'u-erick', name: 'Erick' };
let n = 0;
function T(project, section, name, due, assignee, completed = false) {
  store.tasks.push({
    gid: `t-${++n}`, name, completed, due_on: due, assignee, notes: '',
    memberships: [{ project: { gid: project }, section: { gid: section } }],
  });
}
// Matriz — cuadrante 1 (su Regla del 3)
T('p-matriz', 's-m1', 'Decide: precio del traspaso de La Latina', d(-2), CR);
T('p-matriz', 's-m1', 'Llamar a Nicolás: cuota Inverpro de noviembre', d(0), CR);
T('p-matriz', 's-m1', 'Firmar presupuesto reformas Rentals', d(1), CR);
T('p-matriz', 's-m1', 'Enviar propuesta a cliente Mesa Consultoría', d(2), CR);
T('p-matriz', 's-m1', 'Revisar márgenes temporada Rentals', d(4), CR);
// Matriz — resto de cuadrantes
T('p-matriz', 's-m2', 'Cerrar reparto de comisiones con Erick', d(6), CR);
T('p-matriz', 's-m2', 'Definir KPIs semanales de PizzeríaOS', d(9), CR);
T('p-matriz', 's-m2', 'Preparar pitch para dos inversores pequeños', d(14), CR);
T('p-matriz', 's-m3', 'Renovar dominio solvex.works', d(12), CR);
T('p-matriz', 's-m3', 'Pedir presupuesto de limpieza oficina', d(8), CR);
T('p-matriz', 's-m4', 'Estudiar herramientas de grabación de pantalla', d(30), CR);
T('p-matriz', 's-m4', 'Ordenar la carpeta de contratos antiguos', null, CR);
// Agentes
T('p-agentes', 's-a3', 'Decide: ¿publicamos el censo de operadores de Madrid?', d(0), CC);
T('p-agentes', 's-a3', 'Decide: ¿compramos el dominio vinted.solvex.works con SSL anual?', d(1), CC);
T('p-agentes', 's-a3', 'Decide: ¿bajamos precio del informe de traspasos a 49 €?', d(3), CC);
T('p-agentes', 's-a1', 'Migrar el panel vinted-ledger a datos reales', d(2), CC);
T('p-agentes', 's-a1', 'Censo de operadores Valencia', d(5), CC);
T('p-agentes', 's-a2', 'Vigilar caídas del panel cada 10 min', null, CR);
T('p-agentes', 's-a2', 'Parte de la mañana por Telegram', null, CR);
// Proyectos varios (para la cartera: unos vencidos que pintan rojo/amarillo)
T('p-rentals', 's-r1', 'Alta de 6 pisos nuevos en el harness', d(3), CR);
T('p-rentals', 's-r2', 'Pendiente respuesta seguro comunidad Chueca', d(-1), ER);
T('p-rentals', 's-r2', 'Pendiente firma contrato Glorieta', d(-4), ER);
T('p-rentals', 's-r1', 'Revisar precios enero 2027', d(10), ER);
T('p-rentals', 's-r2', 'Presupuesto fotos pisos Alameda', d(-6), ER);
T('p-inverpro', 's-i1', 'Conciliación bancaria octubre', d(-3), CR);
T('p-inverpro', 's-i2', 'Nicolás revisa el CIF de los contratos', d(4), CR);
T('p-inverpro', 's-i1', 'Actualizar lista de pisos disponibles', d(7), CR);
T('p-pizzeria', 's-p1', 'Piloto restaurante Vallecas: cierre mes 1', d(5), CR);
T('p-pizzeria', 's-p1', 'Recoger feedback del primer cliente de pago', d(-2), CR);
T('p-metaads', 's-ma1', 'Informe mensual de spend Meta', d(2), CR);
T('p-halo', 's-h1', 'Entregar módulo de reservas v2', d(8), CR);
T('p-empresa', 's-e1', 'Libros contables Q4 al gestor', d(-5), CR);

export function demoFuente() {
  const proy = (gid) => store.projects.find((p) => p.gid === gid);
  const secc = (gid) => {
    for (const s of Object.values(store.sections)) { const f = s.find((x) => x.gid === gid); if (f) return f; }
    return null;
  };
  const memb = (t) => t.memberships[0];
  return {
    modo: 'demo',
    async me() { return store.usuario; },
    async projects() { return store.projects; },
    async sections(pgid) { return store.sections[pgid] ?? []; },
    async tasks(pgid) {
      return store.tasks
        .filter((t) => memb(t).project.gid === pgid)
        .map((t) => ({ ...t, section: secc(memb(t).section.gid) }));
    },
    async complete(gid, completed) {
      const t = store.tasks.find((x) => x.gid === gid); if (!t) throw new Error('tarea no encontrada');
      t.completed = !!completed; return t;
    },
    async addStory(gid, texto) {
      const t = store.tasks.find((x) => x.gid === gid); if (!t) throw new Error('tarea no encontrada');
      (t.stories ||= []).push({ text: texto }); return { ok: true };
    },
    async moveSection(gid, pgid, seccionNombre) {
      const t = store.tasks.find((x) => x.gid === gid); if (!t) throw new Error('tarea no encontrada');
      const s = (store.sections[pgid] ?? []).find((x) => x.name === seccionNombre);
      if (!s) throw new Error(`sección «${seccionNombre}» no existe en el proyecto`);
      t.memberships = [{ project: { gid: pgid }, section: { gid: s.gid } }];
      return t;
    },
  };
}
