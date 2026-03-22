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

### Вариант A: Продакшен на своём сервере

1. Установи Docker (если ещё нет): `apt update && apt install -y docker.io docker-compose-plugin`
2. Склонируй репозиторий, в корне создай `.env` (ориентир — `.env.example`). Обязательно задай **свои** значения:
   - `PUBLIC_APP_URL` — URL, по которому открывается приложение (например `https://chat.example.com`)
   - `JWT_SECRET`, пароли БД, OAuth — из секретов, не из репозитория
   - **LiveKit** (иначе видеозвонки не подключатся):
     - Подними [LiveKit Server](https://docs.livekit.io/home/self-hosting/deployment/) или используй LiveKit Cloud
     - `LIVEKIT_API_KEY` / `LIVEKIT_API_SECRET` — как на сервере LiveKit
     - `LIVEKIT_URL` — публичный WebSocket для браузера, обычно `wss://<хост-livekit>` (без пути `/rtc`)
     - Если бэкенд в Docker ходит к LiveKit по внутреннему адресу, а браузер — по другому, задай **`LIVEKIT_PUBLIC_URL`** (тот же `wss://`, что должен видеть клиент)
3. Запуск: `docker compose -f docker-compose.prod.yml up -d --build` (или обычный `docker compose` — см. свой compose-файл)
4. Логи: `docker compose -f docker-compose.prod.yml logs -f`

Устаревший хост `conference.parsefal.ru` в `LIVEKIT_URL` приводит к `ERR_NAME_NOT_RESOLVED` в браузере — замени на рабочий URL своего LiveKit.

### Вариант B: Локальная БД в Docker

1. Создай `.env` с локальной БД:

```bash
POSTGRES_USER=chat
POSTGRES_PASSWORD=надёжный_пароль
POSTGRES_DB=chat_db

PUBLIC_APP_URL=https://your-domain.com
CLIENT_PORT=8080

JWT_SECRET=надёжный_jwt_секрет
GOOGLE_CLIENT_ID=...
GOOGLE_CLIENT_SECRET=...
YANDEX_CLIENT_ID=...
YANDEX_CLIENT_SECRET=...
LIVEKIT_API_KEY=...
LIVEKIT_API_SECRET=...
LIVEKIT_URL=wss://livekit.your-domain.com
# при необходимости: LIVEKIT_PUBLIC_URL=wss://...
```

2. Запуск:

```bash
docker compose up -d --build
```

### HTTPS

1. Настрой DNS: A-запись твоего домена на IP сервера
2. В `.env`: `PUBLIC_APP_URL=https://твой-домен`, `CLIENT_PORT=8080`
3. На сервере при необходимости запусти `scripts/setup-https.sh` (подправь `nginx/parsefal.conf` под свой `server_name`)
4. В CI-секретах укажи тот же `PUBLIC_APP_URL`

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
- **PUBLIC_APP_URL** — URL, по которому пользователи заходят в приложение (тот же домен для API при прокси через nginx). От него же строятся ссылки в звонок: `{PUBLIC_APP_URL}/conference`, если не задан **CONFERENCE_BASE_URL**.
- **LIVEKIT_URL** / **LIVEKIT_PUBLIC_URL** — WebSocket LiveKit для клиента; без рабочего URL видеозвонки не подключатся.
- **JWT_SECRET** — секрет для JWT (обязательно смени на проде).

Секреты (пароли, ключи OAuth, LiveKit) в репозиторий не коммить, храни их только в `.env` на машине/сервере.
