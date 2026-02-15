#!/bin/bash
# Запускать на сервере (root). Создаёт самоподписанный сертификат для IP и настраивает nginx на HTTPS.
# После запуска открывать: https://185.207.65.196 (браузер покажет предупреждение — «Дополнительно» → «Перейти на сайт»).
set -e
IP="${1:-185.207.65.196}"
mkdir -p /etc/ssl/private /etc/ssl/certs
chmod 700 /etc/ssl/private
if [ ! -f /etc/ssl/certs/chat.crt ]; then
  openssl req -x509 -nodes -days 365 -newkey rsa:2048 \
    -keyout /etc/ssl/private/chat.key -out /etc/ssl/certs/chat.crt \
    -subj "/CN=$IP" -addext "subjectAltName=IP:$IP"
  chmod 600 /etc/ssl/private/chat.key
  echo "Сертификат создан: /etc/ssl/certs/chat.crt"
fi
# Подставить IP в конфиг если нужно
sed "s/185.207.65.196/$IP/g" /var/www/chat/scripts/nginx-chat-ssl.conf 2>/dev/null > /etc/nginx/sites-available/chat || true
if [ -f /var/www/chat/scripts/nginx-chat-ssl.conf ]; then
  cp /var/www/chat/scripts/nginx-chat-ssl.conf /etc/nginx/sites-available/chat
fi
rm -f /etc/nginx/sites-enabled/chat
ln -s /etc/nginx/sites-available/chat /etc/nginx/sites-enabled/chat
nginx -t && systemctl reload nginx
echo "HTTPS включён. Открой https://$IP (прими предупреждение о сертификате)."
