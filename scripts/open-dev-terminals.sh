#!/usr/bin/env bash
# Открывает 3 отдельных окна Terminal: backend, frontend, MinIO
ROOT="$(cd "$(dirname "$0")/.." && pwd)"

osascript -e "tell application \"Terminal\" to do script \"cd \\\"$ROOT\\\" && npm run dev:be\""
osascript -e "tell application \"Terminal\" to do script \"cd \\\"$ROOT\\\" && npm run dev:fe\""
osascript -e "tell application \"Terminal\" to do script \"cd \\\"$ROOT\\\" && npm run dev:minio\""
