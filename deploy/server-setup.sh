#!/usr/bin/env bash
# One-time VPS setup (Ubuntu 22.04/24.04). Run as a sudo user: bash server-setup.sh
set -euo pipefail
sudo apt-get update
sudo apt-get install -y curl ca-certificates gnupg python3-venv python3-pip debian-keyring debian-archive-keyring apt-transport-https
# Node 24
curl -fsSL https://deb.nodesource.com/setup_24.x | sudo -E bash -
sudo apt-get install -y nodejs
# Caddy (reverse proxy, automatic HTTPS once a domain points here)
curl -1sLf https://dl.cloudsmith.io/public/caddy/stable/gpg.key | sudo gpg --dearmor -o /usr/share/keyrings/caddy-stable-archive-keyring.gpg
curl -1sLf https://dl.cloudsmith.io/public/caddy/stable/debian.deb.txt | sudo tee /etc/apt/sources.list.d/caddy-stable.list
sudo apt-get update && sudo apt-get install -y caddy
# App user, folders, secrets file (fill /etc/collegium/api.env by hand, never from a repo)
id collegium >/dev/null 2>&1 || sudo useradd --system --create-home --home-dir /opt/collegium collegium
sudo mkdir -p /opt/collegium/app /var/lib/collegium /etc/collegium
sudo chown -R collegium:collegium /opt/collegium /var/lib/collegium
[ -f /etc/collegium/api.env ] || sudo install -m 600 -o collegium -g collegium /dev/null /etc/collegium/api.env
# Python env for the worker and model server (CPU torch; a GPU box should install the CUDA build instead)
sudo -u collegium python3 -m venv /opt/collegium/venv
sudo -u collegium /opt/collegium/venv/bin/pip install --upgrade pip
sudo -u collegium /opt/collegium/venv/bin/pip install torch --index-url https://download.pytorch.org/whl/cpu
sudo -u collegium /opt/collegium/venv/bin/pip install transformers peft
echo "Setup done. Next: fill /etc/collegium/api.env, then run deploy/push.sh from your computer."
