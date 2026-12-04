# Feedback CTO — Matriz (04-dic-2026)

Revisión de remo, no de producto: la pregunta es si aguanta uso real, no si da para serie A.

**Verificado ejecutando, no leyendo:** `npm test` → 13/13 OK (contra tu mock). Servidor real
arriba con auth: `/` sin cookie → 302 a /login; `/api/board` sin cookie → 401; login con clave
mala → 401, buena → 302 + cookie; cookie forjada → 401; Basic con clave → 200, clave mala → 401.
Panel de 8878 vivo y como estaba.

## 1. Veredicto

**No se tira. Tampoco se usa aún con Asana real: está a una tarde de ser útil y a una semana de
dejarse encendido sin mirarlo.**

Lo bueno de verdad: espejo local en SQLite con lectura independiente de Asana (si Asana se cae,
el tablero sigue pintando lo último), escritas que van primero a Asana y luego al espejo, upserts
idempotentes, 700 líneas en total, y el smoke E2E existe — cosa que repos «serios» de esta casa
no tienen. La arquitectura (Node puro + better-sqlite3 + una página) es la correcta para lo que
es: no le falta framework, le sobra confianza en su mock.

Qué puedes hacer hoy: usarlo en demo para enseñar la idea, y pinchar el token real para ver
durante cuánto tiempo no te sale un 400 en la cara (ver P0-1).

- **S (una tarde):** P0-1 y P0-2 → modo real fiable.
- **M (1–2 días):** P1-4 y P1-3 → dejarlo corriendo contra Asana real una semana sin supervisión.
- **L (si algún día es producto):** PWA móvil, webhook de Asana en vez de poll, y la decisión
  Notion que el README ya aparca. P2-5 se paga solo cuando alguien distinto de ti vea el puerto.

## 2. Top 5 problemas

- **P0-1 · El cliente nunca ha hablado con Asana, y la primera llamada probablemente ya es 400 — esfuerzo S.**
  `asana.mjs:21`: `GET /projects?limit=100` sin parámetro `workspace`. La API real lo pide
  (o `created_by`); tu mock (`scripts/mock-asana.mjs`) se traga cualquier ruta, así que el
  13/13 demuestra que el mock funciona, no que la integración funcione. El modo «real» del smoke
  pasa contra 8999, no contra app.asana.com.
  Arreglo: `CFG.workspace` en config.json, pasarlo en la llamada, y una prueba real con token
  antes de celebrar nada. Riesgo de formato (nombres de sección por gid en `memberships`) ya está
  bien cubierto en `asana.mjs:29-34`; lo que no está probado es el contrato de entrada.

- **P0-2 · `sync()` promete borrar y no borra: fantasmas acumulados — esfuerzo S.**
  `server.mjs:68` dice literalmente «desaparecidas de Asana → fuera del espejo» y no hay ni un
  `DELETE` en todo `server.mjs` (grep: 0). Una tarea borrada en Asana vive eterna en SQLite:
  pinta semáforo a rojo de más en la cartera y, si le das a «decidir» sobre el fantasma,
  `addStory` contra un gid ya muerto revienta la aprobación a mitad de flujo. Arreglo: sellar
  cada sync (tabla meta con run_id o borrar por proyecto lo que no vino en la pasada).

- **P1-3 · Un token malo deja el panel k.o. sin salida por UI — esfuerzo S.**
  `server.mjs:221-224`: se escribe `token.txt` y se reemplaza `fuente` **antes** de validar.
  Si el token no vale, el 502 se devuelve, pero el panel se queda en modo «real» con tablero
  vacío, sync fallando cada 10 minutos para siempre, y sin forma de quitar el token desde la UI
  (no hay DELETE /api/token; hay que ir a editar `data/token.txt` a mano). Arreglo: validar
  `me()` antes de conmutar `fuente`, y rollback si el primer `sync()` falla.

- **P1-4 · La sync es un cañón sin cadencia ni protección contra 429 — esfuerzo M.**
  `asana.mjs:5-14`: `req()` no tiene timeout, ni backoff, ni reintento. Con Asana real, un 429 o
  un 502 aborta la sync a mitad y deja el espejo medio actualizado con una línea de log como
  único aviso. `server.mjs:201`: cada decisión dispara un `sync()` completo (1+N×2 llamadas) y el
  botón se espera la respuesta: con Asana lento, aprobar parece colgado, y si la sync final
  revientas ves error 500 cuando la aprobación ya se escribió en Asana. Y no hay mutex: temporizador
  (`server.mjs:239`), botón manual y post-decisión pueden solapar syncs — better-sqlite3 nos salva
  (statements síncronos, upserts idempotentes: no hay corrupción, solo llamadas duplicadas).
  Arreglo: mutex alrededor de `sync()`, timeout+reintento con backoff en 429/5xx, sync tras
  decidir en diferido (fire-and-forget con toast), y exponer `last_sync_error` en /api/estado.

- **P2-5 · Auth: suficiente para un usuario en localhost, con tres agujeros de calcetín — esfuerzo S.**
  `server.mjs:75-77`: el `SECRET` de las cookies se deriva de la propia clave y `data/auth.txt`
  está a 644 (stat verificado) — quien lea el backup del repo puede acuñar cookies válidas 30
  días. `server.mjs:90`: `par.split(':')[1] === CLAVE` rompe si la clave lleva `:` (CLAVE guarda
  todo desde el primer `:`, split solo devuelve el segundo tramo). Y `hoy()` es UTC
  (`server.mjs:105`) con Cristian en UTC+4: los vencidos del día cambian a las 04:00 y la
  cartera pinta un día tarde en el margen diario. Bonus: el smoke jamás prueba la auth
  (`scripts/smoke.mjs:37` corre con `MATRIZ_NOAUTH=1`), o sea que el 13/13 tampoco cubre esto.

## Otros avistamientos (no entran en el top 5)

- `server.mjs:15` lee el config desde `HERE/data` en vez de `MATRIZ_DATA`: dos instancias con
  datos separados comparten config, y un despliegue que monte solo `data/` crashea al arrancar.
- Regla del 3: `top3` es «las 3 primeras por vencimiento» (`server.mjs:113`), no una elección de
  Cristian; al completar una sube la cuarta sola y el tablero se recalcula bien (verificado en
  smoke). Es una decisión de producto disfrazada de constante, no un bug.
- `t.gid` va sin escapar dentro de `onchange="completar('${t.gid}')"` (`index.html:90`); con
  gids numéricos de Asana aguanta, pero estás a un caracter de distancia de un susto.
- Los objetivos del millón son seeds hardcodeados con cifras de 2026 dentro de `server.mjs:36-40`:
  el 1 de enero alguien tendrá que abrir el SQLite a mano o reescribir el seed.

## Pregunta incómoda

¿Cuántas veces al mes abres de verdad este panel frente a Asana: esto es el principio del adiós
a la suscripción, o un juguete bonito para justificar que sigues pagándola?
