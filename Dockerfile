# ==========================================
# 阶段 1: 依赖构建阶段 (支持 x86_64 与 ARM64 原生编译)
# ==========================================
FROM node:22-alpine AS builder

WORKDIR /app

# 安装 C++ 编译环境 (用于编译 better-sqlite3 原生拓展)
RUN apk add --no-cache python3 make g++ gcc

# 优先复制依赖清单，利用 Docker 层缓存
COPY package.json package-lock.json ./

# 仅安装生产环境依赖并完成原生编译
RUN npm ci --omit=dev

# ==========================================
# 阶段 2: 极简运行时生产镜像
# ==========================================
FROM node:22-alpine AS runner

WORKDIR /app

# 设置生产环境变量
ENV NODE_ENV=production \
    PORT=3000 \
    HTTPS_PORT=3443

# 从构建阶段复制已编译好的依赖
COPY --from=builder /app/node_modules ./node_modules
COPY --from=builder /app/package.json ./package.json

# 复制应用源代码与前端静态资源
COPY server.js ./
COPY src/ ./src/
COPY public/ ./public/

# 创建持久化数据目录
RUN mkdir -p /app/data/uploads

# 声明持久化数据卷 (SQLite 数据库与上传文件存储)
VOLUME ["/app/data"]

# 暴露 HTTP 服务端口与 HTTPS 生物识别端口
EXPOSE 3000 3443

# 健康检查
HEALTHCHECK --interval=30s --timeout=5s --start-period=10s --retries=3 \
  CMD wget --no-verbose --tries=1 --spider http://localhost:3000/api/info || exit 1

# 启动服务
CMD ["node", "server.js"]
