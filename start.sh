#!/bin/sh
# Arranca el panel Matriz bajo supervisor (se auto-relanza si node muere) y lo
# deja vivo aunque se cierre la sesión. Uso: ./start.sh | PORT=9000 ./start.sh
cd "$(dirname "$0")" || exit 1
PORT="${PORT:-8878}"
mkdir -p data

SPID=$(cat data/supervisor.pid 2>/dev/null)
if [ -n "$SPID" ] && kill -0 "$SPID" 2>/dev/null; then
  echo "supervisor vivo (pid $SPID, server $(cat data/server.pid 2>/dev/null)) -> http://localhost:$PORT/"
  exit 0
fi

setsid nohup env PORT="$PORT" ./supervisa.sh >> /tmp/matriz-supervisor.log 2>&1 < /dev/null &
sleep 2
SPID=$(cat data/supervisor.pid 2>/dev/null)
if [ -n "$SPID" ] && kill -0 "$SPID" 2>/dev/null && curl -sS -m 5 "http://localhost:$PORT/api/estado" > /dev/null 2>&1; then
  echo "panel arriba (supervisor $SPID, server $(cat data/server.pid 2>/dev/null)) -> http://localhost:$PORT/"
else
  echo "no arrancó; últimas líneas de /tmp/matriz-server.log:"
  tail -5 /tmp/matriz-server.log
  exit 1
fi
