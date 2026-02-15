#!/bin/bash
# Однократная настройка сервера для автодеплоя. Запускать на сервере: bash setup-server-for-deploy.sh
set -e

REPO_DIR="${REPO_DIR:-/var/www/chat}"
FRONTEND_DEST="${FRONTEND_DEST:-/var/www/html/chat}"

echo "→ Установка Node.js 20 (если нет)..."
if ! command -v node &>/dev/null; then
  curl -fsSL https://deb.nodesource.com/setup_20.x | bash -
  apt-get install -y nodejs
fi

echo "→ Установка PM2..."
npm install -g pm2 2>/dev/null || true

echo "→ Создание $REPO_DIR..."
mkdir -p "$REPO_DIR"
cd "$REPO_DIR"

if [ -d .git ]; then
  echo "→ Репозиторий уже есть, переключаю origin на conference..."
  git remote set-url origin https://github.com/rukhmanov/conference.git
  git fetch origin
  git reset --hard origin/main
else
  echo "→ Клонирование rukhmanov/conference..."
  git clone https://github.com/rukhmanov/conference.git .
fi

echo "→ Backend .env..."
if [ ! -f backend/.env ]; then
  cp backend/.env.example backend/.env
  echo "  Создан backend/.env из примера. Отредактируйте: nano backend/.env (JWT_SECRET, LIVEKIT_* при необходимости)"
fi

echo "→ Готово. Каталог репо: $REPO_DIR, фронт будет копироваться в $FRONTEND_DEST"
echo "  Деплой запустится при следующем push в main (или Re-run в Actions)."
