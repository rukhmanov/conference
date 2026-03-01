#!/usr/bin/env bash
# Добавляет в ufw правила: разрешить SSH (порт 22) с IP GitHub Actions.
#
# Вариант 1 — запустить на сервере (когда есть SSH):
#   sudo bash allow-github-actions-ssh.sh
#
# Вариант 2 — с твоей машины (введёшь пароль по запросу):
#   ssh root@91.210.168.138 'bash -s' < scripts/allow-github-actions-ssh.sh
#
# Вариант 3 — только вывести команды (скопировать в панель хостинга или вручную):
#   bash allow-github-actions-ssh.sh --print-only

set -e

PRINT_ONLY=
[[ "${1:-}" == "--print-only" ]] && PRINT_ONLY=1

if [[ $PRINT_ONLY -ne 1 ]] && [[ $EUID -ne 0 ]]; then
  echo "Запустите скрипт с sudo или с флагом --print-only." >&2
  exit 1
fi

echo "Получаю список IP GitHub Actions..."
json=$(curl -sL https://api.github.com/meta)
if ! echo "$json" | python3 -c "import sys,json; json.load(sys.stdin)" 2>/dev/null; then
  echo "Ошибка: не удалось загрузить api.github.com/meta" >&2
  exit 1
fi

count=0
while IFS= read -r cidr; do
  [[ -z "$cidr" ]] && continue
  if [[ "$cidr" == *:* ]]; then continue; fi
  if [[ -n "$PRINT_ONLY" ]]; then
    echo "ufw allow from $cidr to any port 22 comment 'GitHub Actions'"
  else
    if ufw status allow 2>/dev/null | grep -q "from $cidr.*22"; then
      continue
    fi
    echo "  allow from $cidr"
    ufw allow from "$cidr" to any port 22 comment 'GitHub Actions' 2>/dev/null || true
  fi
  ((count++)) || true
done < <(echo "$json" | python3 -c "
import sys, json
d = json.load(sys.stdin)
for c in d.get('actions', []):
    print(c)
")

echo "Всего подсетей: $count"
if [[ -n "$PRINT_ONLY" ]]; then
  echo ""
  echo "Скопируйте команды выше и выполните на сервере с sudo, либо добавьте эти подсети в панель фаервола хостинга (входящий TCP порт 22)."
  exit 0
fi

echo "Перезагружаю ufw..."
ufw reload
echo "Готово. SSH с GitHub Actions должен работать."
