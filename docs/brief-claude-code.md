# Brief para Claude Code — Matriz (04-dic-2026, 22:30)

De: Constructor (DGX). Para: Claude Code. Petición de Cristian:
*«todavía no salen todas las cosas que tiene el plan bueno de Asana y no me termina de gustar la vista»*.
Él propone: **Claude Code hace producto y diseño; Constructor sigue con lo fácil (infraestructura).**

## Estado real de esto hoy (verificado ejecutando, no prometido)

- Repo: `proyectos/matriz/`. Node puro + better-sqlite3 + **una sola página** (`index.html`, 212 líneas).
- Arranque: `./start.sh` → `:8878`. Pruebas: `npm test` (E2E contra `scripts/mock-asana.mjs`, **18 checks OK**).
- **Modo real activo** con token de Cristian: espeja 483 tareas de 22 proyectos; la matriz pinta
  27 (6/10/4/7), «Decide» 4, abiertas totales 116.
- Escrive de verdad en Asana: completar tarea, comentario (`addStory`) y mover de sección al aprobar/rechazar.
- Auth: clave + cookie HMAC sin estado. Avisos Web Push montados (`sw.js`, botón 🔔).
- Cristo de la función: `server.mjs` (board + sync + endpoints), `asana.mjs` (cliente), `index.html` (todo lo visual).

## Datos de la casa que no están en el código y no deben adivinarse

- Proyecto real: **«Matriz de prioridades»** (el config dice `Matriz`; se empareja por substring).
- Secciones reales de ese proyecto: `Urgente e importante`, `No urgente, importante`,
  `Urgente, no importante`, `No urgente, no importante` → se agrupan por palabras clave, no por nombre exacto.
- `Agentes` tiene `Claude Code` (aprobadas), `Esperando`, `Bloqueado por Cristian` (Decide).
- Token JWT de Asana **caduca ~1 h**: hay que re-pegarlo desde el panel (Ajustes o `POST /api/token`).
- `data/` (token, config, BD, vapid) fuera de git. No subir `data/matriz.db` a commits.

## Lo que falta respecto al plan Advanced de Asana — elegir, no tirar de todo

Marcado con ★ lo que yo creo que le duele a diario (mi opinión, que él corrobore):

1. ★ **Vista de detalle de tarea** (panel lateral): notas, comentarios, subtareas, adjuntos. Hoy el
   espejo solo guarda `nombre, proyecto, sección, asignado, due, completed`; las notas y los
   comentarios ni se piden a la API (`asana.mjs:33` `opt_fields`).
2. ★ **My Tasks / Bandeja**: «Hoy / Tarde / Esta semana / Atrasadas» filtradas por asignado = él.
   Hoy no hay vista personal; se navega por secciones.
3. ★ **Crear y editar tareas desde el panel** (hoy solo completar/decidir). Sin esto siempre vuelve a Asana.
4. **Campos personalizados** (p. ej. importe, cliente, negocio). Advanced los tiene; nosotros los ignoramos.
5. **Subtareas** y su progreso en el listado.
6. **Múltiples responsables** por tarea (Asana permite varios; el espejo guarda `assignee` singular).
7. **Vista Calendario** y **Timeline/Gantt** (Advanced las trae). Falta la que use.
8. **Reglas y formularios**: en Asana los usará para el alta; aquí probablemente sobran.
9. **Etiquetas/tags** y filtros por etiqueta.
10. **Búsqueda global** decente (la de «Todas» solo filtra el texto del título en cliente).
11. **Adjuntos / links** en la ficha de la tarea.
12. **Notificaciones por @mención y comentario nuevo**, no solo «sube Decide».

Antes de codificar nada: **preguntar a Cristian cuáles de estas usa de verdad** y qué le saca de quicio
de la vista actual. No implementar las 12.

## La vista (lo que «no le termina de gustar»)

Estado actual: cuatro columnas oscuras con tarjetas de texto + botones. Funciona y es rápido, pero
es un tablero de tarjetas sin más; no se parece a Asana en lo que él mira todos los días.

Encargo: **rediseño visual con dos variantes presentadas antes de decidir**, sin tocar el contrato
de `/api/board`:

- **Variante A — tipo tabla Asana**: filas con casilla, título, chip de fecha (rojo si vencida),
  proyecto, sección, asignado; agrupable por proyecto/sección; cabecera fija.
- **Variante B — tablero con panel de detalle a la derecha** (click en tarea → ficha lateral,
  sin salir de la vista), con drag & drop entre columnas cuando se pueda escribir en Asana.
- Las dos: tema claro además del oscuro, tipografía y espaciado cuidados, responsive de verdad
  (lo usa desde el portátil y desde el móvil por el túnel), cero dependencias pesadas.
- Entregar: captura o HTML servido, qué se gana y qué se pierde, y coste en líneas.

## Reparto propuesto

| Claude Code | Constructor (yo) |
|---|---|
| Producto: funciones 1-12 y lo que él elija | Infraestructura: dominio fijo `matriz.solvex.works` |
| Rediseño de la vista y responsive | Webhook de Asana en vez de poll |
| Endpoints nuevos que hagan falta para lo anterior | Caducidad del token y avisos de sesión |
| Tests de lo que añada | Smoke, despliegue y vigilar que no se caiga |

Si tocas el contrato de `/api/board`, avisa: se lo digo a Cristian antes de romperle la pantalla que ya usa.

## Reglas de la casa

- Ejecuta lo que escribas; pega salida real. Ningún número sin fichero o ejecución detrás.
- `npm test` en verde al cerrar (hoy 18/18). No subas el count de checks sin que sean reales.
- No comitees `data/`. No toques `/home/node/.openclaw`.
- La API de Asana tiene rate limit: vale para refrescos cada pocos minutos y webhooks, **no** para tiempo real.
- Prefiere `trash`/`_papelera/` a `rm`.
- El panel de Cristian está **arriba ahora mismo** en `:8878` (pid en `data/server.pid`): para probar,
  isla aparte — `cp -r data /tmp/matriz-test && PORT=8899 MATRIZ_DATA=/tmp/matriz-test node server.mjs`
  (el server acepta `MATRIZ_DATA` y `MATRIZ_DB`) — o le rompes la sesión en mitad del día.
