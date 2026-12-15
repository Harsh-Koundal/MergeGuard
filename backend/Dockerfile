FROM node:24-alpine AS build

WORKDIR /app

COPY package.json package-lock.json ./
COPY backend/package.json ./backend/package.json
COPY frontend/package.json ./frontend/package.json
COPY extension/package.json ./extension/package.json
RUN npm ci

COPY backend ./backend
RUN npm run build -w backend && npm prune --omit=dev

FROM node:24-alpine AS runtime

ENV NODE_ENV=production HOST=0.0.0.0
WORKDIR /app

COPY --from=build --chown=node:node /app/node_modules ./node_modules
COPY --from=build --chown=node:node /app/backend/package.json ./backend/package.json
COPY --from=build --chown=node:node /app/backend/dist ./backend/dist

USER node
EXPOSE 4000
CMD ["node", "backend/dist/server.js"]
