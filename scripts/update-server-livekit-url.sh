#!/usr/bin/env bash
# Обновляет LIVEKIT_URL на сервере до wss://conference.parsefal.ru и перезапускает бэкенд.
# Запуск с вашей машины (нужен SSH-доступ): ./scripts/update-server-livekit-url.sh [user@host]
# Пример: ./scripts/update-server-livekit-url.sh root@185.207.65.196

set -e
SERVER="${1:-root@185.207.65.196}"
REMOTE_ENV="/var/www/chat/backend/.env"
NEW_URL="wss://conference.parsefal.ru"

echo "Сервер: $SERVER"
echo "Будет установлено: LIVEKIT_URL=$NEW_URL"
echo ""

ssh "$SERVER" "cd /var/www/chat/backend && \
  (grep -q '^LIVEKIT_URL=' .env && sed -i 's|^LIVEKIT_URL=.*|LIVEKIT_URL=$NEW_URL|' .env || echo 'LIVEKIT_URL=$NEW_URL' >> .env) && \
  pm2 reload ecosystem.config.cjs --update-env && \
  echo 'Готово: .env обновлён, PM2 перезапущен.'"
