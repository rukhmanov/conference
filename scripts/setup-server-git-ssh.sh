#!/bin/bash
# Настройка git на сервере для pull по SSH (без запроса пароля).
# Запускать на сервере один раз. Потом добавьте выведенный ключ в GitHub: Settings → Deploy keys.
set -e

REPO_DIR="${REPO_DIR:-/var/www/chat}"
KEY_FILE="$HOME/.ssh/id_ed25519_github_deploy"

mkdir -p ~/.ssh
chmod 700 ~/.ssh

if [ ! -f "$KEY_FILE" ]; then
  echo "→ Генерация SSH-ключа для GitHub..."
  ssh-keygen -t ed25519 -C "server-deploy" -f "$KEY_FILE" -N ""
fi

# Использовать этот ключ для github.com
if ! grep -q "Host github.com" ~/.ssh/config 2>/dev/null; then
  echo "→ Добавление Host github.com в ~/.ssh/config..."
  cat >> ~/.ssh/config << EOF
Host github.com
  IdentityFile $KEY_FILE
  StrictHostKeyChecking accept-new
EOF
  chmod 600 ~/.ssh/config
fi

# Переключить remote на SSH
cd "$REPO_DIR"
if [ -d .git ]; then
  git remote set-url origin git@github.com:rukhmanov/conference.git
  echo "→ Remote origin переключён на SSH."
fi

echo ""
echo "=== Добавьте этот ключ в GitHub ==="
echo "Репозиторий rukhmanov/conference → Settings → Deploy keys → Add deploy key"
echo "Вставьте содержимое ниже в поле Key. Title: server-deploy"
echo ""
cat "${KEY_FILE}.pub"
echo ""
echo "=== После добавления ключа выполните: git pull origin main ==="
