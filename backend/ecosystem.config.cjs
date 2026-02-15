const path = require('path');

// Запуск из корня репо: pm2 start backend/ecosystem.config.cjs
// Или из backend: pm2 start ecosystem.config.cjs
// cwd = каталог backend, чтобы подхватывался backend/.env и находился dist/main.js
module.exports = {
  apps: [
    {
      name: 'chat-backend',
      cwd: path.resolve(__dirname),
      script: 'dist/main.js',
      instances: 1,
      autorestart: true,
      watch: false,
    },
  ],
};
