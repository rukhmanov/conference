#!/usr/bin/env bash
# Запуск LiveKit для локальной разработки (Nest/клиент на хосте — нормально).
# LIVEKIT_KEYS должен совпадать с LIVEKIT_API_KEY / LIVEKIT_API_SECRET в backend/.env
set -euo pipefail
exec docker run --rm \
  -p 7880:7880 -p 7881:7881/udp -p 7882:7882/udp \
  -e "LIVEKIT_KEYS=${LIVEKIT_KEYS:-devkey: secret}" \
  livekit/livekit-server:latest --dev --bind 0.0.0.0
