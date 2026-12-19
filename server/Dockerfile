FROM node:22-alpine
WORKDIR /app
COPY server/package.json ./
RUN npm install --omit=dev
COPY server/src ./src
COPY server/web ./web
# 网页是 web/ 构建出的 server/web/dist。shared 仍给服务端接口用。
COPY shared ./shared
COPY knowledge ./knowledge
ENV NODE_ENV=production
ENV PORT=8787
ENV DATA_DIR=/data
EXPOSE 8787
VOLUME ["/data"]
CMD ["node", "src/index.js"]
