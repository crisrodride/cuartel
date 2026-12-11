// mock-asana.mjs — servidor que imita la API de Asana sobre los fixtures demo.
// Para probar el cliente real (HTTP) sin token: ASANA_API=http://localhost:8999/1.0
import { createServer } from 'node:http';
import { demoFuente } from '../fixtures-demo.mjs';

const f = demoFuente();
const PORT = Number(process.env.MOCK_PORT || 8999);

const send = (res, code, obj, extra = {}) => { res.writeHead(code, { 'Content-Type': 'application/json', ...extra }); res.end(JSON.stringify(obj)); };

createServer(async (req, res) => {
  const u = new URL(req.url, 'http://x');
  const p = u.pathname.replace(/^\/1\.0/, '');
  let body = {};
  if (req.method !== 'GET') body = await new Promise((ok) => { let s = ''; req.on('data', (c) => (s += c)); req.on('end', () => ok(JSON.parse(s || '{}'))); });
  let m;
  if (req.method === 'GET' && p === '/users/me') return send(res, 200, { data: await f.me() });
  // webhooks: el panel se registra al arrancar; el mock los guarda en memoria
  if (p === '/webhooks' && req.method === 'GET') return send(res, 200, { data: globalThis.__wh = globalThis.__wh || [], next_page: null });
  if (p === '/webhooks' && req.method === 'POST') { const gid = String((globalThis.__wh = globalThis.__wh || []).length + 1); globalThis.__wh.push({ gid, target: body?.data?.target || body?.data?.path }); return send(res, 200, { data: { gid } }, { 'X-Hook-Secret': 'mocksec-' + gid }); }
  if ((m = p.match(/^\/webhooks\/(\S+)$/)) && req.method === 'DELETE') { globalThis.__wh = (globalThis.__wh || []).filter((x) => x.gid !== m[1]); return send(res, 200, { data: {} }); }
  if (req.method === 'GET' && p === '/projects') return send(res, 200, { data: await f.projects() });
  if ((m = p.match(/^\/workspaces\/([^/]+)\/tags$/))) {
    if (req.method === 'GET') return send(res, 200, { data: await f.tags(), next_page: null });
    if (req.method === 'POST') { const t = await f.createTag(body?.data?.name); return send(res, 200, { data: t }); }
  }
  // forma real de Asana: {"data": {"tag": gid}}; si viene otra cosa, error como el de verdad
  if ((m = p.match(/^\/tasks\/([^/]+)\/addTag$/)) && req.method === 'POST') { if (!body?.data?.tag) return send(res, 400, { errors: [{ message: 'tag: Missing input' }] }); await f.addTag(m[1], body.data.tag); return send(res, 200, { data: {} }); }
  if ((m = p.match(/^\/tasks\/([^/]+)\/removeTag$/)) && req.method === 'POST') { if (!body?.data?.tag) return send(res, 400, { errors: [{ message: 'tag: Missing input' }] }); await f.removeTag(m[1], body.data.tag); return send(res, 200, { data: {} }); }
  if ((m = p.match(/^\/tasks\/([^/]+)\/subtasks$/))) {
    if (req.method === 'GET') return send(res, 200, { data: await f.subtasks(m[1]), next_page: null });
    if (req.method === 'POST') return send(res, 200, { data: await f.addSubtask(m[1], body?.data?.name) });
  }
  if ((m = p.match(/^\/projects\/([^/]+)\/sections$/))) return send(res, 200, { data: await f.sections(m[1]) });
  if (p === '/tasks' && req.method === 'POST') {
    const t = await f.createTask({ nombre: body?.data?.name, proyecto_gid: body?.data?.projects?.[0], due: body?.data?.due_on, asignado: body?.data?.assignee, seccion: body?.data?.seccion });
    return send(res, 201, { data: t });
  }
  if ((m = p.match(/^\/projects\/([^/]+)\/tasks$/))) {
    const secs = await f.sections(m[1]);
    const porNombre = Object.fromEntries(secs.map((s) => [s.gid, s.name]));
    const tareas = (await f.tasks(m[1])).map((t) => ({
      gid: t.gid, name: t.name, completed: t.completed, due_on: t.due_on, assignee: t.assignee,
      tags: t.tags, num_subtasks: t.num_subtasks, num_completed_subtasks: t.num_completed_subtasks,
      memberships: [{ project: { gid: m[1] }, section: { gid: t.section?.gid ?? t.memberships[0].section.gid, name: porNombre[t.memberships[0].section.gid] } }],
    }));
    return send(res, 200, { data: tareas, next_page: null });
  }
  if ((m = p.match(/^\/tasks\/([^/]+)$/)) && req.method === 'GET') {
    const projs = await f.projects();
    const planos = (await Promise.all(projs.map(async (pr) => ({ pr, ts: await f.tasks(pr.gid) })))).flatMap((o) => o.ts.map((x) => ({ pr: o.pr, x })));
    const t = planos.find((o) => o.x.gid === m[1]);
    if (!t) return send(res, 404, { errors: [{ message: 'not found' }] });
    const d = await f.detail(m[1]);
    return send(res, 200, { data: { gid: m[1], name: d.name, notes: d.notes, completed: d.completed, due_on: d.due_on ?? null, tags: d.tags, num_subtasks: d.num_subtasks, memberships: [{ project: { gid: t.pr.gid }, section: { gid: t.x.memberships[0].section.gid } }] } });
  }
  if ((m = p.match(/^\/tasks\/([^/]+)$/)) && req.method === 'PUT') {
    const d = body.data || {};
    if ('completed' in d) await f.complete(m[1], d.completed);
    if ('name' in d) await f.renameTask(m[1], d.name);
    if ('notes' in d) await f.setNotes(m[1], d.notes);
    if ('due_on' in d) await f.setDue(m[1], d.due_on);
    if ('assignee' in d) await f.assignTask(m[1], d.assignee);
    if (Array.isArray(d.memberships)) {
      for (const mm of d.memberships) {
        const secs = await f.sections(mm.project);
        const s = secs.find((x) => x.gid === mm.section);
        if (s) await f.moveSection(m[1], mm.project, s.name);
      }
    }
    return send(res, 200, { data: { gid: m[1] } });
  }
  if ((m = p.match(/^\/tasks\/([^/]+)\/stories$/))) {
    if (req.method === 'GET') return send(res, 200, { data: await f.stories(m[1]), next_page: null });
    if (req.method === 'POST') {
      await f.addStory(m[1], body?.data?.text || '');
      return send(res, 200, { data: { gid: 'story-1' } });
    }
  }
  if (p === '/notifications' && req.method === 'GET') return send(res, 200, { data: await f.notifications(), next_page: null });
  return send(res, 404, { errors: [{ message: `mock: no existe ${req.method} ${p}` }] });
}).listen(PORT, () => console.log(`[mock-asana] :${PORT}`));
