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

1. На сервере склонируй репозиторий и создай `.env` с прод-значениями:

```bash
# Пример для домена parsefal.ru
POSTGRES_USER=chat
POSTGRES_PASSWORD=надёжный_пароль
POSTGRES_DB=chat_db

PUBLIC_APP_URL=https://parsefal.ru
CLIENT_PORT=80

JWT_SECRET=надёжный_jwt_секрет
# OAuth и LiveKit — подставь свои значения
GOOGLE_CLIENT_ID=...
GOOGLE_CLIENT_SECRET=...
YANDEX_CLIENT_ID=...
YANDEX_CLIENT_SECRET=...
LIVEKIT_API_KEY=...
LIVEKIT_API_SECRET=...
LIVEKIT_URL=...
```

2. Запуск в фоне:

```bash
docker compose up -d --build
```

3. Если используешь внешний HTTPS (nginx/traefik на хосте), оставь `CLIENT_PORT=8080` и проксируй на `localhost:8080`; тогда `PUBLIC_APP_URL` должен быть твой внешний URL (например `https://parsefal.ru`).

## Полезные команды

| Команда | Описание |
|--------|----------|
| `docker compose up -d --build` | Сборка и запуск в фоне |
| `docker compose down` | Остановка и удаление контейнеров |
| `docker compose down -v` | То же + удаление тома с данными БД |
| `docker compose logs -f backend` | Логи бэкенда |
| `docker compose logs -f client` | Логи фронта (nginx) |

## Переменные окружения

Описание переменных — в `.env.example`. Критичные:

- **POSTGRES_*** — доступ к PostgreSQL (то же подставляется в `DATABASE_URL` для бэкенда).
- **PUBLIC_APP_URL** — URL, по которому пользователи заходят в приложение (тот же домен для API при прокси через nginx).
- **JWT_SECRET** — секрет для JWT (обязательно смени на проде).

Секреты (пароли, ключи OAuth, LiveKit) в репозиторий не коммить, храни их только в `.env` на машине/сервере.
