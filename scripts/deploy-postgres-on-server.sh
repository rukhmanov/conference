#!/bin/bash
# Развёртывание PostgreSQL на сервере 185.207.65.196
# Запуск: скопировать на сервер и выполнить (или: ssh root@185.207.65.196 'bash -s' < deploy-postgres-on-server.sh)
# Перед запуском задайте переменные:
#   export POSTGRES_APP_USER=parsifal
#   export POSTGRES_APP_PASSWORD='ваш_надёжный_пароль'
#   export POSTGRES_APP_DB=parsifal_db

set -e

POSTGRES_APP_USER="${POSTGRES_APP_USER:-parsifal}"
POSTGRES_APP_PASSWORD="${POSTGRES_APP_PASSWORD:?Задайте POSTGRES_APP_PASSWORD}"
POSTGRES_APP_DB="${POSTGRES_APP_DB:-parsifal_db}"

echo "=== Установка PostgreSQL ==="
export DEBIAN_FRONTEND=noninteractive
apt-get update
apt-get install -y postgresql postgresql-contrib

echo "=== Создание пользователя и БД ==="
sudo -u postgres psql -v ON_ERROR_STOP=1 <<SQL
CREATE USER ${POSTGRES_APP_USER} WITH PASSWORD '${POSTGRES_APP_PASSWORD}';
CREATE DATABASE ${POSTGRES_APP_DB} OWNER ${POSTGRES_APP_USER};
GRANT ALL PRIVILEGES ON DATABASE ${POSTGRES_APP_DB} TO ${POSTGRES_APP_USER};
\c ${POSTGRES_APP_DB}
GRANT ALL ON SCHEMA public TO ${POSTGRES_APP_USER};
ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT ALL ON TABLES TO ${POSTGRES_APP_USER};
SQL

echo "=== Настройка: приём подключений с локального и удалённого хоста ==="
PG_MAIN=$(ls -d /etc/postgresql/*/main 2>/dev/null | head -1)
if [ -z "$PG_MAIN" ]; then
  PG_MAIN="/etc/postgresql/16/main"
  [ ! -d "$PG_MAIN" ] && PG_MAIN="/etc/postgresql/14/main"
fi
PG_CONF="${PG_MAIN}/postgresql.conf"
PG_HBA="${PG_MAIN}/pg_hba.conf"

if [ -f "$PG_CONF" ]; then
  sed -i "s/^#*listen_addresses = .*/listen_addresses = '*'/" "$PG_CONF"
  grep -q "listen_addresses" "$PG_CONF" || echo "listen_addresses = '*'" >> "$PG_CONF"
fi

if [ -f "$PG_HBA" ]; then
  # md5 — совместимо со всеми версиями PostgreSQL
  grep -q "0.0.0.0/0.*${POSTGRES_APP_USER}" "$PG_HBA" || \
    echo "host    ${POSTGRES_APP_DB}    ${POSTGRES_APP_USER}    0.0.0.0/0    md5" >> "$PG_HBA"
  grep -q "127.0.0.1/32.*${POSTGRES_APP_USER}" "$PG_HBA" || \
    echo "host    all                  ${POSTGRES_APP_USER}    127.0.0.1/32 md5" >> "$PG_HBA"
fi

echo "=== Перезапуск PostgreSQL ==="
systemctl restart postgresql
systemctl enable postgresql

echo "=== Открытие порта 5432 в firewall (если установлен ufw) ==="
if command -v ufw &>/dev/null; then
  ufw allow 5432/tcp comment "PostgreSQL"
  ufw status
fi

echo ""
echo "=== Готово ==="
echo "Подключение с боевого сервера (localhost):"
echo "  POSTGRESQL_HOST=127.0.0.1"
echo "  POSTGRESQL_PORT=5432"
echo "  POSTGRESQL_USER=${POSTGRES_APP_USER}"
echo "  POSTGRESQL_PASSWORD=***"
echo "  POSTGRESQL_DBNAME=${POSTGRES_APP_DB}"
echo ""
echo "Подключение с локальной машины (напрямую):"
echo "  POSTGRESQL_HOST=185.207.65.196"
echo "  POSTGRESQL_PORT=5432"
echo "  POSTGRESQL_USER=${POSTGRES_APP_USER}"
echo "  POSTGRESQL_DBNAME=${POSTGRES_APP_DB}"
echo ""
echo "Либо через SSH-туннель (без открытия 5432 в интернет):"
echo "  ssh -L 5433:127.0.0.1:5432 root@185.207.65.196"
echo "  затем POSTGRESQL_HOST=127.0.0.1 POSTGRESQL_PORT=5433"
