#!/usr/bin/env bash
# Túnel público del panel (el localhost del DGX no lo ves desde el portátil).
# URL efímera: si se reinicia el tunel cambia. Fijo: matriz.solvex.works cuando haya API token de Cloudflare.
cd "$(dirname "$0")"
URL=$(grep -o "https://[a-z0-9-]*\.trycloudflare\.com" /tmp/matriz-tunel.log 2>/dev/null | tail -1)
if [ -n "$URL" ] && curl -s -m 8 -o /dev/null "$URL/api/salud-falsa" 2>/dev/null; then
  echo "túnel vivo -> $URL"; exit 0
fi
nohup ../../bin/cloudflared tunnel --url http://localhost:8878 --no-autoupdate > /tmp/matriz-tunel.log 2>&1 &
sleep 6
grep -o "https://[a-z0-9-]*\.trycloudflare\.com" /tmp/matriz-tunel.log | tail -1 | sed 's/^/túnel arriba -> /'
