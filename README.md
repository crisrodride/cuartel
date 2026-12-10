# Cuartel (antes «Matriz») — clon de las pantallas de Asana que usamos

> **Nombre de la app: Cuartel** (06-dic). PWA instalable: la vista servida (`variantes/a-tabla.html`)
> lleva `manifest` + `apple-touch-icon` + botón 🔔 de avisos push. Nombre de app; el proyecto de
> Asana sigue llamándose «Matriz de prioridades» y la pestaña «Matriz» es el cuadrante. Si a
> Cristian no le convence: cambiar en `manifest.webmanifest`, `<title>`/`<h1>` de `a-tabla.html`,
> título de `sw.js`, login y `notificar()` de `server.mjs`.

Remo para no pagar Asana: lee/escribe en el Asana real por API y pinta solo lo nuestro
(matriz de prioridades con Regla del 3, aprobaciones con botón sobre «Bloqueado por
Cristian», cartera verde/amarillo/rojo y objetivos del millón). Copiamos la interfaz
de Asana sin escrúpulos; el código y la BD son nuestros.

## Cómo se arranca
`./start.sh` → http://localhost:8878/ (clave en `data/auth.txt`, usuario carda).
Desde el portátil: `./start-tunel.sh` → URL pública trycloudflare (efímera; fija cuando
haya API token de Cloudflare → matriz.solvex.works). El enlace real de hoy está en `/tmp/matriz-tunel.log`.
Sin `data/token.txt` funciona en modo demo (fixtures con forma de Asana).
Token real: Ajustes de Asana → API → «nuevo token», y se pega en la pestaña Objetivos
o `POST /api/token`. `npm test` corre el E2E contra el mock (`scripts/mock-asana.mjs`).

## Usuarios (06-dic)
Login con usuario + clave en `data/usuarios.json` (600, no comiteado): `carda` (Cristian,
admin, lo ve todo) y `erick` (vista `limitada`: solo sus proyectos —Agentes— y lo asignado
a sus alias de Asana: `Erick`, `afloridoromero`). Cookie `uid.exp.hmac`; la cookie vieja
`exp.hmac` sigue valiendo como admin (nadie se desloguea). Para añadir a alguien: un objeto
más al JSON y `kill $(cat data/server.pid)` (el supervisor relanza). El push se guarda por
usuario; los avisos de «te tocan decisiones» van al admin y los de asignaciones/vencidas a
cada usuario limitado. La sección «Bloqueado por Cristian» sigue hardcodeada en config.

## Ronda CTO (04-dic) y fixes aplicados
Feedback completo en `docs/feedback-cto.md`. Verificados y arreglados el mismo día:
- P0-1: `/projects` pasa `workspace` si se define en config (con token real, poner ahí el GID del workspace).
- P0-2: `sync()` ya borra del espejo las tareas desaparecidas (`borradas` en la respuesta).
- P1-3: `POST /api/token` valida `me()` antes de conmutar + `DELETE /api/token` para volver a demo.
- P1-4: timeout 15 s + reintento en 429/5xx; mutex de sync; `last_sync_error` en `/api/estado`.
- P2-5: clave con `:` admitida, `hoy()` en hora de Madrid, `auth.txt` a 600, config admite copia en `data/`.
Smoke ampliado a 18 checks (fantasma borrado + auth real). Abiertos: prueba contra app.asana.com con token (depende de Cristian), webhook en vez de poll, decisión sobre Notion.

## Ronda «no salen todas las tareas» (04-dic noche)
- El proyecto real se llama **«Matriz de prioridades»**, no «Matriz»: los nombres de
  config ahora se emparejan por substring (y las secciones de los cuadrantes por
  palabras clave «urgente/importante», tolerando sus 6 variantes en Asana).
- Pestaña nueva **«Todas»**: búsqueda + filtro por proyecto; la cartera es clicable
  (abre Todas filtrada). El board devuelve `tareas` abiertas para poder filtrar en cliente.
- `projects()` con paginación por offset y el espejo se limpia contra TODO lo visto
  (antes dejaba huérfanas de proyectos sacados de la lista).

## Avisos (portátil + móvil)
Web Push con `web-push` v4 + `sw.js`. En cada dispositivo: abrir el panel por el
túnel HTTPS y pulsar **🔔** → permitir notificaciones. El servidor avisa cuando
sube el número de tareas en «Decide» (comparando con `avisado_bloqueados` en meta
tras cada sync). Claves VAPID en `data/vapid.json` (600). Suscripciones en tabla
`suscripciones`; 404/410 limpian la suscripción muerta. En iOS el push solo funciona
con el panel añadido a pantalla de inicio (PWA).

