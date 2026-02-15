#!/bin/bash
# Настройка домена parsefal.ru на сервере.
# Перед запуском: в DNS добавь A-запись parsefal.ru → 185.207.65.196 (и по желанию www.parsefal.ru).
# Запуск на сервере: bash /var/www/chat/scripts/setup-parsefal.sh
set -e
DOMAIN=parsefal.ru
EMAIL="${1:-admin@parsefal.ru}"  # для Let's Encrypt уведомлений

echo "→ Установка certbot..."
apt-get update -qq
apt-get install -y certbot

echo "→ Временно включаем конфиг для $DOMAIN (порт 80)..."
cp /var/www/chat/scripts/nginx-parsefal-acme.conf /etc/nginx/sites-available/parsefal
rm -f /etc/nginx/sites-enabled/parsefal
ln -s /etc/nginx/sites-available/parsefal /etc/nginx/sites-enabled/parsefal
# отключаем старый chat по IP чтобы не конфликтовал
rm -f /etc/nginx/sites-enabled/chat
nginx -t && systemctl reload nginx

echo "→ Получение сертификата Let's Encrypt для $DOMAIN..."
certbot certonly --webroot -w /var/www/html/chat -d "$DOMAIN" -d "www.$DOMAIN" \
  --email "$EMAIL" --agree-tos --non-interactive --no-eff-email

echo "→ Включаем полный HTTPS-конфиг..."
cp /var/www/chat/scripts/nginx-parsefal.conf /etc/nginx/sites-available/parsefal
nginx -t && systemctl reload nginx

echo "→ LIVEKIT_URL на wss://$DOMAIN (без /rtc — путь добавляет клиент)..."
sed -i "s|LIVEKIT_URL=.*|LIVEKIT_URL=wss://$DOMAIN|" /var/www/chat/backend/.env
pm2 restart chat-backend --update-env

echo ""
echo "Готово. Чат: https://$DOMAIN"
echo "Продление сертификата: certbot renew (можно добавить в cron)."
