#!/usr/bin/env bash
# supervisa.sh — supervisor del panel Matriz: si node server.mjs muere, lo
# relanza en ~3s y anota el código de salida (137=SIGKILL/OOM, 143=SIGTERM).
# Lo arranca start.sh con setsid nohup; no lanzar a mano dos veces.
cd "$(dirname "$0")" || exit 1
# Que OpenClaw no nos marque como sacrificables: sin esto, todo lo nacido de un
# exec suyo sale con oom_score_adj=1000 y el OOM-killer del host elige primero
# al panel (5 muertes por OOM registradas el 05-dic). Ver docs/platforms/linux.md.
export OPENCLAW_CHILD_OOM_SCORE_ADJ=0
PORT="${PORT:-8878}"
SLOG=/tmp/matriz-supervisor.log
mkdir -p data
echo $$ > data/supervisor.pid
echo "[$(date '+%F %T')] supervisor arriba (pid $$, port $PORT)" >> "$SLOG"
while true; do
  # tope de heap: mejor que reviente dentro de node (134, con pila y relanzado
  # en 3s) a que el OOM-killer del contenedor (4 GiB) nos elija por glotones
  PORT="$PORT" node --max-old-space-size=192 server.mjs >> /tmp/matriz-server.log 2>&1
  code=$?
  echo "[$(date '+%F %T')] server.mjs murió (code=$code) -> relanzo en 3s" >> "$SLOG"
  sleep 3
done
