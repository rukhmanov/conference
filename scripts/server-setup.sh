#!/bin/bash
# Однократная настройка сервера. Запускать на сервере под root (ssh root@185.207.65.196).
# Репозиторий укажите свой (ниже — плейсхолдер).

set -e

GIT_REPO="${GIT_REPO:-https://github.com/YOUR_USER/chat.git}"
DEPLOY_PATH="/var/www/chat"
FRONTEND_DEST="/var/www/html/chat"

echo "→ Node.js 20..."
curl -fsSL https://deb.nodesource.com/setup_20.x | bash -
apt-get install -y nodejs

echo "→ PM2..."
npm install -g pm2

echo "→ nginx..."
apt-get install -y nginx

echo "→ Clone repo..."
mkdir -p /var/www
cd /var/www
if [ -d "$DEPLOY_PATH" ]; then
  echo "  $DEPLOY_PATH already exists, skip clone"
else
  git clone "$GIT_REPO" chat
fi

echo "→ Backend .env..."
cd "$DEPLOY_PATH/backend"
cp -n .env.example .env 2>/dev/null || true
echo "  Отредактируйте $DEPLOY_PATH/backend/.env (LIVEKIT_API_KEY, LIVEKIT_API_SECRET, LIVEKIT_URL)"
npm ci
npm run build
pm2 start dist/main.js --name chat-backend
pm2 save
pm2 startup

echo "→ Client build (unified app: /chat, /conference)..."
cd "$DEPLOY_PATH/chat-client"
npm ci
npm run build -- --configuration production
mkdir -p "$FRONTEND_DEST"
cp -r www/* "$FRONTEND_DEST/"

echo "→ Nginx config: создайте /etc/nginx/sites-available/chat (см. DEPLOY.md), затем:"
echo "  ln -s /etc/nginx/sites-available/chat /etc/nginx/sites-enabled/"
echo "  nginx -t && systemctl reload nginx"
echo ""
echo "Готово. Для CI/CD добавьте SSH-ключ на сервер и секреты в GitHub (см. DEPLOY.md)."
