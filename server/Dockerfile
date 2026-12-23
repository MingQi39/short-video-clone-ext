FROM node:22-alpine
WORKDIR /app
# 根目录 package.json 带 "type": "module"，shared/*.js 才能按仓库同样的方式当 ESM 加载。
COPY package.json ./
COPY server/package.json ./server/
RUN npm install --omit=dev --prefix server
COPY server/src ./server/src
COPY server/web ./server/web
# 镜像目录与仓库一致：server/src 用 ../../shared 和 ../../knowledge。
COPY shared ./shared
COPY knowledge ./knowledge
ENV NODE_ENV=production
ENV PORT=8787
ENV DATA_DIR=/data
EXPOSE 8787
VOLUME ["/data"]
CMD ["node", "server/src/index.js"]
