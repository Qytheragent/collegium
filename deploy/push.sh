#!/usr/bin/env bash
# Ship the code to the VPS, build there and restart. Usage: deploy/push.sh user@host [ssh-key-file]
set -euo pipefail
HOST=${1:?usage: deploy/push.sh user@host [ssh-key-file]}
SSH=(ssh); [ -n "${2:-}" ] && SSH+=(-i "$2")
cd "$(dirname "$0")/.."
[ -f frontend/.env.production.local ] || { echo "Fill frontend/.env.production.local first (see MAINNET.md step 4)"; exit 1; }
tar czf - --exclude=node_modules --exclude=.next --exclude=.dev-data --exclude=data --exclude=__pycache__ \
  --exclude=logos --exclude=.taste-skill --exclude=frontend/.env.local --exclude=backend/contracts/cache \
  backend frontend deploy | "${SSH[@]}" "$HOST" 'sudo -u collegium tar xzf - -C /opt/collegium/app'
"${SSH[@]}" "$HOST" 'set -e
cd /opt/collegium/app
sudo -u collegium bash -c "cd backend/api && npm ci --omit=dev && cd ../../frontend && npm ci && npm run build"
sudo cp deploy/collegium-*.service /etc/systemd/system/
sudo cp deploy/Caddyfile /etc/caddy/Caddyfile
sudo systemctl daemon-reload
sudo systemctl enable --now collegium-infer collegium-api collegium-worker collegium-web
sudo systemctl restart collegium-infer collegium-api collegium-worker collegium-web
sudo systemctl reload caddy
sleep 5; curl -fsS http://127.0.0.1:3000 -o /dev/null && echo "site up" ; curl -fsS http://127.0.0.1:8787/api/vault/settings && echo " api up"'
