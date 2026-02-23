# Деплой на сервер

Деплой настроен через **GitHub Actions**: при пуше в ветку `main` бэкенд и фронтенд автоматически обновляются на сервере по SSH.

## 1. Подготовка сервера

На сервере должны быть установлены:

- **Node.js** (LTS, например 20.x)
- **npm**
- **PM2** глобально: `npm install -g pm2`
- **Git**
- **Nginx** (или другой веб‑сервер) — для раздачи статики фронтенда и при необходимости прокси к API

### Клонирование репозитория

```bash
# Например
sudo mkdir -p /var/www/chat
sudo chown $USER:$USER /var/www/chat
cd /var/www/chat
git clone <URL вашего репозитория> .
git checkout main
```

### Backend: переменные окружения (обязательно на проде)

**Без `backend/.env` приложение не запустится** (ошибка «JWT_SECRET is not set» в логах PM2). Создайте файл на сервере **до первого деплоя** или вручную:

```bash
cd /var/www/chat/backend
cp .env.example .env   # если есть пример
nano .env
```

Минимально нужны:

- `PORT=3000`
- `JWT_SECRET` — тот же секрет, что и у Parsifal (если используете общую авторизацию)
- `LIVEKIT_API_KEY`, `LIVEKIT_API_SECRET`, `LIVEKIT_URL` — для LiveKit (на проде укажите **wss://**-URL, иначе на телефоне будет ошибка «could not establish signal connection: Load failed»; см. раздел про LiveKit ниже)

PM2 запускается через `backend/ecosystem.config.cjs` (рабочая директория — `backend/`), поэтому подхватывается именно `backend/.env`.

### Frontend: продакшен-URL

Перед первым деплоем замените плейсхолдеры в **`conference-client/src/environments/environment.prod.ts`** на реальные URL:

- `API_BASE` / `API_URL` — адрес бэкенда (для parsefal: `https://conference.parsefal.ru` и `/api` на том же домене). **Не оставляйте плейсхолдер** — иначе запросы (в т.ч. `POST /api/livekit/token`) пойдут не на ваш бэкенд.
- `FRONTEND_ORIGIN` / `redirectUri.web` для Google и Yandex — URL фронтенда приложения (например `https://conference.parsefal.ru`, `https://conference.parsefal.ru/google-callback`, `https://conference.parsefal.ru/yandex-callback`).

**Важно: Callback URI в провайдерах OAuth.** Для продакшена эти же URL должны быть добавлены в настройках приложений у провайдеров, иначе обмен кода на токен вернёт 401:
- **Яндекс:** [oauth.yandex.ru](https://oauth.yandex.ru) → ваше приложение → блок «Callback URI» — добавить `https://conference.parsefal.ru/yandex-callback` (и другие домены, если есть).
- **Google:** Google Cloud Console → APIs & Services → Credentials → OAuth 2.0 Client → «Authorized redirect URIs» — добавить `https://conference.parsefal.ru/google-callback`.

На сервере в `backend/.env` должны быть те же `YANDEX_CLIENT_ID` и `YANDEX_CLIENT_SECRET` (и при необходимости Google), что и в приложении у провайдера.

После изменений закоммитьте и запушьте в `main` — деплой подхватит новый `environment.prod.ts`. При сборке используется именно `environment.prod.ts` (fileReplacements в `angular.json`).

### Nginx (пример)

- Статика чата: корень или подпуть (например `/chat`) указывает в каталог, куда деплой копирует фронтенд (см. `FRONTEND_DEST` ниже).
- API: проксирование на `http://127.0.0.1:3000` (или ваш `PORT`).
- **WebSocket (Socket.IO):** для чата нужен отдельный `location /socket.io/` с `proxy_set_header Upgrade $http_upgrade` и `Connection "upgrade"`. Готовый конфиг: `scripts/nginx-parsefal.conf` (уже содержит проксирование `/socket.io/` на бэкенд).

Пример для статики в `/var/www/html/chat` и API на `https://api.yourdomain.com`:

```nginx
# Фронтенд чата
server {
    listen 80;
    server_name yourdomain.com;
    root /var/www/html/chat;
    index index.html;
    location / {
        try_files $uri $uri/ /index.html;
    }
}

# Бэкенд (или в том же server через location /api)
server {
    listen 80;
    server_name api.yourdomain.com;
    location / {
        proxy_pass http://127.0.0.1:3000;
        proxy_http_version 1.1;
        proxy_set_header Host $host;
        proxy_set_header X-Real-IP $remote_addr;
        proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
        proxy_set_header X-Forwarded-Proto $scheme;
    }
}
```

После настройки: `sudo nginx -t && sudo systemctl reload nginx`.

### HTTPS и предупреждение «Not Secure»

Если браузер показывает **«Your connection to this site is not secure»**:

1. **Сайт должен открываться по HTTPS.** Пользователи должны заходить на `https://parsefal.ru` и `https://conference.parsefal.ru`, а не по `http://`.
2. **Редирект HTTP → HTTPS в Nginx.** Обязательно настройте блок `listen 80` с `return 301 https://$host$request_uri;` и отдельные блоки `listen 443 ssl` с сертификатами. Готовый пример: `scripts/nginx-parsefal.conf` — **chat.parsefal.ru** отдаёт чат из `/var/www/html/chat`, **conference.parsefal.ru** — видеоконференции из `/var/www/html/conference`. После правок на сервере: `sudo cp /var/www/chat/scripts/nginx-parsefal.conf /etc/nginx/sites-available/parsefal && sudo nginx -t && sudo systemctl reload nginx`.
3. **Сертификат на сервере.** Для parsefal.ru используйте `scripts/setup-parsefal.sh` (Let's Encrypt). Скрипт запрашивает сертификат для parsefal.ru, www.parsefal.ru и conference.parsefal.ru. Если сертификат уже был выдан только для parsefal.ru и www, добавьте поддомен: `sudo certbot certonly --webroot -w /var/www/html/chat -d parsefal.ru -d www.parsefal.ru -d conference.parsefal.ru --expand --email admin@parsefal.ru`.
4. **Фронт и API только по HTTPS.** В `environment.prod.ts` все URL должны быть `https://`. Запросы на `http://` с HTTPS-страницы дают mixed content.
5. **Бэкенд по HTTPS.** API отдаётся с того же домена, что и фронт (conference.parsefal.ru/api), сертификат один.

#### Автообновление сертификатов Let's Encrypt

Скрипт `scripts/setup-parsefal.sh` после получения сертификата настраивает автоматическое продление:

- **Deploy-hook:** в `/etc/letsencrypt/renewal-hooks/deploy/reload-nginx.sh` копируется скрипт из `scripts/letsencrypt-renewal-hook-reload-nginx.sh`. После каждого успешного продления certbot вызывает его, и Nginx перезагружается с новыми сертификатами.
- **Таймер:** на серверах с пакетом `certbot` (Debian/Ubuntu) включается `certbot.timer` — он дважды в день запускает `certbot renew`. Если таймера нет, в cron добавляется задача на 3:00 и 15:00.

Проверка вручную: `sudo certbot renew --dry-run`. Убедиться, что таймер включён: `systemctl is-enabled certbot.timer`.

### LiveKit на сервере (опционально)

Если поднимаете LiveKit на том же сервере, можно добавить в `docker-compose.yml` (или использовать уже имеющийся файл) и запустить:

```bash
docker compose up -d livekit
```

В `.env` бэкенда укажите, например:

- `LIVEKIT_URL=wss://yourdomain.com/ws-livekit` (если проксируете через Nginx на порт 7880). **На проде всегда используйте wss://** — с HTTPS-страницы мобильные браузеры (iOS Safari, браузер в Telegram) блокируют незашифрованный `ws://`.
- Либо `LIVEKIT_URL=ws://localhost:7880` для внутреннего доступа; в production бэкенд при выдаче токена клиенту автоматически подменит `ws://` на `wss://` для того же хоста. Если клиент подключается извне, задайте публичный URL: `LIVEKIT_URL=wss://conference.parsefal.ru` или отдельно `LIVEKIT_PUBLIC_URL=wss://conference.parsefal.ru`.

## 2. Секреты GitHub

В репозитории: **Settings → Secrets and variables → Actions** добавьте:

| Секрет            | Описание |
|-------------------|----------|
| `SERVER_HOST`     | IP или домен сервера |
| `SERVER_USER`     | SSH-пользователь (например `deploy` или `root`) |
| `SSH_PRIVATE_KEY` | Приватный ключ для SSH (содержимое ключа, без пароля или с passphrase через SSH agent по необходимости) |
| `DEPLOY_PATH`     | (опционально) Каталог репозитория на сервере. По умолчанию: `/var/www/chat` |
| `FRONTEND_DEST`   | (опционально) Куда копировать собранный фронтенд. По умолчанию: `/var/www/html/chat` |

Проверка: ключ должен позволять выполнять `ssh SERVER_USER@SERVER_HOST` и затем `cd $DEPLOY_PATH` и `git pull`.

## 3. Как деплоить

- **Автоматически:** сделайте `git push origin main`. Workflow «Deploy to Server» выполнится и на сервере:
  - сделает `git pull`
  - установит зависимости и соберёт бэкенд, перезапустит его через PM2 (`chat-backend`)
  - соберёт **chat-client** и скопирует в `/var/www/html/chat/` (для **chat.parsefal.ru**)
  - соберёт **conference-client** и скопирует в `/var/www/html/conference/` (для **conference.parsefal.ru**)
  - скопирует лендинг `scripts/landing-parsefal.html` в `/var/www/html/parsefal-landing/` (для parsefal.ru)

- **Вручную на сервере** (если нужно обновиться без пуша):

```bash
cd /var/www/chat
git pull origin main

cd backend && npm ci && npm run build
pm2 reload ecosystem.config.cjs --update-env

cd ../chat-client && npm ci && npm run build -- --configuration production
mkdir -p /var/www/html/chat && cp -r www/* /var/www/html/chat/

cd ../conference-client && npm ci && npm run build -- --configuration production
mkdir -p /var/www/html/conference && cp -r www/* /var/www/html/conference/

mkdir -p /var/www/html/parsefal-landing && cp scripts/landing-parsefal.html /var/www/html/parsefal-landing/index.html
```

## 4. Проверка

- Откройте в браузере: лендинг `https://parsefal.ru`, чат `https://chat.parsefal.ru`, видеоконференции `https://conference.parsefal.ru`.
- Проверьте API (здоровье, логин и т.д.).
- Убедитесь, что в `environment.prod.ts` прописаны правильные домены и callback URL для OAuth (Google/Yandex).

Если что-то падает — смотрите логи PM2: `pm2 logs chat-backend`, и логи Nginx.

### Если 502 на POST /api/livekit/token или бэкенд не поднимается

502 Bad Gateway при создании чата обычно значит, что Nginx не получил ответ от бэкенда. В логах PM2 могут быть:

- **«JWT_SECRET is not set»** или **«Cannot find module .../dist/main.js»** — приложение не стартует. Решение: создать на сервере `backend/.env` с `JWT_SECRET`, `LIVEKIT_*` и т.д. (см. раздел «Backend: переменные окружения» выше), затем перезапустить: `cd /var/www/chat/backend && pm2 reload ecosystem.config.cjs --update-env`. Убедитесь, что перед этим выполнен `npm run build` в `backend/` (деплой делает это автоматически).

Проверка по шагам:

1. **Бэкенд запущен:** на сервере выполните `pm2 list` и убедитесь, что `chat-backend` в статусе `online`. При необходимости: `cd /var/www/chat/backend && pm2 reload ecosystem.config.cjs --update-env`.
2. **Переменные LiveKit на проде:** в `.env` бэкенда на сервере должны быть заданы реальные значения (не плейсхолдеры):
   - `LIVEKIT_API_KEY` и `LIVEKIT_API_SECRET` — те же, что у вашего LiveKit-сервера.
   - `LIVEKIT_URL` — URL для клиента (обязательно **wss://**, например `wss://conference.parsefal.ru`; путь `/rtc` SDK добавит сам). При `ws://` на телефоне будет «Load failed».
   После смены `.env`: `cd /var/www/chat/backend && pm2 reload ecosystem.config.cjs --update-env`.
3. **Логи бэкенда:** `pm2 logs chat-backend --lines 100`. При ошибке выдачи токена там появится сообщение «LiveKit token error» и стек. По нему можно понять, не падает ли приложение из-за неверных ключей или SDK.
4. **Прокси Nginx:** в конфиге для `conference.parsefal.ru` блок `location /api/` должен проксировать на `http://127.0.0.1:3000` (или ваш `PORT`). Проверка: `curl -X POST https://conference.parsefal.ru/api/livekit/token -H "Content-Type: application/json" -d '{"roomName":"test"}'` — в ответ должен прийти JSON с полями `token` и `serverUrl` или 4xx/5xx с телом, а не пустая 502.
