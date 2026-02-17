# Что уже сделано и что осталось

## Сделано автоматически

- Создан SSH-ключ для деплоя: `~/.ssh/deploy_chat` (приватный), `~/.ssh/deploy_chat.pub` (публичный).
- Публичный ключ добавлен на сервер — вход без пароля работает.
- На сервере установлены: Node.js 20, PM2, nginx.
- Созданы каталоги: `/var/www`, `/var/www/html/chat`.
- На сервер скопирован и включён конфиг nginx (сайт и прокси на бэкенд).
- В корне проекта инициализирован git, сделан первый коммит (backend + conference-client в одном репо).

## Что нужно сделать тебе (3 шага)

### 1. Создать репозиторий на GitHub и запушить код

1. На GitHub: **New repository**, имя например `chat`, без README.
2. В папке проекта выполни (подставь свой логин вместо `YOUR_USERNAME`):

```bash
cd /Users/aleksrukhmanov/Desktop/chat
git remote add origin https://github.com/YOUR_USERNAME/chat.git
git branch -M main
git push -u origin main
```

### 2. Добавить секреты в GitHub

В репозитории: **Settings → Secrets and variables → Actions → New repository secret.**

| Имя | Значение |
|-----|----------|
| `SERVER_HOST` | `185.207.65.196` |
| `SERVER_USER` | `root` |
| `SSH_PRIVATE_KEY` | Скопируй **целиком** вывод команды: `cat ~/.ssh/deploy_chat` (включая строки `-----BEGIN ...` и `-----END ...`) |

### 3. Первый раз развернуть код на сервере

Подключись к серверу (пароль больше не нужен — ключ уже стоит):

```bash
ssh -i ~/.ssh/deploy_chat root@185.207.65.196
```

На сервере выполни (подставь свой репозиторий вместо `YOUR_USERNAME/chat`):

```bash
cd /var/www
git clone https://github.com/YOUR_USERNAME/chat.git chat

cd /var/www/chat/backend
cp .env.example .env
nano .env   # укажи LIVEKIT_API_KEY, LIVEKIT_API_SECRET, LIVEKIT_URL (от livekit.cloud)
npm ci
npm run build
pm2 start dist/main.js --name chat-backend
pm2 save
pm2 startup
# на вопрос pm2 про команду запуска нажми Enter

cd /var/www/chat/conference-client
npm ci
npm run build
cp -r www/* /var/www/html/chat/
```

После этого:

- Сайт: http://185.207.65.196  
- API: http://185.207.65.196/api  

При каждом `git push` в `main` GitHub Actions будет сам подтягивать код на сервер, пересобирать backend и conference-client и перезапускать приложение.
