FROM node:24-alpine AS build

WORKDIR /app

COPY package.json package-lock.json ./
COPY backend/package.json ./backend/package.json
COPY frontend/package.json ./frontend/package.json
COPY extension/package.json ./extension/package.json
RUN npm ci

COPY frontend ./frontend
ARG BACKEND_URL=http://localhost:4000
RUN BACKEND_URL="$BACKEND_URL" npm run build -w frontend

FROM nginx:alpine AS runtime

COPY frontend/nginx.conf /etc/nginx/conf.d/default.conf
COPY --from=build /app/frontend/dist /usr/share/nginx/html

EXPOSE 80
