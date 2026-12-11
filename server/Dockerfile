FROM node:22-alpine
WORKDIR /app
COPY server/package.json ./
COPY server/src ./src
COPY server/web ./web
# 网页 vendor 只挂载 allowlist 中的纯函数模块（见 web-app.js）
COPY shared ./shared
ENV NODE_ENV=production
ENV PORT=8787
ENV DATA_DIR=/data
EXPOSE 8787
VOLUME ["/data"]
CMD ["node", "src/index.js"]