## Ronda Claude Code desde el vault (04-dic, 00:40)
- **Variantes de vista para elegir**: `/variante/a` (tabla tipo Asana) y `/variante/b` (tablero + ficha lateral).
  Mismo `/api/board`, sin tocar el contrato; capturas en `docs/capturas/`. `index.html` no cambia hasta que Cristian elija.
- **El token NO caduca a la hora**: `data/token.txt` es un token de acceso personal de Asana (empieza por `2/`),
  que no caduca. Comprobado: pegado a las 21:15 y sincronizando bien a las 00:24. La «nube» del JWT de 1 h era falsa.
- **Objetivos**: la semilla traía cifras inventadas (512.400 € de 1 M, Rentals 260.000…) y se pintaban como reales.
  Puestas a 0 en la BD (copia en `data/matriz-antes-objetivos-2026-12-04.db`) y semilla a 0. La cifra real la pone Cristian.
- **Sync cada 3 min** (`minutosSync: 3`) en lugar de webhook: ~45 llamadas por sync, ~15/min, lejos del límite de 150/min.
  El webhook exigiría abrir un agujero en Cloudflare Access para que Asana entre; no compensa para un panel de una persona.
- **Dominio fijo**: `matriz.solvex.works` ya enruta por el túnel con nombre del DGX (`~/.cloudflared/config.yml`, el mismo de
  `dgx.solvex.works`) hacia `172.17.0.3:8878`, con Cloudflare Access obligatorio. Da 403 hasta que Cristian añada el
  hostname a la aplicación de Access «dgx». Cuando funcione, apagar el túnel trycloudflare de :8878 (público, solo con clave).
- `data/vapid.json` (clave privada de los avisos) está en git desde dd72c91: sin remoto, no ha salido de aquí; sacado del índice.

## Decisión de vista (05-dic 01:52)
**Gana la variante A.** Pendiente de remate en `docs/brief-claude-code-2.md` (traspasado al vault):
estado «En proceso» persistido en Asana, subtareas, chip de proyecto en la Matriz; calendario el
último. Fuera: timeline, varios responsables y Notion (cerrado: no conectar).

## Fiabilidad: supervisor + watchdog (05-dic)
El panel moría en silencio cada pocas horas (13 reinicios en 2 días, sin stack → pinta
SIGKILL/OOM; el DGX va a 107 GB usados de 124). Desde 05-dic 17:50 (GMT+4):
- `supervisa.sh` envuelve a `node server.mjs` y lo relanza en ~3s si muere; anota el
  código de salida en `/tmp/matriz-supervisor.log` (137=OOM/SIGKILL, 143=SIGTERM).
- `start.sh` ahora levanta el supervisor (pid en `data/supervisor.pid`), no node directo.
- `vigila-matriz.sh` lo lanza la automatización «Paneles en pie» cada 15 min (job
  `18584d49`): cubre supervisor muerto, node colgado y reinicio del contenedor; log en
  `/tmp/vigila-matriz.log`. Probado matando node y el supervisor: renace en 3-4s.
Causa raíz (corregida el 05-dic noche, `memory.max` en realidad es `max` — no hay
tope de 4 GiB en el contenedor): **el host del DGX pasa apuro de memoria** (swap
12/16 GB) y OpenClaw lanza cada exec con `oom_score_adj=1000` por diseño (los hijos
son los sacrificables, docs/platforms/linux.md). Los paneles, nacidos de un exec, eran
los candidatos nº1 del OOM-killer del host: `memory.events` → `oom_kill 5`. Fix gratis:
lanzarlos con `OPENCLAW_CHILD_OOM_SCORE_ADJ=0` en el env del spawn (la automatización
«Paneles en pie» lo pasa en el `exec()` del script) — verificado end-to-end: matando
la pila, renace con adj=0. Sumado a `--max-old-space-size=192` + handlers de señal en
server.mjs. Ojo: si el host se aprieta de verdad, a adj=0 el killer mira el tamaño y el
gateway (2,3 GB) pesa más que los paneles (~200 MB); el problema de fondo es qué ocupa
107 GB en el host, fuera de este contenedor.

