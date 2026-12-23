# build
FROM node:20-slim AS build
WORKDIR /app
COPY package*.json ./
# package-lock.json에 고정된 버전만 설치 (맞지 않으면 빌드 실패)
RUN npm ci
COPY tsconfig.json ./
COPY src ./src
RUN npm run build

# runtime
FROM node:20-slim
WORKDIR /app
ENV NODE_ENV=production
COPY package*.json ./
RUN npm ci --omit=dev
COPY --from=build /app/dist ./dist
EXPOSE 8080
CMD ["node", "dist/http.js"]
