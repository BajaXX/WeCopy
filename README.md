<div align="center">

# 📋 微传 (WeCopy)

**现代跨设备极速剪贴板与文件安全快传系统**

全端自适应 · 毫秒直连 · 硬件级生物识别锁 · SQLite 嵌入式存储 · 跨架构 Docker 容器化

[![License: MIT](https://img.shields.io/badge/License-MIT-blue.svg?style=flat-square)](LICENSE)
[![Docker Hub](https://img.shields.io/badge/Docker-Hub-2496ED?style=flat-square&logo=docker&logoColor=white)](https://hub.docker.com)
[![Platform](https://img.shields.io/badge/Platform-linux%2Famd64%20%7C%20linux%2Farm64-success?style=flat-square)](https://github.com)
[![Node.js](https://img.shields.io/badge/Node.js-18%2B%20%7C%2020%2B%20%7C%2022%2B-green.svg?style=flat-square&logo=node.js)](https://nodejs.org)
[![Demo](https://img.shields.io/badge/Online%20Demo-wc.bajax.top-FF6B6B?style=flat-square&logo=google-chrome&logoColor=white)](https://wc.bajax.top)

### 🚀 [立即在线体验 Demo (wc.bajax.top)](https://wc.bajax.top)

[✨ 核心功能](#-核心特性) • [⚡ 快速部署](#-快速部署) • [🌐 公网与 Nginx 配置](#-公网服务器部署与-nginx-反向代理) • [🔐 硬件安全锁](#-硬件级设备密码器加密) • [📱 移动端适配](#-全端自适应移动端深度适配) • [🏗️ 架构设计](#️-系统架构与工作原理)

</div>

---

## 💡 为什么需要微传 (WeCopy)？

在跨多台设备办公与日常生活中，我们经常遇到如下困扰：
- 想把电脑上的一行代码、Token 密钥、配置项或验证码快速发到手机上，却不得不打开第三方聊天软件登录账号，数据容易被审查或打扰；
- 想把手机拍摄的原始高清照片或大体积安装包回传至电脑，传统工具常常强制压缩画质或受限于几十兆的文件大小限制；
- 临时使用他人的电脑或公用设备时，极其抗拒在陌生机器上留下账号登录记录与个人信息；
- 公共网络环境下传输敏感内容，缺乏强有力的防窥探与权限隔离保障。

**微传 (WeCopy)** 为化解上述所有痛点而生：
- **无需注册任何账号**：任意设备打开浏览器，输入 **6 位英数口令**（如 `A8K9M2`），即刻建立隔离的端到端共享空间，相同口令终端毫秒级双向同步；
- **全场景灵活部署**：既能在家庭、办公室同一网络下免公网流量千兆直传，也能部署至云服务器、NAS 并绑定域名随时随地跨公网漫游互通；
- **设备安全硬件托管**：支持调用 Apple Touch ID / Face ID、Windows Hello 或安卓设备指纹，将空间安全性直接托付给受信任的物理硬件密码芯片；
- **数据物理隔离**：基于高性能嵌入式 SQLite（WAL 并发模式），服务与持久化数据目录彻底分离，Docker 容器升级或销毁数据永不丢失。

---

## ✨ 核心特性

### 📱 全端自适应 · 移动端深度优化
- **拒绝界面变形与拥挤**：针对 iPhone、Android 等移动端竖屏（320px~430px）进行深度响应式重构，软键盘弹出时不挤压内容。
- **触控优化**：按钮保证大触击面积，支持「📷 拍照/选图」与「📁 选择文件」一键唤起原生相机与相册，单手操作丝滑顺畅。
- **分类横滑与紧凑标题**：过滤标签支持流畅横滑手势，口令胶囊一触即复制。

### 📝 文字单行独立单元 · 一触即复制
- **智能按行拆分**：多行文本、配置文件、脚本命令自动渲染为精致独立的浅色背景单元。
- **即时触控复制**：鼠标悬停微亮，手指或鼠标点击任意一行，瞬间将该行内容写入系统剪贴板，并呈现绿色高亮即时动效反馈；右上角亦提供整卡一键复制。

### 🔐 空间密码与多设备硬件锁联合防护 (Passkeys / WebAuthn 生物识别)
- **跨设备访问密码基石**：开启空间保护时设置主访问密码（基于 PBKDF2-SHA256 安全哈希加密存储），跨设备访问输入口令后凭密码即可畅通校验，彻底解决纯硬件凭证跨端无法解开的痛点。
- **一个口令，多个设备锁**：新设备凭密码进入空间后，可一键追加绑定当前设备的生物识别硬件锁（Touch ID / Face ID / Windows Hello / 指纹）。
- **已信任设备指纹秒解**：已绑定的设备下次访问时，系统优先直接唤起生物识别秒级免密进入；未绑定的设备则随时使用空间主密码解锁，兼顾极致便捷与跨端高可用。
- **强制权限拦截**：未获密码或硬件授权的匿名请求，一律被服务端 403 严格拦截，杜绝任何未授权的数据读取与文件上传。

### ⚡ 双协议实时同步与全格式传输
- **WebSocket 极速直连**：多端同时在线时，文字录入、图片粘贴或文件变动毫秒级无感同步推送，界面免手动刷新。
- **截屏秒传**：全局监听 `Ctrl+V` / `Cmd+V`，剪贴板内的截屏图片即贴即传，自动生成高清缩略图与全屏 Lightbox 放大预览。
- **大文件无损快传**：支持各类大体积视频、压缩包、文档高速传输，不限格式、不压画质。

### 🌐 WebRTC P2P 实时直传与自动降级中继 (零服务端留存)
- **两种发送方式按需切换**：
  - ☁️ **异步传输**：先上传，其他终端任何时候进入口令均可随时下载，无需对方同时在线；
  - ⚡ **实时直传 (WebRTC P2P)**：端到端加密点对点直传，数据完全不经过服务器硬盘，极速且高度私密。
  - 💡 异步传输默认上传到服务端本地存储；部署人员配置阿里云 OSS 后会自动改为浏览器直传 OSS（见下文），页面上两者对用户完全一致，无需关心文件存在哪里。
- **双端确认与在线感知**：实时直传需空间内至少 2 台设备在线，发送方发起直传后，接收端弹出确认卡片，确认后才建立通道并开始传输。
- **自适应降级机制 (Fallback)**：优先通过 WebRTC DataChannel 穿透直传（内置公共 STUN）；若因复杂对称 NAT 限制直连失败，5 秒内自动透明切换为 WebSocket 内存流式管道中继，确保 100% 成功交付。
- **审计日志留痕**：实时直传完成后，文件零落地服务端磁盘，仅在空间历史流中生成一条绿色的直传审计记录。

### 🔑 30天免密工作台保持与设备在线精准维护
- **30天免密持久化**：首次通过空间密码或硬件指纹解锁后，系统自动在本地颁发并维护 30 天有效通行凭据（持久化至 SQLite，服务重启不失效），刷新网页无感直达工作区；
- **主动退登安全机制**：仅在用户主动点击「切换口令」/「返回首页」时，或凭据过期超过 30 天时，才清空登录凭据并要求重新验证；
- **精准在线生命周期感知**：采用 15 秒应用层保活心跳与页面离开事件 (`beforeunload` / `pagehide`) 自动通知，支持刷新页面时同客户端无缝注销替换，彻底消除离线设备残留与幽灵在线计数。

### 🚀 异步传输接入阿里云 OSS (部署人员可选，仅需 4 项配置)
- **配置门槛低**：只需 `OSS_REGION`、`OSS_BUCKET`、`OSS_ACCESS_KEY_ID`、`OSS_ACCESS_KEY_SECRET` 四项，无需 RAM 角色 / STS，四项齐全即自动启用；
- **后端统一控制路径与文件名**：后端通过 `ali-oss` 签发预签名上传地址，存储路径为 `[OSS_ROOT_DIR][口令]/[时间戳]_[随机串][原扩展名]`，前端无权决定路径；文件名随机生成避免覆盖，界面与下载仍显示原始文件名；
- **AccessKey 不下发前端**：浏览器只拿到一次性、限时、限定 Key 的上传地址；
- **根路径可选**：`OSS_ROOT_DIR` 为空表示直接放在 Bucket 根目录，设置后所有文件都在该路径之下；
- **本地与 Docker 友好**：本地自动读取 `.env`，Docker 通过环境变量配置；
- **下载统一经由本站**：文件地址与本地存储一致（`/api/rooms/<口令>/files/<文件名>`），服务端校验后 302 跳转到带原始文件名的 10 分钟限时下载地址，**Bucket 可保持私有**；如配置 `OSS_CUSTOM_DOMAIN`，跳转时会使用该自定义域名 / CDN 域名；
- **Bucket 前置要求**：需为 Bucket 配置跨域 (CORS，允许来源为你的站点域名，方法 `PUT`，允许头 `*`)；
- **AccessKey 所需权限**：程序不校验权限，请由配置人员为 AccessKey（建议 RAM 子账号）授予该 Bucket（或 `OSS_ROOT_DIR` 对应前缀）的：`oss:PutObject`（上传）、`oss:GetObject`（下载）、`oss:DeleteObject`（删除）；
- **删除同步**：用户删除一条文件记录或清空空间时，后端会同步删除对应文件——异步传输存在 OSS 的调用 `ali-oss` 删除 OSS 对象，存在服务端的删除本地磁盘文件；删除失败只会写入服务端日志，不影响记录删除。

### 💾 嵌入式 SQLite 存储与数据服务隔离
- **高性能持久化**：采用 `better-sqlite3`（WAL 模式），弃用松散的 JSON 文件，证书、安全策略、凭证与内容元数据统一由 SQLite 严谨管理。
- **服务数据彻底解耦**：持久化数据库与物理文件统一收敛于 `./data` 目录，宿主机挂载映射，容器更新升级不影响任何历史数据。

---

## ⚡ 快速部署

微传 (WeCopy) 原生镜像全面支持 **`linux/amd64` (Intel/AMD) 与 `linux/arm64` (Apple Silicon / 树莓派 / ARM 云服务器)**。

### 方式一：Docker Compose 推荐部署（数据持久化隔离）

在服务器或本地电脑上创建 `docker-compose.yml`：

```yaml
version: '3.8'

services:
  wecopy:
    image: bajambp/wecopy:latest
    container_name: wecopy
    restart: unless-stopped
    ports:
      - "3000:3000"   # HTTP 网页与快传服务
      - "3443:3443"   # HTTPS 加密服务 (WebAuthn 设备锁支持)
    environment:
      - NODE_ENV=production
      - PORT=3000
      - HTTPS_PORT=3443
    volumes:
      # 持久化数据目录：映射宿主机 ./data，容器升级销毁数据永不丢失
      - ./data:/app/data
    healthcheck:
      test: ["CMD", "wget", "--spider", "-q", "http://localhost:3000/api/info"]
      interval: 30s
      timeout: 5s
      retries: 3
```

一键启动：
```bash
docker compose up -d
```

### 方式二：Docker CLI 单行快速运行

```bash
# 创建本地数据持久化目录
mkdir -p ./data

# 启动容器并挂载数据目录
docker run -d \
  --name wecopy \
  --restart unless-stopped \
  -p 3000:3000 \
  -p 3443:3443 \
  -v $(pwd)/data:/app/data \
  bajambp/wecopy:latest
```

### 方式三：Node.js 源码直接运行

适用于本地免 Docker 环境：

```bash
# 1. 克隆代码仓库
git clone https://github.com/baja/NetCopy.git
cd NetCopy

# 2. 安装项目依赖
npm install

# 3. 启动服务 (支持端口自动寻优递增)
npm start

# 开发热重载模式
npm run dev
```

---

## 🌐 公网服务器部署与 Nginx 反向代理

将微传部署在公网云服务器（搭配独立域名与标准 SSL 证书）是推荐的生产方案。在公网 HTTPS 域名下，iOS、Mac、Windows、Android 端可零配置直接享受现代 WebAuthn 硬件生物识别能力。

### 生产级 Nginx 反向代理配置示例

在 Nginx 配置中（如 `/etc/nginx/conf.d/wecopy.conf`）：

```nginx
# 1. HTTP 强制跳转 HTTPS
server {
    listen 80;
    server_name wc.bajax.top;
    return 301 https://$host$request_uri;
}

# 2. HTTPS 代理服务核心配置
server {
    listen 443 ssl http2;
    server_name wc.bajax.top;

    # SSL 证书配置 (如 Let's Encrypt 或商业证书)
    ssl_certificate     /etc/nginx/ssl/wc.bajax.top.cer;
    ssl_certificate_key /etc/nginx/ssl/wc.bajax.top.key;
    ssl_protocols       TLSv1.2 TLSv1.3;
    ssl_ciphers         HIGH:!aNULL:!MD5;

    # 关键设置：允许上传大文件 (根据需求调整，例如 500M 或 1000M)
    client_max_body_size 500M;

    location / {
        proxy_pass http://127.0.0.1:3000;

        # 基础反向代理请求头
        proxy_set_header Host $host;
        proxy_set_header X-Real-IP $remote_addr;
        proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
        proxy_set_header X-Forwarded-Proto $scheme;

        # 关键配置：WebSocket 协议升级支持 (实现多端毫秒级实时推送)
        proxy_http_version 1.1;
        proxy_set_header Upgrade $http_upgrade;
        proxy_set_header Connection "upgrade";

        # 保持 WebSocket 长连接保活超时
        proxy_read_timeout 3600s;
        proxy_send_timeout 3600s;
    }
}
```

配置检查与平滑重启：
```bash
sudo nginx -t && sudo systemctl reload nginx
```

---

## 🏗️ 系统架构与工作原理

```text
┌────────────────────────────────────────────────────────┐
│                      各端浏览器设备                    │
│     (PC端 / Mac / iPhone / Android / iPad / 平板)      │
│  [官网 Landing Page] ── 口令门禁 ──> [全功能操作台]    │
└───────────────────────────┬────────────────────────────┘
                            │ HTTPS / WSS (支持局域网直连或公网反代)
                            ▼
┌────────────────────────────────────────────────────────┐
│                   微传 (WeCopy) 核心引擎               │
│                                                        │
│  ┌──────────────────┐           ┌───────────────────┐  │
│  │   Express API    │           │    WebSocket      │  │
│  │ RESTful 数据流转 │           │  多端实时推送池   │  │
│  └────────┬─────────┘           └─────────┬─────────┘  │
│           │                               │            │
│  ┌────────▼───────────────────────────────▼─────────┐  │
│  │  安全层：WebAuthn 挑战校验与房间 Token 门禁拦截器  │  │
│  └────────────────────────┬─────────────────────────┘  │
└───────────────────────────┼────────────────────────────┘
                            │
               持久化挂载卷 (/app/data)
                            │
       ┌────────────────────┴────────────────────┐
       ▼                                         ▼
┌─────────────────────────────┐   ┌─────────────────────────────┐
│    SQLite (wecopy.db)       │   │    物理文件 (/uploads)      │
│ ├─ system_certs  (自签证书) │   │ ├─ A8K9M2/                  │
│ ├─ room_security (安全策略) │   │ │   └─ document.pdf         │
│ ├─ room_credentials (凭证)  │   │ └─ X9P2K1/                  │
│ └─ room_items    (文字/元数)│   │     └─ photo.jpg            │
└─────────────────────────────┘   └─────────────────────────────┘
```

---

## 🔄 GitHub Actions 持续集成与 Docker Hub 自动推送

本项目已内置跨架构全自动化 CI/CD 流水线（`.github/workflows/docker-publish.yml`）。
当向 `main` 分支推送代码或发布 Release Tag（如 `v1.0.0`）时，GitHub Actions 将通过 QEMU 与 Docker Buildx 自动构建 **`linux/amd64` 与 `linux/arm64` 双架构镜像** 并发布到 Docker Hub。

### 自动化配置指南：

1. Fork 或推送项目至您的 GitHub 仓库；
2. 进入仓库设置：**Settings** -> **Secrets and variables** -> **Actions**；
3. 点击 **New repository secret**，添加如下变量：
   - `DOCKERHUB_USERNAME`: 您的 Docker Hub 账号用户名；
   - `DOCKERHUB_TOKEN`: 您的 Docker Hub Access Token；
4. 之后提交代码或打 Tag 即可自动触发流水线构建发布。

---

## ⚙️ 环境变量说明

| 环境变量 | 默认值 | 作用说明 |
| :--- | :--- | :--- |
| `PORT` | `3000` | HTTP 服务监听端口，若被占用系统将自动尝试下一个可用端口 |
| `HTTPS_PORT` | `3443` | HTTPS 服务监听端口（用于本地局域网自签证书安全上下文） |
| `DATA_DIR` | `./data` | 数据持久化根目录（保存 SQLite 数据库与上传文件） |
| `NODE_ENV` | `production` | 运行环境模式 (`production` 或 `development`) |
| `HOST` | `0.0.0.0` | 服务绑定主机 IP 地址 |
| **异步传输接入阿里云 OSS** | (可选) | 本地自动从根目录 `.env` 加载，容器通过环境变量注入；前 4 项齐全即自动启用 |
| `OSS_REGION` | 无 | 存储区域，如 `oss-cn-hangzhou`（`cn-hangzhou` 写法也可） |
| `OSS_BUCKET` | 无 | Bucket 名称 |
| `OSS_ACCESS_KEY_ID` | 无 | AccessKey ID（需具备 PutObject、GetObject、DeleteObject 权限，详见上文） |
| `OSS_ACCESS_KEY_SECRET` | 无 | AccessKey Secret |
| `OSS_ROOT_DIR` | 空 | 根路径；为空表示 Bucket 根目录，设置后所有上传都在该路径之下 |
| `OSS_CUSTOM_DOMAIN` | 空 | 下载跳转使用的自定义域名 / CDN 域名（如 `https://oss.example.com`），需已绑定到该 Bucket |
| `OSS_EXPIRES_SECONDS` | `1800` | 预签名上传地址有效期（秒） |
| `OSS_ENABLED` | 自动 | 设为 `false` 可强制关闭 OSS，异步传输回到服务端本地存储 |

---

## 🧪 自动化测试套件

项目内置全链路端到端自动化测试套件（覆盖网络信息、口令大小写互通、SQLite 读写、设备生物锁挑战与拦截、Token 鉴权、受保护文件上传与环境清理）：

```bash
npm test
```

---

## 🤝 参与贡献

欢迎开发者提交 Issue 与 Pull Request 共同完善微传 (WeCopy)！

1. Fork 本项目仓库；
2. 创建特性分支 (`git checkout -b feature/NewFeature`)；
3. 提交修改 (`git commit -m 'feat: 增加对某个特性的支持'`)；
4. 推送分支 (`git push origin feature/NewFeature`)；
5. 发起 Pull Request。

---

## 📄 开源许可证

本项目基于 [MIT 许可证](LICENSE) 开源，允许商业使用、修改、分发与私人部署。
