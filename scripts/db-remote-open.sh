#!/bin/bash
# Открыть удалённый доступ к PostgreSQL (порт 5432) на сервере.
# Запуск на сервере: ./db-remote-open.sh
# Или с локальной машины: ssh root@185.207.65.196 'bash -s' < scripts/db-remote-open.sh

set -e
echo "=== Открытие порта 5432 (PostgreSQL) для удалённых подключений ==="
if command -v ufw &>/dev/null; then
  ufw allow 5432/tcp comment "PostgreSQL remote"
  ufw status | grep 5432 || true
  echo "Готово. Подключение: psql -h 185.207.65.196 -U parsifal -d parsifal_db"
else
  echo "ufw не найден. Открой порт 5432 вручную (iptables/firewalld)."
  exit 1
fi
