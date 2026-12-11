// asana.mjs — cliente mínimo de la API de Asana (app.asana.com/api/1.0).
// Solo lo que necesita el panel: proyectos, secciones, tareas, completar, comentar, mover de sección.
import { demoFuente } from './fixtures-demo.mjs';

// timeout de 15s; los GET reintentan (corte/5xx) y los POST solo en 429 (que no ejecuta la creación).
// Un 5xx en POST lo resuelve arriba findRecent(): Asana a veces crea la tarea y responde mal.
async function req(base, tok, method, p, body) {
  const MAX = method === 'GET' ? 3 : 1;
  for (let intento = 0; ; intento++) {
    try {
      const res = await fetch(base + p, {
        method,
        headers: { Authorization: `Bearer ${tok}`, 'Content-Type': 'application/json' },
        body: body ? JSON.stringify(body) : undefined,
        signal: AbortSignal.timeout(15000),
      });
      if (res.status === 429 && intento < MAX) {
        const rs = Number(res.headers.get('retry-after')) || 1.2;
        await new Promise((ok) => setTimeout(ok, Math.min(rs * 1000, 6000)));
        continue;
      }
      if (res.status >= 500 && method === 'GET' && intento < MAX) {
        await new Promise((ok) => setTimeout(ok, 1200 * (intento + 1)));
        continue;
      }
      const j = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(`${method} ${p} -> ${res.status} ${JSON.stringify(j).slice(0, 200)}`);
      return j;
    } catch (e) {
      if (method === 'GET' && intento < MAX && ['TimeoutError', 'AbortError', 'TypeError'].includes(e?.name)) {
        await new Promise((ok) => setTimeout(ok, 300));
        continue;
      }
      throw e;
    }
  }
}