## Lote 07-dic — crear tareas + dependencias
- **Crear tarea** (botón `+ Tarea` admin, tecla `n`, modal con título/proyecto/sección/fecha): `POST /api/tareas` → Asana sí permite crear en plan gratis. `asana.mjs.createTask` + mock + smoke.
- **Dependencias** (campo propio de Cuartel, la API de Asana no las da en plan gratis): tabla SQLite `dependencias`, `POST /api/tarea/:gid/dependencias` (valida existencia, no self, sin ciclos DFS, máx 12). El board marca `bloqueada` 🔒 en la fila; la ficha lista dependencias y permite editarlas con buscador. Sobreviven a la sync (local) y se limpian solas si Asana borra la tarea.
- Verificación: `node scripts/smoke.mjs` (añade 11 checks nuevos) + `node scripts/ui-nueva.mjs` (Chromium real: 12 checks de modal/tecla/candado/dependencias en ficha). Producción (8878) reiniciado y con las rutas nuevas vivas.

## Seguridad y copias (09-dic)
El panel mira a internet (`matriz.solvex.works`), así que:
- **Cuerpo máximo de 1 MB** en cualquier POST (`cuerpo()`): más grande → 413.
- **Rate limit en memoria**: login 12 fallos por IP cada 10 min (el contador se resetea al acertar) → 429 con mensaje; formularios públicos 10 envíos por IP y slug cada 10 min → 429.
- **Cookie de sesión con `Secure`** (el sitio vive detrás de Cloudflare en HTTPS; en `http://localhost` los navegadores también la aceptan).
- **`POST/DELETE /api/token` solo-admin**: antes cualquier usuario logueado (p.ej. Erick) podía cambiar el token de Asana.
- **Copia diaria del espejo**: `scripts/backup-db.mjs` hace checkpoint del WAL, copia a `data/backups/matriz-AAAA-MM-DD.db` y deja 7. La BD guarda lo que Asana NO tiene (dependencias, responsables, decisiones, objetivos, formularios, intake). Cron del host:
  `30 4 * * * docker exec openclaw-piloto node /workspace/constructor/proyectos/matriz/scripts/backup-db.mjs >> /tmp/matriz-backup.log 2>&1`

## Stripe: cobrar de verdad (10-dic)
Checkout de Stripe (modo suscripción, EUR) para los planes **Pro 9 €/mes** y **Equipo 19 €/mes**:
`GET /stripe/checkout?plan=pro|equipo` crea la sesión y redirige; el webhook `POST /webhook/stripe`
verifica la firma HMAC sobre el cuerpo EXACTO y guarda el plan en el usuario; `/stripe/ok` revalida
la sesión contra la API de Stripe (nunca por palabra del navegador). `customer.subscription.deleted`
baja a «solo». Claves en `data/stripe.json` `{secret, webhook}` (o env `STRIPE_SECRET_KEY` /
`STRIPE_WEBHOOK_SECRET`) — **sin ese fichero el checkout responde 503**. El webhook tiene que estar
registrado en Stripe apuntando a `https://matriz.solvex.works/webhook/stripe`.

## Registro público y administración de usuarios (10-dic)
- `/registro` crea cuentas nuevas al momento (vista `limitada`); `/precios` es pública y los CTA
  cambian según `stripeActivo()`.
- El admin ya no edita `data/usuarios.json` a mano: `GET/POST /api/usuarios`,
  `PATCH/DELETE /api/usuario/:id` (proyectos, vista, plan) y `POST /api/usuario/:id/clave`.
  Solo-admin, con rate limit de creación. La UI de gestión es el modal «Equipo» (menú del admin):
  crear, borrar, cambiar clave, proyectos, vista y plan desde la propia app.

## UX de primer uso (10-dic)
- Primera visita de un admin sin tareas: se abre el modal «Nueva tarea» (el paso más corto a valor).
- El usuario limitado recibe un onboarding distinto («pide proyectos a Cristian» + botón
  sincronizar), porque no puede crear tareas (el token de Asana es del admin).
- «?» abre la lista de atajos de teclado; los avisos push se auto-suscriben si el navegador ya
  concedió permiso (el prompt nativo solo se muestra una vez).

## Qué falta
**Los pendientes vivos están en el vault**: `/workspace/buzon/enviado/2026-12-04-2245-constructor-pendientes-matriz.md`
(vista y funciones → Claude Code desde el vault; infraestructura → Constructor). Brief completo
para Claude Code: `docs/brief-claude-code.md`. En corto: webhook de Asana en vez de sync periódico,
decidir qué pasa con Notion y URL fija (API token de Cloudflare → matriz.solvex.works). Dos nubes
a vigilar: URL del túnel efímera (el token de Asana NO caduca: era un PAT). Esto lo despliega Claude Code cuando sea producto.
