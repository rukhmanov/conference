# Backend (NestJS)
FROM node:22-alpine AS base

WORKDIR /app

# Зависимости
FROM base AS deps
COPY package.json package-lock.json* ./
RUN npm ci --omit=dev

# Сборка
FROM base AS build
COPY package.json package-lock.json* ./
RUN npm ci
COPY . .
RUN npm run build

# Продакшен-образ
FROM base AS runner
ENV NODE_ENV=production
COPY --from=deps /app/node_modules ./node_modules
COPY --from=build /app/dist ./dist
COPY package.json ./
EXPOSE 3000
CMD ["node", "dist/main.js"]
