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

Workflow `.github/workflows/deploy.yml`: сборка в CI, на сервере **только Node и systemd** (npm и pm2 не нужны).

**Один раз на сервере:**

1. Установить Node 18+ (чтобы `node` был в PATH; проще всего: `apt install nodejs` или [NodeSource](https://nodejs.org/en/download/package-manager)).
2. Запустить первый деплой (файлы появятся в `/var/www/chat/`).
3. Подключить systemd-сервис:
   ```bash
   sudo cp /var/www/chat/scripts/chat-backend.service /etc/systemd/system/
   sudo systemctl daemon-reload
   sudo systemctl enable chat-backend
   sudo systemctl start chat-backend
   ```
4. Настроить nginx (см. `scripts/`). Дальнейшие деплои только перезапускают сервис.

**Секреты** (Settings → Secrets and variables → Actions): `SERVER_HOST` (root@IP), `SSH_PRIVATE_KEY`, `SERVER_DOTENV`.
