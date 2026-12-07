# Roadmap desde la página de pricing de Asana

Fuente: https://app.asana.com/0/billing/pricing (leída 07-dic-2026).
Nuestro workspace Asana es **plan gratuito**, así que todo lo de abajo lo da Asana de pago y lo podemos clonar nosotros en Cuartel con la API que ya tenemos.

## Lo que ya tenemos (nivel gratuito de Asana + extras propios)
- [x] Lista, tablero (cuadrante Eisenhower), calendario
- [x] Tareas ilimitadas, subtareas, notas, comentarios, adjuntos (link)
- [x] **Decide/Aprobaciones** — Asana lo cobra en Advanced; aquí es gratis (sección Bloqueado por Cristian)
- [x] **Responsables múltiples** — propio (Asana lo limita en gratis)
- [x] **Dependencias** — propias (la API de deps no existe en gratis)

## Clonables con la API actual (prioridad según uso de Cristian)
- [x] **Plantillas de tareas** (Asana: Custom templates, Starter) — ✅ 07-dic: recetarios en config (`plantillas`), menú 📋, crea tarea+subtareas+fecha +N días.
- [x] **Timeline/Gantt simple** (Starter) — ✅ 07-dic: pestaña «Timeline», barras por vencimiento en rango mensual (hereda navegación del calendario), línea de hoy, vencidas en rojo. Solo lectura; el arrastre puede esperar.
- [x] **Reporting/dashboard** (Starter) — ✅ 07-dic: pestaña «Resumen»: ritmo de hechas (barras 14 días), vencidas por proyecto, carga por persona, tareas por estado.
- [x] **Formularios de intake** (Starter) — ✅ 07-dic: links públicos `/f/<slug>` (título, quién, fecha, detalle; honeypot anti-bot) que crean tarea en proyecto+sección fijos. Pestaña «Formularios» (admin) para crearlos, copiar enlace y ver envíos.
- [ ] **Objetivos/Goals** (Advanced) — tabla propia en SQLite con KPI manual; Asana goals tiene API pero en plan de pago.
- [ ] **Time tracking** (Advanced) — probable sobra; aparcado.
- [x] Reglas/automatizaciones (Starter: unlimited automations) — ✅ 07-dic: "si vence + sin asignar → asignar a mí" en el sync (máx 10 por sync, nota en Asana, flag `autoAsignarVencidas`). Más reglas: esperar uso real.

## No clonables / no rentables ahora
- AI Teammates/Dash (nube de Asana), Salesforce/Tableau, Scaled security, resource management.
