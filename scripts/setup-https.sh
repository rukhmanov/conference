#!/bin/bash
# Один раз на сервере: настройка HTTPS для parsefal.ru
# Запуск: sudo bash scripts/setup-https.sh
set -e

echo "Установка nginx и certbot..."
apt update
apt install -y nginx certbot python3-certbot-nginx

echo "Копирование конфига nginx..."
cp /var/www/chat/nginx/parsefal.conf /etc/nginx/sites-available/parsefal
ln -sf /etc/nginx/sites-available/parsefal /etc/nginx/sites-enabled/
rm -f /etc/nginx/sites-enabled/default 2>/dev/null || true

echo "Проверка nginx..."
nginx -t

echo "Перезапуск nginx..."
systemctl restart nginx

echo "Получение SSL-сертификата (Let's Encrypt)..."
CERTBOT_EMAIL="${CERTBOT_EMAIL:-admin@parsefal.ru}"
certbot --nginx -d parsefal.ru -d www.parsefal.ru --non-interactive --agree-tos --email "$CERTBOT_EMAIL" --redirect

echo "Готово. Сайт доступен по https://parsefal.ru"
echo "Обнови SERVER_DOTENV в GitHub: добавь PUBLIC_APP_URL=https://parsefal.ru"
