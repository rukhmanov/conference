# Развёртывание PostgreSQL на сервере

БД будет доступна **с боевого сервера** (localhost) и **с твоей машины** (напрямую по IP или через SSH-туннель).

## 1. Запуск скрипта на сервере

**С локальной машины** (пароль от root запросит SSH):

```bash
cd /Users/aleksrukhmanov/Desktop/chat/scripts

# Задай пароль БД (без одинарных кавычек в пароле)
export POSTGRES_APP_PASSWORD='твой_надёжный_пароль_для_parsifal'

# Вариант А: выполнить скрипт по SSH
ssh root@185.207.65.196 "export POSTGRES_APP_PASSWORD='$POSTGRES_APP_PASSWORD'; bash -s" < deploy-postgres-on-server.sh
```

**Или зайти на сервер и выполнить там:**

```bash
ssh root@185.207.65.196
# ввести root-пароль

export POSTGRES_APP_PASSWORD='твой_надёжный_пароль'
# скопировать содержимое deploy-postgres-on-server.sh в файл, например:
# nano deploy-postgres-on-server.sh  (вставить скрипт)
chmod +x deploy-postgres-on-server.sh
./deploy-postgres-on-server.sh
```

После успешного выполнения сохрани выведенные строки подключения.

## 2. Подключение

### С боевого сервера (приложение Parsifal на 185.207.65.196)

В `.env` на сервере:

```env
POSTGRESQL_HOST=127.0.0.1
POSTGRESQL_PORT=5432
POSTGRESQL_USER=parsifal
POSTGRESQL_PASSWORD=твой_надёжный_пароль
POSTGRESQL_DBNAME=parsifal_db
```

### С локальной машины (разработка)

**Вариант 1 — напрямую по IP** (порт 5432 должен быть открыт на сервере, скрипт при ufw откроет его):

```env
POSTGRESQL_HOST=185.207.65.196
POSTGRESQL_PORT=5432
POSTGRESQL_USER=parsifal
POSTGRESQL_PASSWORD=твой_надёжный_пароль
POSTGRESQL_DBNAME=parsifal_db
```

**Вариант 2 — через SSH-туннель** (без открытия 5432 в интернет, безопаснее):

В одном терминале держи туннель:

```bash
ssh -L 5433:127.0.0.1:5432 root@185.207.65.196
```

В `.env` локально:

```env
POSTGRESQL_HOST=127.0.0.1
POSTGRESQL_PORT=5433
POSTGRESQL_USER=parsifal
POSTGRESQL_PASSWORD=твой_надёжный_пароль
POSTGRESQL_DBNAME=parsifal_db
```

## 3. Проверка

С сервера:

```bash
sudo -u postgres psql -c "\l"
psql -h 127.0.0.1 -U parsifal -d parsifal_db -c "SELECT 1;"
```

С локальной машины (если порт открыт):

```bash
psql -h 185.207.65.196 -U parsifal -d parsifal_db -c "SELECT 1;"
```

Через туннель (при запущенном `ssh -L 5433:127.0.0.1:5432 root@...`):

```bash
psql -h 127.0.0.1 -p 5433 -U parsifal -d parsifal_db -c "SELECT 1;"
```
