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

## 4. HTTPS (parsefal.ru, chat.parsefal.ru, conference.parsefal.ru)

Сейчас по **http://** всё уже отдаётся. Чтобы работал **https://**:

**Шаг 1.** Убедись, что деплой выполнен и nginx перезапущен **с томами** certbot и letsencrypt (иначе в контейнере нет каталога для challenge):

```bash
cd /var/www/chat
docker compose up -d nginx
```

**Шаг 2.** Получить сертификат Let's Encrypt (один раз на сервере):

```bash
cd /var/www/chat
docker compose run --rm certbot certonly \
  --webroot -w /var/www/certbot \
  -d parsefal.ru -d www.parsefal.ru -d chat.parsefal.ru -d conference.parsefal.ru \
  --email admin@parsefal.ru --agree-tos --no-eff-email
```

**Шаг 3.** Включить HTTPS в nginx:

```bash
cp docker/nginx-https.conf docker/nginx.conf
docker compose up -d nginx
```

После этого будут работать:

- https://parsefal.ru (лендинг)
- https://chat.parsefal.ru
- https://conference.parsefal.ru

HTTP будет редиректить на HTTPS. Для продления сертификата добавь в cron на сервере (или используй systemd timer certbot): `docker compose run --rm certbot renew` и после успешного продления — `docker compose exec nginx nginx -s reload`.

## 5. Обновление

```bash
cd /var/www/chat
git pull origin main
docker compose build
docker compose up -d
```

Данные БД хранятся в volume `postgres_data` и не теряются при пересборке.

## 6. Доступ к БД с локальной машины (локальный backend → БД на сервере)

На сервере PostgreSQL слушает порт **5432** и принимает подключения извне (см. `docker/pg_hba.conf`). Чтобы локальный backend подключался к этой БД:

1. **Открыть порт 5432 на сервере** (один раз):
   ```bash
   ssh root@91.210.168.138
   sudo ufw allow 5432/tcp
   sudo ufw status
   ```
   (Если ufw не установлен или не используется — убедись, что 5432 не режется файрволом.)

2. **После деплоя** перезапустить postgres, чтобы подхватить новый `pg_hba.conf`:
   ```bash
   cd /var/www/chat && docker compose up -d postgres
   ```

3. **Локально** в `backend/.env` задать:
   ```env
   DATABASE_URL=postgresql://parsifal:ПАРОЛЬ_БД@91.210.168.138:5432/parsifal_db
   ```
   Пароль `ПАРОЛЬ_БД` — значение `POSTGRES_PASSWORD` из файла `/var/www/chat/.env` на сервере (посмотреть: `grep POSTGRES_PASSWORD /var/www/chat/.env`).

## 7. Логи и отладка

```bash
docker compose logs -f backend
docker compose logs -f nginx
docker compose exec postgres psql -U parsifal -d parsifal_db -c '\dt'
```

## 8. GitHub Actions (деплой по push в main)

При пуше в ветку `main` workflow **«Deploy Docker to Server»**:

1. Забирает код из репозитория (доступ есть у GitHub Actions).
2. Синхронизирует файлы на сервер через **rsync** (репозиторий может быть приватным — на сервере git не нужен). Файл `.env` на сервере не перезаписывается.
3. По SSH запускает на сервере `docker compose build && docker compose up -d`.

**Секреты в репозитории** (Settings → Secrets and variables → Actions):

| Секрет            | Обязательно | Описание                          |
|-------------------|------------|-----------------------------------|
| `SERVER_HOST`     | Да         | IP или домен сервера (например `91.210.168.138`) |
| `SSH_PRIVATE_KEY` | Да         | Приватный SSH-ключ для входа на сервер |
| `SERVER_USER`     | Нет        | Пользователь SSH (по умолчанию `root`) |
| `DEPLOY_PATH`     | Нет        | Каталог на сервере (по умолчанию `/var/www/chat`) |

После добавления секретов при следующем пуше в `main` деплой выполнится автоматически.
