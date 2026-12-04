# Matriz — clon de las pantallas de Asana que usamos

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

## Ronda CTO (04-dic) y fixes aplicados
Feedback completo en `docs/feedback-cto.md`. Verificados y arreglados el mismo día:
- P0-1: `/projects` pasa `workspace` si se define en config (con token real, poner ahí el GID del workspace).
- P0-2: `sync()` ya borra del espejo las tareas desaparecidas (`borradas` en la respuesta).
- P1-3: `POST /api/token` valida `me()` antes de conmutar + `DELETE /api/token` para volver a demo.
- P1-4: timeout 15 s + reintento en 429/5xx; mutex de sync; `last_sync_error` en `/api/estado`.
- P2-5: clave con `:` admitida, `hoy()` en hora de Madrid, `auth.txt` a 600, config admite copia en `data/`.
Smoke ampliado a 18 checks (fantasma borrado + auth real). Abiertos: prueba contra app.asana.com con token (depende de Cristian), webhook en vez de poll, decisión sobre Notion.

## Qué falta
PWA ya montada (manifest + iconos: «añadir a pantalla de inicio» en el móvil). Queda
webhook de Asana en vez de sync periódico y decidir qué pasa con Notion.
Esto lo despliega Claude Code cuando sea producto.
