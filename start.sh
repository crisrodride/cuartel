#!/bin/sh
# Arranca el panel Matriz y lo deja vivo aunque se cierre la sesión.
# Uso: ./start.sh   |   PORT=9000 ./start.sh
cd "$(dirname "$0")" || exit 1
PORT="${PORT:-8878}"

if curl -sS -m 3 "http://localhost:$PORT/api/estado" > /dev/null 2>&1; then
  echo "ya atendia el puerto $PORT (pid $(cat data/server.pid 2>/dev/null)) -> http://localhost:$PORT/"
  exit 0
fi

setsid nohup env PORT="$PORT" node server.mjs >> /tmp/matriz-server.log 2>&1 < /dev/null &
sleep 1.5
if [ -f data/server.pid ] && curl -sS -m 5 "http://localhost:$PORT/api/estado" > /dev/null 2>&1; then
  echo "panel arriba (pid $(cat data/server.pid)) -> http://localhost:$PORT/"
else
  echo "no arrancó; últimas líneas de /tmp/matriz-server.log:"
  tail -5 /tmp/matriz-server.log
  exit 1
fi
