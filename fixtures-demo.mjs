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
  tags: [{ gid: 'tg-proceso', name: 'En proceso' }], // como el workspace real: «En proceso» ya existía
  subtasks: [],
};
const CR = { gid: 'u-cristian', name: 'Cristian' };
const CC = { gid: 'u-claude', name: 'Claude Code' };
const ER = { gid: 'u-erick', name: 'Erick' };
let n = 0;
function T(project, section, name, due, assignee, completed = false) {
  store.tasks.push({
    gid: `t-${++n}`, name, completed, due_on: due, assignee, notes: '', tags: [],
    memberships: [{ project: { gid: project }, section: { gid: section } }],
  });
}
const tareaOD = (gid) => store.tasks.find((x) => x.gid === gid) || store.subtasks.find((x) => x.gid === gid);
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
        .map((t) => ({
          ...t, section: secc(memb(t).section.gid), tags: (t.tags || []).map((g) => store.tags.find((x) => x.gid === g)).filter(Boolean),
          num_subtasks: store.subtasks.filter((s) => s.parent === t.gid).length,
          num_completed_subtasks: store.subtasks.filter((s) => s.parent === t.gid && s.completed).length,
        }));
    },
    async complete(gid, completed) {
      const t = tareaOD(gid); if (!t) throw new Error('tarea no encontrada');
      t.completed = !!completed; return t;
    },
    async tags() { return store.tags.map((x) => ({ ...x })); },
    async createTag(nombre) {
      if (store.tags.find((x) => x.name === nombre)) throw new Error('etiqueta duplicada');
      const t = { gid: `tg-${store.tags.length + 1}-${Math.random().toString(36).slice(2, 6)}`, name: nombre }; store.tags.push(t); return { ...t };
    },
    async ensureTag(nombre) {
      const hay = store.tags.find((x) => x.name === nombre);
      return hay ? hay.gid : (await this.createTag(nombre)).gid;
    },
    async addTag(tareaGid, tagGid) {
      const t = tareaOD(tareaGid); if (!t) throw new Error('tarea no encontrada');
      (t.tags ||= []).push(tagGid); if (!store.tags.find((x) => x.gid === tagGid)) throw new Error('etiqueta no existe');
    },
    async removeTag(tareaGid, tagGid) {
      const t = tareaOD(tareaGid); if (!t) throw new Error('tarea no encontrada');
      t.tags = (t.tags || []).filter((g) => g !== tagGid);
    },
    async setNotes(gid, notes) { const t = tareaOD(gid); if (!t) throw new Error('tarea no encontrada'); t.notes = notes; return t; },
    async renameTask(gid, nombre) { const t = tareaOD(gid); if (!t) throw new Error('tarea no encontrada'); t.name = nombre; return t; },
    async setDue(gid, due) { const t = tareaOD(gid); if (!t) throw new Error('tarea no encontrada'); t.due_on = due || null; return t; },
    async assignTask(gid, userGid) {
      const t = tareaOD(gid); if (!t) throw new Error('tarea no encontrada');
      t.assignee = !userGid ? null : (userGid === store.usuario.gid ? store.usuario : { gid: userGid, name: userGid });
      return t;
    },
    async detail(gid) {
      const t = tareaOD(gid); if (!t) throw new Error('tarea no encontrada');
      return {
        ...t, tags: (t.tags || []).map((g) => ({ name: store.tags.find((x) => x.gid === g)?.name })).filter((x) => x.name),
        num_subtasks: store.subtasks.filter((s) => s.parent === gid).length,
      };
    },
    async subtasks(gid) { return store.subtasks.filter((s) => s.parent === gid).map((s) => ({ ...s })); },
    async addSubtask(gid, nombre) {
      if (!tareaOD(gid)) throw new Error('tarea no encontrada');
      const s = { gid: `st-${store.subtasks.length + 1}`, parent: gid, name: nombre, completed: false, due_on: null, assignee: null };
      store.subtasks.push(s); return s;
    },
    async addStory(gid, texto) {
      const t = tareaOD(gid); if (!t) throw new Error('tarea no encontrada');
      (t.stories ||= []).push({ text: texto, created_at: new Date().toISOString(), created_by: store.usuario });
      return { ok: true };
    },
    async stories(gid) {
      const t = tareaOD(gid); if (!t) throw new Error('tarea no encontrada');
      return (t.stories || []).map((s, i) => ({ gid: `story-${gid}-${i}`, text: s.text, created_at: s.created_at, created_by: s.created_by || store.usuario }));
    },
    // notificaciones demo: una sola, apuntando a la primera tarea del store. read=true si ya
    // se marcó leída (marcarNotifLeida) o si el usuario ya abrió la ficha de esa tarea.
    async notifications() {
      const t = store.tasks[0];
      if (!t) return [];
      const leidas = store.notifLeidas || (store.notifLeidas = new Set());
      return [{
        gid: 'notif-demo-1', created_at: new Date().toISOString(),
        read: leidas.has('notif-demo-1'),
        entity: { resource: { gid: t.gid, name: t.name, assignee: t.assignee ? { name: t.assignee.name } : null } },
        created_by: { name: store.usuario.name, gid: store.usuario.gid },
      }];
    },
    // marcar leída en el mock: se guarda read=true para que el badge baje de verdad
    async marcarNotifLeida(gid) { (store.notifLeidas ||= new Set()).add(gid); return { ok: true }; },
    async createTask({ nombre, proyecto_gid, due, seccion }) {
      const p = proy(proyecto_gid); if (!p) throw new Error('proyecto no encontrado');
      const secs = store.sections[proyecto_gid] ?? [];
      const s = seccion ? secs.find((x) => x.name === seccion) : secs[0];
      if (seccion && !s) throw new Error(`sección «${seccion}» no existe en el proyecto`);
      const t = { gid: `t-${++n}`, name: nombre, completed: false, due_on: due || null, assignee: store.usuario, notes: '', tags: [], memberships: [{ project: { gid: proyecto_gid }, section: { gid: s?.gid } }] };
      store.tasks.push(t); return t;
    },
    async setProject(gid, pgid) {
      const t = store.tasks.find((x) => x.gid === gid); if (!t) throw new Error('tarea no encontrada');
      const p = proy(pgid); if (!p) throw new Error('proyecto no encontrado');
      const secs = store.sections[pgid] ?? [];
      t.memberships = t.memberships.filter((m) => m.project.gid !== pgid).concat([{ project: { gid: pgid }, section: { gid: secs[0]?.gid ?? null } }]);
      return { ok: true };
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
