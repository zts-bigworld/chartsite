#!/usr/bin/env bash
set -euo pipefail

cd /opt/chartsite
if git rev-parse --is-inside-work-tree >/dev/null 2>&1 && git remote | grep -q .; then
  git pull --ff-only
fi
./venv/bin/python -m pytest -q
sudo systemctl restart chartsite
for i in $(seq 1 15); do
  if curl -fsS http://127.0.0.1:8080/healthz >/dev/null; then
    echo "chartsite healthy"
    exit 0
  fi
  sleep 1
done
echo "chartsite health check failed" >&2
exit 1
