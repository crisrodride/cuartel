# Brief 2 para Claude Code — remate de la variante A (05-dic-2026, 01:52 GMT+4)

## Decisión de Cristian

**Gana la variante A** («me gustó mucho cómo se ve»). A partir de ahora: refinar A, no rediseñar.
B puede seguir viva en `/variante/b` un tiempo, pero el trabajo es sobre A.

## Funciones pedidas (en el orden en que las mencionó)

1. **Estado «En proceso»**: poder marcarlo desde el panel y que **se vea distinto** (chip/color en
   la fila; la forma exacta la decides tú, él dijo «no sé cómo exactamente, pero esa es la idea»).
   Restricción de fondo: el estado tiene que **vivir en Asana** (ida y vuelta), no en un invento
   local que se desincronice — usa lo que Asana soporte (campo personalizado tipo «Estado», o la
   sección equivalente) y deja documentado qué mecanismo elegiste y por qué.
2. **Subtareas dentro de una tarea**: poder verlas (y idealmente marcarlas) sin salir del panel.
   Asana tiene subtasks nativas (`/tasks/{gid}/subtasks`); con contador `x/y` en la fila y
   desplegable o ficha basta.
3. **Proyecto a primera vista en la pestaña Matriz** (su favorita): chip de color por proyecto
   (personal, Solvex Rentals, el que sea) en cada tarjeta/fila. El dato ya viene en `/api/board`;
   es puro display.
4. **Calendario: «vendría mal»** → nice-to-have, lo último. **Timeline NO. Varios responsables NO.
   Notion NO** (casi no lo usa; se cierra el punto 7 del brief original: no conectar).

## Cláusula «que no joda» (palabras textuales de Cristian, en resumen)

- No es un modelo sin restricciones: **refinar, no re-arquitectar**. Lo que gustó se respeta.
- No romper el contrato de `/api/board` sin avisar (añadir campos sí).
- Los botones escriben en **Asana real**: prueba en la isla (`PORT=8899 MATRIZ_DATA=/tmp/matriz-test
  node server.mjs`) antes de tocar tareas de verdad; no crear/borrar tareas reales de paso.
- Un commit por función, pequeño. Cerrar con `npm test` en verde (ampliando el smoke a lo nuevo).
- Sin dependencias pesadas nuevas; móvil sigue siendo ciudadano de primera.

## Pendiente no-técnico de Cristian (para cuando funcione, matar el trycloudflare)

Cloudflare Zero Trust → Access → Applications → «dgx» → añadir `matriz.solvex.works` como
dirección pública. Ahora mismo da 403 por eso.
