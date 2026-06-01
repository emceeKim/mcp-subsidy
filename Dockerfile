# build
FROM node:20-slim AS build
WORKDIR /app
COPY package*.json ./
# lock 파일이 있으면 ci(재현성), 없으면 install로 폴백 → 배포 실패 방지
RUN npm ci || npm install
COPY tsconfig.json ./
COPY src ./src
RUN npm run build

# runtime
FROM node:20-slim
WORKDIR /app
ENV NODE_ENV=production
COPY package*.json ./
RUN npm ci --omit=dev || npm install --omit=dev
COPY --from=build /app/dist ./dist
EXPOSE 8080
CMD ["node", "dist/http.js"]
