# Сервер и деплой (шпаргалка)

Цель: одна точка правды для агента и для тебя — без уточнений «где репо» и «какой IP».

## Секреты и пароли

Всё чувствительное только в **`credentionals`** в корне репозитория (файл в `.gitignore`). Сюда пароли и ключи **не** копировать.

Переменные окружения для бэкенда на проде — **`backend/.env`** на сервере (или тот же набор в compose/env-файле деплоя), не коммитить.

## ВМ

| Поле | Значение |
|------|----------|
| Хостнейм (как в приглашении shell) | `msk-1-vm-rtk0` |
| Публичный IPv4 | `185.152.92.217` |
| Публичный IPv6 | `2a03:6f00:a::1:d700` |
| Приватный IP | `192.168.0.4` |

## SSH

```bash
ssh root@185.152.92.217
```

Пароль root — в `credentionals`.

## Где на сервере лежит код

Фактический путь на ВМ (compose лежит в корне репозитория):

```text
DEPLOY_ROOT=/var/www/chat
```

Если перенесёшь проект — обнови эту строку. Поиск файла на сервере:

```bash
find /var /opt /home /root /srv -name 'docker-compose.prod.yml' 2>/dev/null
```

## Docker / LiveKit

Из **`DEPLOY_ROOT`** (каталог, где лежит `docker-compose.prod.yml`):

```bash
cd "$DEPLOY_ROOT"
docker compose -f docker-compose.prod.yml up -d livekit    # только LiveKit
# или весь стек — как принято у тебя
```

Проверка, что с хоста виден сигнальный порт (для nginx `location /rtc` → `127.0.0.1:7880`):

```bash
curl -v http://127.0.0.1:7880
```

`Connection refused` → контейнер LiveKit не запущен или порт `7880` не проброшен на хост (см. `docker-compose.prod.yml`).

### Формат `LIVEKIT_KEYS` (обязательно пробел после `:`)

Образ `livekit/livekit-server` **не принимает** `devkey:secret`. Нужно **ровно** так: `ключ: секрет` с пробелом после двоеточия, иначе процесс пишет в лог *Could not parse keys… including the space* и контейнер уходит в **Restarting**.

Пример в `.env` рядом с compose (или в том же файле, откуда compose читает переменные):

```env
LIVEKIT_KEYS=devkey: secret
```

`LIVEKIT_API_KEY` / `LIVEKIT_API_SECRET` у бэкенда по-прежнему без этого пробела: `devkey` и `secret`.

Проверка при падении:

```bash
docker logs chat-livekit-1 --tail 50
```

## Домены и LiveKit в приложении

- Публичный сайт/API: **`https://parsefal.ru`** (`PUBLIC_APP_URL`).
- Клиентский сигнальный URL строится из этого домена; путь SDK: **`/rtc/...`** (прокси на LiveKit).
- `LIVEKIT_URL=wss://conference.parsefal.ru` в старом `.env` в коде помечен как legacy; фактически используется хост из `PUBLIC_APP_URL`, если не задан отдельно `LIVEKIT_PUBLIC_URL`.

Конфиги прокси в репозитории: `nginx/parsefal.conf` (хост), `client/nginx.conf` (nginx внутри docker).

## Порты, закрытые у провайдера

`587`, `3389`, `2525`, `25`, `465`, `53413`, `389` — не рассчитывать на исходящий/входящий SMTP и т.п. без смены порта/сервиса.

## Типичные симптомы

| Симптом | Что проверить |
|---------|----------------|
| `502` на `https://parsefal.ru/rtc/v1/...` | LiveKit на `127.0.0.1:7880`, `docker ps`, nginx `location /rtc` |
| `open ... docker-compose.prod.yml: no such file` | Запуск compose не из `/root`, а из **`DEPLOY_ROOT`** |
| WebSocket failed + validate 502 | То же: upstream LiveKit недоступен для nginx |
| `chat-livekit-1` в статусе **Restarting** | Логи контейнера; часто неверный `LIVEKIT_KEYS` (нужен пробел после `:`) |

### WSS всё ещё падает, а `curl` на 7880 даёт 200

Снаружи проверка сигнала (должен отвечать LiveKit, не HTML SPA):

```bash
curl -sS -o /dev/null -w "%{http_code}\n" "https://parsefal.ru/rtc/v1/validate"
```

`502` — nginx не достучался до `127.0.0.1:7880`. `400`/`401` без токена — нормально, значит `/rtc` доходит до LiveKit.

Частая причина **после certbot**: в блоке **`listen 443 ssl`** нет `location /rtc` (есть только в `listen 80`). Тогда браузер ходит по HTTPS, а `/rtc/v1` уезжает в `location /` → статика/Angular, WebSocket рвётся.

Проверка на сервере:

```bash
sudo nginx -T 2>/dev/null | grep -n "listen 443\|location /rtc" | head -40
```

В **каждом** `server` для `parsefal.ru` на 443 должны быть те же прокси, что в шаблоне `nginx/parsefal.conf` (включая `/rtc` с `Upgrade` / `Connection`).

После правок: `sudo nginx -t && sudo systemctl reload nginx`.

---

*Обновляй `DEPLOY_ROOT` в этом файле после переноса проекта на другой путь или сервер.*
