#!/bin/bash
# Настройка домена parsefal.ru на сервере.
# Перед запуском: в DNS добавь A-записи parsefal.ru, www.parsefal.ru, conference.parsefal.ru, chat.parsefal.ru → IP сервера.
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

echo "→ Получение сертификата Let's Encrypt для $DOMAIN, conference.$DOMAIN, chat.$DOMAIN..."
certbot certonly --webroot -w /var/www/html/chat -d "$DOMAIN" -d "www.$DOMAIN" -d "conference.$DOMAIN" -d "chat.$DOMAIN" \
  --email "$EMAIL" --agree-tos --non-interactive --no-eff-email

echo "→ Лендинг для parsefal.ru..."
mkdir -p /var/www/html/parsefal-landing
cp /var/www/chat/scripts/landing-parsefal.html /var/www/html/parsefal-landing/index.html

echo "→ Включаем полный HTTPS-конфиг..."
cp /var/www/chat/scripts/nginx-parsefal.conf /etc/nginx/sites-available/parsefal
nginx -t && systemctl reload nginx

echo "→ LIVEKIT_URL на wss://conference.$DOMAIN..."
sed -i "s|LIVEKIT_URL=.*|LIVEKIT_URL=wss://conference.$DOMAIN|" /var/www/chat/backend/.env
pm2 restart chat-backend --update-env

echo "→ Настройка автообновления сертификатов..."
mkdir -p /etc/letsencrypt/renewal-hooks/deploy
HOOK=/etc/letsencrypt/renewal-hooks/deploy/reload-nginx.sh
cp /var/www/chat/scripts/letsencrypt-renewal-hook-reload-nginx.sh "$HOOK"
chmod +x "$HOOK"

# На Debian/Ubuntu certbot ставит systemd-таймер; включаем его
if systemctl list-unit-files certbot.timer 2>/dev/null | grep -q certbot.timer; then
  systemctl enable certbot.timer
  systemctl start certbot.timer
  echo "   Таймер certbot.timer включён (проверка продления 2 раза в день)."
else
  # Fallback: cron дважды в день (например 3:00 и 15:00)
  (crontab -l 2>/dev/null | grep -v 'certbot renew'; echo "0 3,15 * * * certbot renew --quiet") | crontab -
  echo "   В cron добавлено: certbot renew в 3:00 и 15:00."
fi

echo "→ Проверка продления (dry-run)..."
certbot renew --dry-run --quiet || true

echo ""
echo "Готово."
echo "  Лендинг: https://$DOMAIN"
echo "  Чат:             https://chat.$DOMAIN"
echo "  Видеоконференции: https://conference.$DOMAIN"
echo "Сертификаты продлеваются автоматически (таймер certbot или cron + deploy-hook перезагружает nginx)."