function asanaFuente({ token, base, workspace }) {
  const OPT = 'opt_fields=gid,name,completed,due_on,assignee.gid,assignee.name,tags.gid,tags.name,num_subtasks,num_completed_subtasks,memberships.project.gid,memberships.section.gid,memberships.section.name';
  let tagsCache = null; // nombre -> gid; se rellena al primer uso (barato: una llamada por proceso)
  return {
    modo: 'real',
    async me() { const j = await req(base, token, 'GET', '/users/me'); return j.data; },
    // la API real pide workspace (o created_by); si CFG no lo tiene se intenta sin él y el error dira que falta
    async projects() {
      const out = []; let offset = null;
      do {
        const j = await req(base, token, 'GET', `/projects?limit=100${workspace ? `&workspace=${encodeURIComponent(workspace)}` : ''}${offset ? `&offset=${encodeURIComponent(offset)}` : ''}`);
        out.push(...j.data);
        offset = j.next_page?.offset ?? null;
      } while (offset && out.length < 2000);
      return out;
    },
    async sections(pgid) { const j = await req(base, token, 'GET', `/projects/${pgid}/sections?limit=100`); return j.data; },
    async tasks(pgid) {
      const out = []; let offset = null;
      do {
        const j = await req(base, token, 'GET', `/projects/${pgid}/tasks?${OPT}${offset ? `&offset=${encodeURIComponent(offset)}` : ''}`);
        out.push(...j.data);
        offset = j.next_page?.offset ?? null;
      } while (offset && out.length < 2000);
      // resolver nombre de sección por gid (las tareas solo traen el gid en memberships)
      const secs = await this.sections(pgid);
      const porNombre = Object.fromEntries(secs.map((s) => [s.gid, s.name]));
      return out.map((t) => {
        const m = (t.memberships || []).find((x) => x.project?.gid === pgid) || t.memberships?.[0];
        t.section = { gid: m?.section?.gid, name: porNombre[m?.section?.gid] ?? m?.section?.name ?? null };
        return t;
      });
    },
    async complete(gid, completed) { const j = await req(base, token, 'PUT', `/tasks/${gid}`, { data: { completed: !!completed } }); return j.data; },
    // Los Custom Fields no existen en plan gratis (402): el estado viaja en ETIQUETAS del workspace.
    async ensureTag(nombre) {
      if (!workspace) throw new Error('hace falta CFG.workspace para gestionar etiquetas');
      if (!tagsCache) {
        tagsCache = new Map();
        let offset = null;
        do {
          const j = await req(base, token, 'GET', `/workspaces/${workspace}/tags?opt_fields=name,gid&per_page=100${offset ? `&offset=${encodeURIComponent(offset)}` : ''}`);
          for (const t of j.data) tagsCache.set(t.name, t.gid);
          offset = j.next_page?.offset ?? null;
        } while (offset);
      }
      if (tagsCache.has(nombre)) return tagsCache.get(nombre);
      const j = await req(base, token, 'POST', `/workspaces/${workspace}/tags`, { data: { name: nombre } });
      tagsCache.set(nombre, j.data.gid);
      return j.data.gid;
    },
    // Asana pide {"data": {"tag": gid}} (objeto con la clave del recurso), no un escalar
    async addTag(tareaGid, tagGid) { await req(base, token, 'POST', `/tasks/${tareaGid}/addTag`, { data: { tag: tagGid } }); },
    async removeTag(tareaGid, tagGid) { await req(base, token, 'POST', `/tasks/${tareaGid}/removeTag`, { data: { tag: tagGid } }); },
    async setNotes(gid, notes) { const j = await req(base, token, 'PUT', `/tasks/${gid}`, { data: { notes } }); return j.data; },
    async renameTask(gid, nombre) { const j = await req(base, token, 'PUT', `/tasks/${gid}`, { data: { name: nombre } }); return j.data; },
    async setDue(gid, due) { const j = await req(base, token, 'PUT', `/tasks/${gid}`, { data: { due_on: due || null } }); return j.data; },
    async assignTask(gid, userGid) { const j = await req(base, token, 'PUT', `/tasks/${gid}`, { data: { assignee: userGid || null } }); return j.data; },
    async detail(gid) { const j = await req(base, token, 'GET', `/tasks/${gid}?opt_fields=gid,name,notes,completed,due_on,assignee.name,tags.name,num_subtasks`); return j.data; },
    async subtasks(gid) { const j = await req(base, token, 'GET', `/tasks/${gid}/subtasks?opt_fields=gid,name,completed,due_on,assignee.name&per_page=100`); return j.data; },
    async addSubtask(gid, nombre) { const j = await req(base, token, 'POST', `/tasks/${gid}/subtasks`, { data: { name: nombre } }); return j.data; },
    async addStory(gid, texto) { await req(base, token, 'POST', `/tasks/${gid}/stories`, { data: { text: texto } }); return { ok: true }; },
    // crear tareas sí funciona en plan gratis (lo que no hay son dependencias ni custom fields)
    async createTask({ nombre, proyecto_gid, due, asignado, seccion }) {
      const data = { name: nombre, projects: [proyecto_gid] };
      if (due) data.due_on = due;
      data.assignee = asignado || (await this.me().then((u) => u.gid).catch(() => undefined)) || undefined;
      const j = await req(base, token, 'POST', '/tasks', { data });
      if (seccion) await this.moveSection(j.data.gid, proyecto_gid, seccion);
      return j.data;
    },
    // red de seguridad tras un POST /tasks que respondió mal: ¿la creó igual Asana?
    // busca por nombre en el proyecto y devuelve la recién creada (< 5 min), o null.
    async findRecent(nombre, pgid) {
      try {
        const j = await req(base, token, 'GET', `/projects/${pgid}/tasks?search=${encodeURIComponent(nombre)}&opt_fields=gid,name,created_at&per_page=20`);
        const corte = Date.now() - 5 * 60e3;
        const candidatas = (j.data || []).filter((t) => t.name === nombre && t.created_at && Date.parse(t.created_at) > corte);
        candidatas.sort((a, b) => Date.parse(b.created_at) - Date.parse(a.created_at));
        return candidatas[0] || null;
      } catch { return null; }
    },
    // comentarios tipo Asana: el filtro type=comment deja fuera los eventos del registro
    async stories(gid) { const j = await req(base, token, 'GET', `/tasks/${gid}/stories?type=comment&opt_fields=gid,text,created_at,created_by.name&per_page=50`); return j.data; },
    // notificaciones reales de Asana: las que el token (dueño del workspace) tiene pendientes.
    // opt_fields traen la tarea y quién la generó para poder atribuir y enlazar.
    async notifications() {
      const j = await req(base, token, 'GET', '/notifications?opt_fields=gid,created_at,read,primary_subset,secondary_subset,action,resource_type,entity.resource.gid,entity.resource.name,entity.resource.assignee.name,created_by.name,created_by.gid&limit=25');
      return j.data || [];
    },
    // marcar una notificación como leída en Asana (PATCH /notifications/:gid con {data:{read:true}}).
    // Si Asana no expone la ruta con este token, el error lo absorbe quien la llame.
    async marcarNotifLeida(gid) {
      await req(base, token, 'PATCH', `/notifications/${gid}`, { data: { read: true } });
      return { ok: true };
    },
    // mover a otro proyecto: la API no tiene setProject; se rehace el array de memberships
    // conservando los otros proyectos y se deja en la primera sección del nuevo.
    async setProject(gid, pgid) {
      const secs = await this.sections(pgid);
      const j = await req(base, token, 'GET', `/tasks/${gid}?opt_fields=memberships.project.gid,memberships.section.gid`);
      const memberships = (j.data.memberships || [])
        .filter((m) => m.project?.gid !== pgid)
        .map((m) => ({ project: m.project.gid, section: m.section?.gid }))
        .concat([{ project: pgid, section: secs[0]?.gid ?? null }]);
      await req(base, token, 'PUT', `/tasks/${gid}`, { data: { memberships } });
      return { ok: true };
    },
    // PUT memberships reemplaza las membresías: conservamos las de otros proyectos y cambiamos la sección de este
    async moveSection(gid, pgid, seccionNombre) {
      const secs = await this.sections(pgid);
      const s = secs.find((x) => x.name === seccionNombre);
      if (!s) throw new Error(`sección «${seccionNombre}» no existe en el proyecto de Asana`);
      const j = await req(base, token, 'GET', `/tasks/${gid}?opt_fields=memberships.project.gid,memberships.section.gid`);
      const memberships = (j.data.memberships || [])
        .filter((m) => m.project?.gid !== pgid)
        .map((m) => ({ project: m.project.gid, section: m.section?.gid }))
        .concat([{ project: pgid, section: s.gid }]);
      await req(base, token, 'PUT', `/tasks/${gid}`, { data: { memberships } });
      return { ok: true, section: s.name };
    },
  };
}

export function crearFuente({ token, base = 'https://app.asana.com/api/1.0', workspace }) {
  return token ? asanaFuente({ token, base, workspace }) : demoFuente();
}
