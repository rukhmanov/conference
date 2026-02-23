#!/bin/bash
# Включить или выключить удалённый доступ к БД на сервере (с локальной машины по SSH).
# Использование: ./scripts/db-remote-toggle.sh open   |  ./scripts/db-remote-toggle.sh close
# Требуется: ssh root@185.207.65.196 (пароль или ключ)

SERVER="${DB_SERVER:-root@185.207.65.196}"
SCRIPT_DIR="$(cd "$(dirname "$0")" && pwd)"

case "${1:-}" in
  open)
    echo "Открываю порт 5432 на $SERVER..."
    ssh "$SERVER" 'bash -s' < "$SCRIPT_DIR/db-remote-open.sh"
    ;;
  close)
    echo "Закрываю порт 5432 на $SERVER..."
    ssh "$SERVER" 'bash -s' < "$SCRIPT_DIR/db-remote-close.sh"
    ;;
  *)
    echo "Использование: $0 open | close"
    echo "  open  — разрешить удалённые подключения к PostgreSQL (порт 5432)"
    echo "  close — запретить удалённые подключения (быстро закрыть доступ)"
    exit 1
    ;;
esac
