# Matriz — clon de las pantallas de Asana que usamos

Remo para no pagar Asana: lee/escribe en el Asana real por API y pinta solo lo nuestro
(matriz de prioridades con Regla del 3, aprobaciones con botón sobre «Bloqueado por
Cristian», cartera verde/amarillo/rojo y objetivos del millón). Copiamos la interfaz
de Asana sin escrúpulos; el código y la BD son nuestros.

## Cómo se arranca
`./start.sh` → http://localhost:8878/ (clave en `data/auth.txt`, usuario carda).
Sin `data/token.txt` funciona en modo demo (fixtures con forma de Asana).
Token real: Ajustes de Asana → API → «nuevo token», y se pega en la pestaña Objetivos
o `POST /api/token`. `npm test` corre el E2E contra el mock (`scripts/mock-asana.mjs`).

## Qué falta
Widget de móvil (PWA), webhook de Asana en vez de sync periódico, y decidir qué pasa
con Notion. Esto lo despliega Claude Code cuando sea producto.
