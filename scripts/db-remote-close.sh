#!/bin/bash
# Закрыть удалённый доступ к PostgreSQL (порт 5432) на сервере.
# Запуск на сервере: ./db-remote-close.sh
# Или с локальной машины: ssh root@185.207.65.196 'bash -s' < scripts/db-remote-close.sh

set -e
echo "=== Закрытие порта 5432 (PostgreSQL) для удалённых подключений ==="
if command -v ufw &>/dev/null; then
  if ufw status | grep -q "5432"; then
    ufw delete allow 5432/tcp
    echo "Порт 5432 закрыт. Удалённые подключения недоступны."
  else
    echo "Порт 5432 уже закрыт (правило не найдено)."
  fi
  ufw status | head -20
else
  echo "ufw не найден. Закрой порт 5432 вручную."
  exit 1
fi
