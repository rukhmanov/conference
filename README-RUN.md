# Запуск чата (self-hosted LiveKit)

## 1. LiveKit server (обязательно для видео)

**Вариант A — Docker:**
```bash
cd /path/to/chat
docker compose up -d livekit
```
Сервер будет на `ws://localhost:7880`, ключи `devkey` / `secret`.

**Вариант B — локальный бинарник:**
```bash
# macOS
brew install livekit && livekit-server --dev

# Linux
curl -sSL https://get.livekit.io | bash
livekit-server --dev
```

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
cd chat-client
npm install
npm start
```
Откройте http://localhost:8101 → по умолчанию откроется раздел чата. Конференции: http://localhost:8101/conference .

## Порядок запуска

1. Запустить LiveKit (Docker или `livekit-server --dev`).
2. Запустить бэкенд (`npm run start:dev` в `backend`).
3. Запустить клиент (`npm start` в `chat-client`).

После этого видеокомнаты работают без сторонних облачных сервисов.
