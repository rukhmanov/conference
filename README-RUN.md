# Запуск чата (self-hosted LiveKit)

## Запуск из VS Code / Cursor

**Run Task → Start All** — откроются два терминала (бэкенд и клиент). Горячая клавиша: в Keyboard Shortcuts назначь сочетание на «Tasks: Run Task», затем по нему выбирай **Start All**. Конфиг задач: `.vscode/tasks.json`.

---

## 1. LiveKit server (обязательно для видео)

```bash
# macOS
brew install livekit && livekit-server --dev

# Linux
curl -sSL https://get.livekit.io | bash
livekit-server --dev
```
Сервер будет на `ws://localhost:7880`, ключи `devkey` / `secret`.

## 2. Бэкенд

```bash
cd backend
cp .env.example .env   # уже есть .env с devkey/secret для --dev
npm install
npm run start:dev
```
API: http://localhost:3000 (эндпоинт токенов: POST /livekit/token).

## 3. Клиент (Ionic, единое приложение: /chat и /conference)

```bash
cd client
npm install
npm start
```
Откройте http://localhost:8100 → по умолчанию откроется раздел чата. Конференции: http://localhost:8100/conference .

## Порядок запуска

1. Запустить LiveKit (`livekit-server --dev`).
2. Запустить бэкенд (`npm run start:dev` в `backend`).
3. Запустить клиент (`npm start` в `client`).

После этого видеокомнаты работают без сторонних облачных сервисов.

## OAuth (Google / Yandex) и ошибка «redirect_uri не совпадает»

Если при входе через Яндекс появляется **400: redirect_uri не совпадает с Callback URL**, в настройках OAuth-приложения у провайдера должен быть указан **точно такой же** Callback URL, какой уходит с фронта.

- **Яндекс:** [oauth.yandex.ru](https://oauth.yandex.ru) → ваше приложение → «Права доступа» / «Callback URI». Добавьте только callback на уровне домена (один для чата и конференций):
  - для локальной разработки: `http://localhost:8100/auth/yandex-callback`;
  - для прода: `https://parsefal.ru/auth/yandex-callback` (без завершающего слеша).
- **Google:** в Google Cloud Console добавьте те же URI с путём `/auth/google-callback` для нужного origin: `http://localhost:8100/auth/google-callback` и `https://parsefal.ru/auth/google-callback`.

Предупреждение в консоли **«Connecting to wss://mc.yandex.ru/solid.ws violates Content Security Policy»** исходит со страницы Яндекса (их скрипт Метрики). На наш OAuth-флоу это не влияет; исправить это можем только мы, если на своей странице задаём CSP — в нашем проекте своей CSP с `connect-src` нет, блокировка происходит на стороне Яндекса.

---

## Деплой (GitHub Actions)

В репозитории настроен workflow `.github/workflows/deploy.yml`.

**Как устроено:** на сервере должен быть клон репо в `/var/www/chat`. CI при деплое делает на сервере `git fetch` + `reset --hard origin/main`, собирает клиент у себя и отдаёт его в `/var/www/html/chat`, на сервере собирает бэкенд и перезапускает PM2.

**Один раз на сервере:**
```bash
# Клонировать репо и один раз запустить бэкенд под PM2
sudo mkdir -p /var/www
sudo chown "$USER" /var/www   # или деплой под root
git clone https://github.com/OWNER/REPO.git /var/www/chat
cd /var/www/chat/backend
cp .env.example .env   # заполнить или потом подставит CI из SERVER_DOTENV
npm ci --omit=dev && npm run build
pm2 start ecosystem.config.cjs
pm2 save
```
Настроить nginx (см. `scripts/`) и при необходимости `scripts/setup-parsefal.sh`. После этого CI будет обновлять код по push в main.

**Секреты** (Settings → Secrets and variables → Actions):

| Секрет | Значение |
|--------|----------|
| `SERVER_HOST` | SSH-цель, например `root@91.210.168.138` |
| `SSH_PRIVATE_KEY` | Приватный SSH-ключ (целиком) |
| `SERVER_DOTENV` | Содержимое `.env` бэкенда на сервере |

Деплой срабатывает при **push в main** и вручную: **Actions → Deploy → Run workflow**.
