#!/usr/bin/env sh
set -eu
cd "$(dirname "$0")"
if ! docker info >/dev/null 2>&1; then
    echo 'Сначала запустите Docker Desktop или Docker Engine.' >&2
    exit 1
fi
docker compose up --build -d --wait
echo 'CompanyAI · http://localhost:3000'
if command -v open >/dev/null 2>&1; then
    open http://localhost:3000
elif command -v xdg-open >/dev/null 2>&1; then
    xdg-open http://localhost:3000
fi
