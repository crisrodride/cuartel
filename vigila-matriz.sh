#!/usr/bin/env bash
# vigila-matriz.sh — deja el panel Matriz (8878) en pie. Idempotente; lo lanza
# la automatización cada 15 min. Cubre lo que el supervisor no puede: supervisor
# muerto, node colgado (puerto abierto pero no responde) y reinicio del contenedor.
set -u
HERE="$(cd "$(dirname "$0")" && pwd)"
PORT="${PORT:-8878}"
LOG="/tmp/vigila-matriz.log"
log() { echo "[$(date '+%Y-%m-%d %H:%M:%S')] $*" >> "$LOG"; }

code=$(curl -sS -m 6 -o /dev/null -w '%{http_code}' "http://localhost:$PORT/api/estado" 2>/dev/null)
SPID=$(cat "$HERE/data/supervisor.pid" 2>/dev/null)
NPID=$(cat "$HERE/data/server.pid" 2>/dev/null)
alive=0
[ -n "$code" ] && [ "$code" != "000" ] && alive=1
sp_vivo=0
[ -n "$SPID" ] && kill -0 "$SPID" 2>/dev/null && sp_vivo=1

if [ "$alive" = "1" ] && [ "$sp_vivo" = "1" ]; then
  log "ok: panel matriz en pie (http=$code)"
  exit 0
fi

if [ "$alive" = "1" ] && [ "$sp_vivo" = "0" ]; then
  # Responde un node huérfano (sin supervisor): lo matamos y lo relanzamos bajo supervisor.
  log "responde (http=$code) pero supervisor muerto -> reinicio bajo supervisor"
  [ -n "$NPID" ] && kill "$NPID" 2>/dev/null
  sleep 2
elif [ "$alive" = "0" ] && [ "$sp_vivo" = "1" ]; then
  # Supervisor vivo con node colgado: mato ambos y relanzo.
  log "node colgado (http=$code) con supervisor vivo -> relanzo limpio"
  pkill -P "$SPID" 2>/dev/null
  kill "$SPID" 2>/dev/null
  sleep 2
else
  log "panel caído (http=$code, supervisor=${SPID:-ninguno}) -> relanzo"
fi

(cd "$HERE" && PORT="$PORT" ./start.sh >> /tmp/matriz-start.log 2>&1)
code2=$(curl -sS -m 8 -o /dev/null -w '%{http_code}' "http://localhost:$PORT/api/estado" 2>/dev/null)
if [ -z "$code2" ] || [ "$code2" = "000" ]; then
  log "AVISO: sigue caído tras relanzar (http=$code2)"
else
  log "arreglado (http=$code2)"
fi
