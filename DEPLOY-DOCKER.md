# Развёртывание на новом сервере (Docker)

Все сервисы запускаются в контейнерах: PostgreSQL, backend (NestJS), LiveKit, фронты (chat + conference), nginx как reverse proxy.

## 1. Подготовка сервера

На сервере нужны только **Docker** и **Docker Compose**. Если при сборке появляется ошибка **429 Too Many Requests** (лимит Docker Hub), добавь зеркало: в `/etc/docker/daemon.json` укажи `"registry-mirrors": ["https://docker.1ms.run"]` и выполни `systemctl restart docker`.

```bash
# Ubuntu/Debian
sudo apt-get update && sudo apt-get install -y ca-certificates curl
sudo install -m 0755 -d /etc/apt/keyrings
sudo curl -fsSL https://download.docker.com/linux/ubuntu/gpg -o /etc/apt/keyrings/docker.asc
sudo chmod a+r /etc/apt/keyrings/docker.asc
echo "deb [arch=$(dpkg --print-architecture) signed-by=/etc/apt/keyrings/docker.asc] https://download.docker.com/linux/ubuntu $(. /etc/os-release && echo "$VERSION_CODENAME") stable" | sudo tee /etc/apt/sources.list.d/docker.list > /dev/null
sudo apt-get update && sudo apt-get install -y docker-ce docker-ce-cli containerd.io docker-buildx-plugin docker-compose-plugin
sudo usermod -aG docker $USER
# Выйти и зайти по SSH снова или newgrp docker
```

## 2. Клонирование и настройка

```bash
ssh root@91.210.168.138

mkdir -p /var/www/chat
cd /var/www/chat
git clone <URL_репозитория> .
git checkout main
```

Создать `.env` из примера и подставить реальные значения (пароль БД, JWT_SECRET, при необходимости OAuth и LIVEKIT_URL для продакшена):

```bash
cp .env.docker.example .env
nano .env
```

Обязательно задать:

- `POSTGRES_PASSWORD` — пароль БД
- `JWT_SECRET` — секрет для JWT (тот же, что раньше в backend, если нужна совместимость)

Для продакшена с доменом (например chat.parsefal.ru, conference.parsefal.ru):

- В `LIVEKIT_URL` указать **wss://**-URL (например `wss://conference.parsefal.ru`), иначе на мобильных будет ошибка подключения к LiveKit.
- Домены в конфиге nginx уже заданы (chat.parsefal.ru, conference.parsefal.ru). Если используешь другие имена — отредактировать `docker/nginx.conf`.

## 3. Сборка и запуск

```bash
cd /var/www/chat
docker compose build
docker compose up -d
```

Проверка:

```bash
docker compose ps
curl -s http://localhost/ || true
```

Открыть в браузере:

- По IP: `http://91.210.168.138` — чат (default_server).
- Если DNS настроен: `http://chat.parsefal.ru`, `http://conference.parsefal.ru`.

## 4. HTTPS (рекомендуется для продакшена)

Сейчас nginx в контейнере слушает только порт 80. Чтобы включить HTTPS:

1. На хосте поставить certbot и получить сертификаты (например в `/etc/letsencrypt/live/...`).
2. Добавить в `docker-compose.yml` для сервиса `nginx` маппинг порта 443 и volume с сертификатами, либо вынести nginx на хост (как в `scripts/nginx-parsefal.conf`) и проксировать на `127.0.0.1:80` контейнера.

Вариант «nginx на хосте» (как в DEPLOY.md): установить nginx на сервер, настроить конфиг с SSL и `proxy_pass http://127.0.0.1:80` для чата/конференций/API. Тогда в compose не публиковать порт 80 наружу, а только на localhost: `ports: - "127.0.0.1:80:80"`.

## 5. Обновление

```bash
cd /var/www/chat
git pull origin main
docker compose build
docker compose up -d
```

Данные БД хранятся в volume `postgres_data` и не теряются при пересборке.

## 6. Логи и отладка

```bash
docker compose logs -f backend
docker compose logs -f nginx
docker compose exec postgres psql -U parsifal -d parsifal_db -c '\dt'
```

## 7. GitHub Actions (деплой по push)

Чтобы при пуше в `main` обновлялся именно Docker-стек на новом сервере, в репозитории нужно:

- В **Secrets** задать `SERVER_HOST=91.210.168.138`, `SERVER_USER=root`, `SSH_PRIVATE_KEY` (или `SERVER_PASSWORD`).
- Добавить отдельный workflow или изменить существующий: по SSH заходить на сервер и выполнять `cd /var/www/chat && git pull && docker compose build && docker compose up -d`.

Пример шага для существующего workflow:

```yaml
- name: Deploy Docker on server
  uses: appleboy/ssh-action@v1.0.3
  with:
    host: ${{ secrets.SERVER_HOST }}
    username: ${{ secrets.SERVER_USER }}
    key: ${{ secrets.SSH_PRIVATE_KEY }}
    script: |
      cd /var/www/chat
      git pull origin main
      docker compose build
      docker compose up -d
```

При необходимости можно переключить весь деплой на новый сервер, изменив `SERVER_HOST` в секретах на `91.210.168.138`.
