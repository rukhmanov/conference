#!/usr/bin/env bash
# Открывает 3 отдельных окна Terminal: backend, frontend, MinIO (в начале логов — подпись и заголовок окна)
ROOT="$(cd "$(dirname "$0")/.." && pwd)"

osascript -e "tell application \"Terminal\" to do script \"cd \\\"$ROOT\\\" && echo '' && echo '========== BACKEND ==========' && npm run dev:be\""
osascript -e "tell application \"Terminal\" to do script \"cd \\\"$ROOT\\\" && echo '' && echo '========== FRONTEND ==========' && npm run dev:fe\""
osascript -e "tell application \"Terminal\" to do script \"cd \\\"$ROOT\\\" && echo '' && echo '========== MINIO ==========' && npm run dev:minio\""
