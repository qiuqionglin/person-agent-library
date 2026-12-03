# Relay · 个人 Agent 能力库
# 构建：docker build -t relay .
# 运行：docker run -d -p 127.0.0.1:7077:7077 -v relay-data:/data --name relay relay
FROM node:22-bookworm-slim

# Chromium 用于「网站与账号」里的浏览器登录与页面读取；不需要可构建时传 --build-arg WITH_BROWSER=0
# 容器里 Chromium 自带的沙箱通常无法启用（宿主机限制用户命名空间），由容器本身提供隔离，所以关闭它（BROWSER_NO_SANDBOX=1）
ARG WITH_BROWSER=1
RUN apt-get update && apt-get install -y --no-install-recommends poppler-utils unzip git openssh-client && rm -rf /var/lib/apt/lists/*
RUN if [ "$WITH_BROWSER" = "1" ]; then \
      apt-get update \
      && apt-get install -y --no-install-recommends chromium fonts-noto-cjk ca-certificates \
      && rm -rf /var/lib/apt/lists/*; \
    fi

WORKDIR /app
ENV NODE_ENV=production \
    PORT=7077 \
    HOST=0.0.0.0 \
    DATA_DIR=/data \
    CHROME_PATH=/usr/bin/chromium \
    BROWSER_NO_SANDBOX=1

# 运行依赖只有 MCP 官方 SDK（用于连接上游 MCP 服务）；测试脚本不进镜像
COPY package.json package-lock.json ./
RUN npm ci --omit=dev --no-audit --no-fund && npm cache clean --force
COPY server.mjs ./
COPY src ./src
COPY public ./public
COPY assets ./assets

RUN mkdir -p /data && chown -R node:node /data /app
USER node
VOLUME ["/data"]
EXPOSE 7077

HEALTHCHECK --interval=30s --timeout=5s --start-period=10s --retries=3 \
  CMD node -e "fetch('http://127.0.0.1:'+(process.env.PORT||7077)+'/healthz').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"

CMD ["node", "server.mjs"]
