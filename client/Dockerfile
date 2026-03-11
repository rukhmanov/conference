# Фронтенд (Angular/Ionic): сборка + nginx
ARG API_BASE=http://localhost:3000
ARG FRONTEND_ORIGIN=http://localhost:8080

# Сборка
FROM node:22-alpine AS build
ARG API_BASE
ARG FRONTEND_ORIGIN
WORKDIR /app

COPY package.json package-lock.json* ./
RUN npm ci
COPY . .

# Подстановка API_BASE и FRONTEND_ORIGIN в env для продакшен-сборки
RUN sed -e "s|__API_BASE__|${API_BASE}|g" -e "s|__FRONTEND_ORIGIN__|${FRONTEND_ORIGIN}|g" \
  src/environments/environment.prod.docker.ts > src/environments/environment.prod.ts

RUN npm run build -- --configuration=production

# Раздача статики через nginx
FROM nginx:alpine AS runner
COPY --from=build /app/www /usr/share/nginx/html
COPY nginx.conf /etc/nginx/conf.d/default.conf
EXPOSE 80
CMD ["nginx", "-g", "daemon off;"]
