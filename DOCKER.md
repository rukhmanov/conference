# Запуск в Docker (локально и на сервере)

Стек: **PostgreSQL** (БД), **backend** (NestJS), **client** (Angular/Ionic за nginx). Фронт и API отдаются с одного домена/порта через nginx.

## Требования

- Docker и Docker Compose
- Файл `.env` в корне проекта (скопируй из `.env.example`)

## Локальный запуск

1. В корне проекта создай `.env` (или скопируй из `.env.example`):

```bash
cp .env.example .env
```

2. Для локали достаточно задать пароль БД и при желании секреты (JWT, OAuth, LiveKit). По умолчанию:
   - `PUBLIC_APP_URL=http://localhost:8080` — по этому URL открывается приложение
   - `CLIENT_PORT=8080` — порт на хосте
   - БД: пользователь `chat`, пароль и база из `.env`

3. Сборка и запуск:

```bash
docker compose up --build
```

4. Открой в браузере: **http://localhost:8080**

- Статика и API идут через один порт 8080 (nginx проксирует `/api` и `/socket.io` на бэкенд).

## Боевой сервер

### Вариант A: Внешняя БД (как в credentionals)

1. Подключись по SSH:

```bash
ssh root@185.152.92.217
```

2. Установи Docker (если ещё нет):

```bash
apt update && apt install -y docker.io docker-compose-plugin
```

3. Склонируй репозиторий и создай `.env`:

```bash
cd /opt  # или другая папка
git clone <URL_РЕПОЗИТОРИЯ> chat
cd chat
```

4. Создай `.env` с прод-значениями из credentionals:

```bash
# Внешняя БД
DATABASE_URL=postgresql://parsifal:08PUvgf21F1P8alK4Fylc83c@91.210.168.138:5432/parsifal_db

PUBLIC_APP_URL=https://parsefal.ru
CLIENT_PORT=8080

JWT_SECRET=blackbaby
GOOGLE_CLIENT_ID=809158843383-ulf2effdrun23u0po96fgon7o27hk1tm.apps.googleusercontent.com
GOOGLE_CLIENT_SECRET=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
YANDEX_CLIENT_ID=043101fe4b31450cad5e3215c18512f2
YANDEX_CLIENT_SECRET=a255e79ba89c46b2a8a3cebe2c218496
LIVEKIT_API_KEY=blackbabydevkey
LIVEKIT_API_SECRET=blackbabysecret
LIVEKIT_URL=wss://conference.parsefal.ru
```

5. Запуск (без локальной БД, используется внешняя):

```bash
docker compose -f docker-compose.prod.yml up -d --build
```

6. Проверь логи: `docker compose -f docker-compose.prod.yml logs -f`

### Вариант B: Локальная БД в Docker

1. Создай `.env` с локальной БД:

```bash
POSTGRES_USER=chat
POSTGRES_PASSWORD=надёжный_пароль
POSTGRES_DB=chat_db

PUBLIC_APP_URL=https://parsefal.ru
CLIENT_PORT=8080

JWT_SECRET=надёжный_jwt_секрет
GOOGLE_CLIENT_ID=...
GOOGLE_CLIENT_SECRET=...
YANDEX_CLIENT_ID=...
YANDEX_CLIENT_SECRET=...
LIVEKIT_API_KEY=...
LIVEKIT_API_SECRET=...
LIVEKIT_URL=...
```

2. Запуск:

```bash
docker compose up -d --build
```

### HTTPS (parsefal.ru)

1. Убедись, что DNS: A-запись `parsefal.ru` → `185.152.92.217`
2. В `.env` и `SERVER_DOTENV`: `PUBLIC_APP_URL=https://parsefal.ru`, `CLIENT_PORT=8080`
3. На сервере один раз:

```bash
ssh root@185.152.92.217
cd /var/www/chat
sudo bash scripts/setup-https.sh
```

4. Обнови `SERVER_DOTENV` в GitHub Secrets: добавь `PUBLIC_APP_URL=https://parsefal.ru` и перезапусти деплой.

Nginx на хосте будет слушать 80/443 и проксировать на `localhost:8080` (Docker).

### Порты

- Порты 587, 3389, 2525, 25, 465, 53413, 389 закрыты на сервере — это не мешает приложению (оно слушает 80/8080).

## Полезные команды

Для **внешней БД** используй `docker-compose.prod.yml`:

| Команда | Описание |
|--------|----------|
| `docker compose up -d --build` | Сборка и запуск в фоне (с локальной БД) |
| `docker compose -f docker-compose.prod.yml up -d --build` | То же, с внешней БД |
| `docker compose down` | Остановка и удаление контейнеров |
| `docker compose down -v` | То же + удаление тома с данными БД (только при локальной БД) |
| `docker compose logs -f backend` | Логи бэкенда |
| `docker compose logs -f client` | Логи фронта (nginx) |

## Переменные окружения

Описание переменных — в `.env.example`. Критичные:

- **POSTGRES_*** — доступ к PostgreSQL (то же подставляется в `DATABASE_URL` для бэкенда).
- **PUBLIC_APP_URL** — URL, по которому пользователи заходят в приложение (тот же домен для API при прокси через nginx).
- **JWT_SECRET** — секрет для JWT (обязательно смени на проде).

Секреты (пароли, ключи OAuth, LiveKit) в репозиторий не коммить, храни их только в `.env` на машине/сервере.
