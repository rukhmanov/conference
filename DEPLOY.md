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

### Backend: переменные окружения

В каталоге `backend` создайте `.env` (или настройте через systemd/PM2):

```bash
cd /var/www/chat/backend
cp .env.example .env   # если есть пример
nano .env
```

Минимально нужны:

- `PORT=3000`
- `JWT_SECRET` — тот же секрет, что и у Parsifal (если используете общую авторизацию)
- `LIVEKIT_API_KEY`, `LIVEKIT_API_SECRET`, `LIVEKIT_URL` — для LiveKit (на проде укажите ваш wss-URL, если LiveKit на том же сервере — см. раздел про LiveKit ниже)

### Frontend: продакшен-URL

Перед первым деплоем замените плейсхолдеры в **`client/src/environments/environment.prod.ts`** на реальные URL:

- `API_BASE` / `API_URL` — адрес бэкенда (например `https://api.parsefal.ru` и `https://api.parsefal.ru/api`). **Не оставляйте плейсхолдер вроде `your-parsifal-backend.com`** — иначе запросы (в т.ч. `POST /api/livekit/token`) пойдут не на ваш бэкенд, а на несуществующий домен.
- `FRONTEND_ORIGIN` / `redirectUri.web` для Google и Yandex — URL вашего фронтенда (например `https://parsefal.ru`, `https://parsefal.ru/google-callback`).

После изменений закоммитьте и запушьте в `main` — деплой подхватит новый `environment.prod.ts`. При сборке используется именно `environment.prod.ts` (fileReplacements в `angular.json`).

### Nginx (пример)

- Статика чата: корень или подпуть (например `/chat`) указывает в каталог, куда деплой копирует фронтенд (см. `FRONTEND_DEST` ниже).
- API: проксирование на `http://127.0.0.1:3000` (или ваш `PORT`).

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

Если браузер показывает **«Your connection to this site is not secure»** (как на parsefal.ru по HTTP):

1. **Сайт должен открываться по HTTPS.** Пользователь должен заходить на `https://parsefal.ru`, а не `http://parsefal.ru`. Если открыт HTTP — браузер помечает соединение как небезопасное.
2. **Редирект HTTP → HTTPS в Nginx.** Обязательно настройте блок `listen 80` с `return 301 https://$host$request_uri;` и отдельный блок `listen 443 ssl` с сертификатами. Готовый пример: `scripts/nginx-parsefal.conf`. После правок: `sudo nginx -t && sudo systemctl reload nginx`.
3. **Сертификат на сервере.** Для parsefal.ru используйте `scripts/setup-parsefal.sh` (Let's Encrypt). Убедитесь, что в Nginx подключён именно конфиг с SSL (например `nginx-parsefal.conf`), а не только HTTP-вариант.
4. **Фронт и API только по HTTPS.** В `environment.prod.ts` все URL должны быть `https://`. Запросы на `http://` с HTTPS-страницы дают mixed content.
5. **Бэкенд по HTTPS.** Если API на поддомене (`api.parsefal.ru`), у него тоже должен быть валидный сертификат и `https://`.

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

- `LIVEKIT_URL=wss://yourdomain.com/ws-livekit` (если проксируете через Nginx на порт 7880)
- Либо `LIVEKIT_URL=ws://localhost:7880`, если бэкенд и LiveKit на одной машине и снаружи не отдаёте LiveKit напрямую.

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
  - установит зависимости и соберёт клиент (production)
  - скопирует содержимое `client/www/` в `FRONTEND_DEST`

- **Вручную на сервере** (если нужно обновиться без пуша):

```bash
cd /var/www/chat
git pull origin main

cd backend && npm ci && npm run build
pm2 restart chat-backend --update-env

cd ../client && npm ci && npm run build
mkdir -p /var/www/html/chat && cp -r www/* /var/www/html/chat/
```

## 4. Проверка

- Откройте в браузере URL фронтенда (например `https://yourdomain.com`).
- Проверьте API (здоровье, логин и т.д.).
- Убедитесь, что в `environment.prod.ts` прописаны правильные домены и callback URL для OAuth (Google/Yandex).

Если что-то падает — смотрите логи PM2: `pm2 logs chat-backend`, и логи Nginx.
