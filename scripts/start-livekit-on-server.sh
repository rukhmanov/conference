#!/bin/bash
# Запуск LiveKit на сервере. Если образ не тянется (лимит Docker Hub):
#   ssh root@185.207.65.196
#   docker login   # ввести логин/пароль Docker Hub
#   docker run -d --name livekit --restart unless-stopped -p 7880:7880 -p 7881:7881 \
#     -e LIVEKIT_API_KEY=devkey -e LIVEKIT_API_SECRET=secret \
#     livekit/livekit-server:latest --dev --bind 0.0.0.0
set -e
if docker ps -a --format '{{.Names}}' | grep -qx livekit; then
  docker start livekit 2>/dev/null && echo "LiveKit уже запущен." && exit 0
  docker rm -f livekit 2>/dev/null || true
fi
docker pull livekit/livekit-server:latest
docker run -d --name livekit --restart unless-stopped \
  -p 7880:7880 -p 7881:7881 \
  -e LIVEKIT_API_KEY=devkey -e LIVEKIT_API_SECRET=secret \
  livekit/livekit-server:latest --dev --bind 0.0.0.0
echo "LiveKit запущен. Backend использует LIVEKIT_URL=ws://185.207.65.196:7880"
