import express from 'express';
import http from 'http';
import https from 'https';
import path from 'path';
import fs from 'fs';
import { fileURLToPath } from 'url';
import multer from 'multer';
import QRCode from 'qrcode';
import { printServerBanner, getLocalIpAddresses, findAvailablePort } from './src/network.js';
import { getOrCreateCert } from './src/cert.js';
import {
  normalizeCode,
  getRoomItems,
  addTextItem,
  updateTextItem,
  addFileItems,
  addOssFileItem,
  deleteRoomItem,
  clearRoomItems,
  getRoomUploadsDir
} from './src/storage.js';
import {
  getRoomSecurity,
  generateChallenge,
  enableRoomSecurity,
  verifyRoomPassword,
  registerDeviceCredential,
  verifyDeviceAuthentication,
  changeRoomPassword,
  disableRoomSecurity,
  verifyRoomToken
} from './src/security.js';
import { initWebSocketServer, broadcastToRoom } from './src/websocket.js';
import { getOssConfig } from './src/config.js';
import { createPresignedUpload, createSignedDownloadUrl } from './src/oss.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const app = express();
const httpServer = http.createServer(app);
let httpsServer = null;

let currentHttpPort = parseInt(process.env.PORT, 10) || 3000;
let currentHttpsPort = parseInt(process.env.HTTPS_PORT, 10) || (currentHttpPort + 443);

// 中间件配置
app.use(express.json({ limit: '20mb' }));
app.use(express.urlencoded({ extended: true, limit: '20mb' }));

// 静态前端文件托管
app.use(express.static(path.join(__dirname, 'public')));

// 校验 6 位口令格式中间件
function validateRoomCodeMiddleware(req, res, next) {
  const code = req.params.code || req.query.code || req.body?.code;
  const normalized = normalizeCode(code);
  if (!normalized) {
    return res.status(400).json({
      success: false,
      message: '口令必须为6位字母或数字（不区分大小写）'
    });
  }
  req.roomCode = normalized;
  next();
}

// 校验设备密码器安全权限中间件 (若房间开启了设备锁，则必须具备有效 Token)
async function verifyRoomSecurityMiddleware(req, res, next) {
  try {
    const sec = await getRoomSecurity(req.roomCode);
    if (!sec.enabled) {
      return next();
    }

    const token = req.headers['x-room-token'] || req.query.token || req.body?.token;
    if (!token || !verifyRoomToken(req.roomCode, token)) {
      return res.status(403).json({
        success: false,
        needAuth: true,
        needBiometricAuth: sec.credentials.length > 0,
        hasPassword: sec.hasPassword,
        message: '此口令已启用安全保护，请通过空间密码或设备指纹解锁后访问'
      });
    }
    next();
  } catch (err) {
    res.status(500).json({ success: false, message: '权限校验错误: ' + err.message });
  }
}

// Multer 文件上传配置
const storage = multer.diskStorage({
  destination: (req, file, cb) => {
    const code = req.roomCode;
    const dir = getRoomUploadsDir(code);
    cb(null, dir);
  },
  filename: (req, file, cb) => {
    // 原始文件名清理和唯一化
    const rawName = Buffer.from(file.originalname, 'latin1').toString('utf8');
    const ext = path.extname(rawName);
    const basename = path.basename(rawName, ext).replace(/[^\w\u4e00-\u9fa5-_.]/g, '_');
    const uniqueSuffix = `${Date.now()}-${Math.round(Math.random() * 1e6)}`;
    cb(null, `${basename || 'file'}-${uniqueSuffix}${ext}`);
  }
});

// 支持最大 2GB 文件上传（局域网高速传输）
const upload = multer({
  storage,
  limits: {
    fileSize: 2 * 1024 * 1024 * 1024 // 2GB
  }
});

/* ============================================================
   RESTful APIs: 服务信息与二维码
============================================================ */

/**
 * 判断请求是否为「本机直接访问」(经 localhost / 127.0.0.1 直连，且未经反向代理)
 * 只有这种情况下才可以安全地告知本机的局域网地址，公网 / 反向代理访问绝不返回。
 */
function isDirectLocalRequest(req) {
  const remote = req.socket.remoteAddress || '';
  const isLoopback = remote === '::1' || remote === '127.0.0.1' || remote === '::ffff:127.0.0.1';
  const viaProxy = Boolean(req.headers['x-forwarded-for'] || req.headers['x-forwarded-host'] || req.headers['x-real-ip'] || req.headers.forwarded);
  const hostname = (req.headers.host || '').replace(/:\d+$/, '').replace(/^\[|\]$/g, '');
  const isLocalHost = hostname === 'localhost' || hostname === '127.0.0.1' || hostname === '::1';
  return isLoopback && !viaProxy && isLocalHost;
}

/**
 * 获取服务公开信息
 * 注意：不向外暴露服务器的内网 IP / 网卡信息。
 */
app.get('/api/info', (req, res) => {
  const ossCfg = getOssConfig();
  const info = {
    success: true,
    httpsPort: currentHttpsPort || null,
    // 仅告知前端「异步传输」走哪条通道，不暴露任何存储细节
    asyncDirect: ossCfg.enabled
  };

  // 开发者在本机用 localhost 打开时，附带局域网地址，方便生成手机可扫的二维码
  if (isDirectLocalRequest(req)) {
    const lanIp = getLocalIpAddresses()[0]?.address;
    if (lanIp) {
      info.lanOrigin = `http://${lanIp}:${currentHttpPort}`;
      info.lanHttpsOrigin = currentHttpsPort ? `https://${lanIp}:${currentHttpsPort}` : null;
    }
  }

  res.json(info);
});

/**
 * 动态生成二维码图片
 */
app.get('/api/qrcode', async (req, res) => {
  try {
    const text = req.query.text;
    if (!text) {
      return res.status(400).send('Missing text query');
    }
    const svg = await QRCode.toString(text, {
      type: 'svg',
      margin: 1,
      color: {
        dark: '#1e293b',
        light: '#ffffff'
      }
    });
    res.type('image/svg+xml').send(svg);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

/* ============================================================
   RESTful APIs: 异步传输的云端直传通道 (后端预签名上传地址)
============================================================ */

/**
 * 为一次上传分配受控的 OSS 路径、随机文件名与预签名 PUT 地址
 * 前端只管把文件 PUT 到 uploadUrl，路径与文件名完全由后端决定
 */
app.post('/api/rooms/:code/oss/prepare-upload', validateRoomCodeMiddleware, verifyRoomSecurityMiddleware, async (req, res) => {
  try {
    const { originalName, mimeType } = req.body;
    if (!originalName || typeof originalName !== 'string') {
      return res.status(400).json({ success: false, message: '必须提供原始文件名' });
    }

    const upload = createPresignedUpload(req.roomCode, originalName, mimeType);
    res.json({ success: true, originalName, ...upload });
  } catch (err) {
    res.status(500).json({ success: false, message: '分配 OSS 上传地址失败: ' + err.message });
  }
});

/**
 * 前端直传阿里云 OSS 完成后，保存文件元数据并向房间广播
 */
app.post('/api/rooms/:code/oss-item', validateRoomCodeMiddleware, verifyRoomSecurityMiddleware, async (req, res) => {
  try {
    if (!getOssConfig().enabled) {
      return res.status(400).json({ success: false, message: '系统未开启阿里云 OSS 功能' });
    }

    const { originalName, ossKey, size, mimeType } = req.body;
    if (!originalName || !ossKey || typeof ossKey !== 'string') {
      return res.status(400).json({ success: false, message: '缺少 OSS 文件元数据 (originalName 或 ossKey)' });
    }

    // 安全防御：ossKey 必须严格位于「后端根路径/当前口令/」下，且不允许路径穿越
    const expectedPrefix = `${getOssConfig().rootDir}${req.roomCode}/`;
    const rest = ossKey.startsWith(expectedPrefix) ? ossKey.slice(expectedPrefix.length) : null;
    if (!rest || !/^[A-Za-z0-9._-]+$/.test(rest) || rest.includes('..')) {
      return res.status(403).json({ success: false, message: 'OSS 路径非法，必须使用后端分配的存储路径' });
    }

    const item = await addOssFileItem(req.roomCode, {
      originalName,
      ossKey,
      size,
      mimeType
    });

    broadcastToRoom(req.roomCode, 'item_created', item);
    res.status(201).json({ success: true, item });
  } catch (err) {
    res.status(500).json({ success: false, message: '记录 OSS 文件失败: ' + err.message });
  }
});

/* ============================================================
   RESTful APIs: 设备密码器 (WebAuthn / 生物识别锁) 安全接口
============================================================ */

/**
 * 1. 查询口令是否开启了安全保护
 */
app.get('/api/rooms/:code/security', validateRoomCodeMiddleware, async (req, res) => {
  try {
    const sec = await getRoomSecurity(req.roomCode);
    res.json({
      success: true,
      code: req.roomCode,
      enabled: sec.enabled,
      hasPassword: sec.hasPassword,
      createdAt: sec.createdAt,
      count: sec.credentials.length,
      credentials: sec.credentials.map((c) => ({
        id: c.id,
        deviceName: c.deviceName,
        createdAt: c.createdAt
      }))
    });
  } catch (err) {
    res.status(500).json({ success: false, message: err.message });
  }
});

/**
 * 2. 获取一次性认证挑战 (Challenge)
 */
app.get('/api/rooms/:code/security/challenge', validateRoomCodeMiddleware, async (req, res) => {
  try {
    const challenge = generateChallenge(req.roomCode);
    res.json({
      success: true,
      challenge
    });
  } catch (err) {
    res.status(500).json({ success: false, message: err.message });
  }
});

/**
 * 3. 开启安全保护 (设置跨设备空间主密码，可选附带当前设备的密码器凭据)
 */
app.post('/api/rooms/:code/security/enable', validateRoomCodeMiddleware, async (req, res) => {
  try {
    const { password, credential } = req.body;
    const result = await enableRoomSecurity(req.roomCode, {
      password,
      credentialData: credential
    });
    // 广播房间安全状态更新通知
    broadcastToRoom(req.roomCode, 'security_updated', { enabled: true });

    res.json(result);
  } catch (err) {
    res.status(400).json({ success: false, message: err.message });
  }
});

/**
 * 4. 跨设备通过空间密码校验解锁
 */
app.post('/api/rooms/:code/security/verify-password', validateRoomCodeMiddleware, async (req, res) => {
  try {
    const { password } = req.body;
    if (!password) {
      return res.status(400).json({ success: false, message: '请输入空间访问密码' });
    }

    const result = await verifyRoomPassword(req.roomCode, password);
    res.json(result);
  } catch (err) {
    res.status(401).json({ success: false, message: err.message });
  }
});

/**
 * 5. 为当前空间追加绑定新设备锁 (支持一个口令，多个设备锁)
 */
app.post('/api/rooms/:code/security/register-device', validateRoomCodeMiddleware, async (req, res) => {
  try {
    const token = req.headers['x-room-token'] || req.body?.token;
    const { credential } = req.body;
    if (!credential) {
      return res.status(400).json({ success: false, message: '缺少设备凭证数据' });
    }

    const result = await registerDeviceCredential(req.roomCode, token, credential);
    broadcastToRoom(req.roomCode, 'security_updated', { enabled: true });

    res.json(result);
  } catch (err) {
    res.status(400).json({ success: false, message: err.message });
  }
});

/**
 * 6. 提交设备密码器验证 (Touch ID / Face ID / 指纹解锁)
 */
app.post('/api/rooms/:code/security/verify', validateRoomCodeMiddleware, async (req, res) => {
  try {
    const { authResult } = req.body;
    if (!authResult) {
      return res.status(400).json({ success: false, message: '缺少验证结果数据' });
    }

    const result = await verifyDeviceAuthentication(req.roomCode, authResult);
    res.json(result);
  } catch (err) {
    res.status(400).json({ success: false, message: err.message });
  }
});

/**
 * 7. 修改空间访问密码
 */
app.post('/api/rooms/:code/security/change-password', validateRoomCodeMiddleware, async (req, res) => {
  try {
    const token = req.headers['x-room-token'] || req.body?.token;
    const { oldPassword, newPassword } = req.body;
    const result = await changeRoomPassword(req.roomCode, token, oldPassword, newPassword);
    res.json(result);
  } catch (err) {
    res.status(400).json({ success: false, message: err.message });
  }
});

/**
 * 8. 关闭设备加密锁
 */
app.post('/api/rooms/:code/security/disable', validateRoomCodeMiddleware, async (req, res) => {
  try {
    const token = req.headers['x-room-token'] || req.body?.token;
    const result = await disableRoomSecurity(req.roomCode, token);
    
    // 广播房间安全状态更新通知
    broadcastToRoom(req.roomCode, 'security_updated', { enabled: false });

    res.json(result);
  } catch (err) {
    res.status(400).json({ success: false, message: err.message });
  }
});

/* ============================================================
   RESTful APIs: 房间内容增删改查 (受设备安全锁保护)
============================================================ */

/**
 * 校验口令并获取房间内容
 */
app.get('/api/rooms/:code', validateRoomCodeMiddleware, verifyRoomSecurityMiddleware, async (req, res) => {
  try {
    const items = await getRoomItems(req.roomCode);
    const sec = await getRoomSecurity(req.roomCode);

    res.json({
      success: true,
      code: req.roomCode,
      securityEnabled: sec.enabled,
      items
    });
  } catch (err) {
    res.status(500).json({ success: false, message: err.message });
  }
});

/**
 * 添加一条文字
 */
app.post('/api/rooms/:code/text', validateRoomCodeMiddleware, verifyRoomSecurityMiddleware, async (req, res) => {
  try {
    const { content } = req.body;
    if (!content || !content.trim()) {
      return res.status(400).json({ success: false, message: '文字内容不能为空' });
    }

    const newItem = await addTextItem(req.roomCode, content);
    broadcastToRoom(req.roomCode, 'item_created', newItem);

    res.json({ success: true, item: newItem });
  } catch (err) {
    res.status(500).json({ success: false, message: err.message });
  }
});

/**
 * 修改一条文字
 */
app.put('/api/rooms/:code/text/:id', validateRoomCodeMiddleware, verifyRoomSecurityMiddleware, async (req, res) => {
  try {
    const { content } = req.body;
    const { id } = req.params;

    if (!content || !content.trim()) {
      return res.status(400).json({ success: false, message: '文字内容不能为空' });
    }

    const updated = await updateTextItem(req.roomCode, id, content);
    broadcastToRoom(req.roomCode, 'item_updated', updated);

    res.json({ success: true, item: updated });
  } catch (err) {
    res.status(500).json({ success: false, message: err.message });
  }
});

/**
 * 上传文件或图片 (支持多文件)
 */
app.post('/api/rooms/:code/upload', validateRoomCodeMiddleware, verifyRoomSecurityMiddleware, upload.array('files', 20), async (req, res) => {
  try {
    if (!req.files || req.files.length === 0) {
      return res.status(400).json({ success: false, message: '未收到上传文件' });
    }

    const caption = req.body.caption || '';
    const newItems = await addFileItems(req.roomCode, req.files, caption);

    newItems.forEach((item) => {
      broadcastToRoom(req.roomCode, 'item_created', item);
    });

    res.json({ success: true, items: newItems });
  } catch (err) {
    res.status(500).json({ success: false, message: err.message });
  }
});

/**
 * 下载或预览文件
 */
app.get('/api/rooms/:code/files/:filename', validateRoomCodeMiddleware, async (req, res) => {
  try {
    const filename = path.basename(req.params.filename);
    const filePath = path.join(getRoomUploadsDir(req.roomCode), filename);

    const items = await getRoomItems(req.roomCode);
    const item = items.find((i) => i.file && i.file.filename === filename);

    if (!fs.existsSync(filePath)) {
      // 不在本地磁盘：若是云存储中的文件，则跳转到带原始文件名的限时地址
      if (item && item.file.storage === 'oss' && item.file.ossKey && getOssConfig().enabled) {
        const signedUrl = createSignedDownloadUrl(item.file.ossKey, item.file.originalName, req.query.download === '1');
        res.set('Cache-Control', 'no-store');
        return res.redirect(302, signedUrl);
      }
      return res.status(404).send('文件不存在或已被删除');
    }

    const downloadOriginalName = item ? item.file.originalName : filename;

    if (req.query.download === '1') {
      res.download(filePath, downloadOriginalName);
    } else {
      res.sendFile(filePath);
    }
  } catch (err) {
    res.status(500).send('读取文件失败: ' + err.message);
  }
});

/**
 * 删除某条内容
 */
app.delete('/api/rooms/:code/items/:id', validateRoomCodeMiddleware, verifyRoomSecurityMiddleware, async (req, res) => {
  try {
    const { id } = req.params;
    const removed = await deleteRoomItem(req.roomCode, id);
    broadcastToRoom(req.roomCode, 'item_deleted', { id });

    res.json({ success: true, removed });
  } catch (err) {
    res.status(500).json({ success: false, message: err.message });
  }
});

/**
 * 清空当前房间所有内容
 */
app.delete('/api/rooms/:code/clear', validateRoomCodeMiddleware, verifyRoomSecurityMiddleware, async (req, res) => {
  try {
    await clearRoomItems(req.roomCode);
    broadcastToRoom(req.roomCode, 'items_cleared', {});
    res.json({ success: true });
  } catch (err) {
    res.status(500).json({ success: false, message: err.message });
  }
});

// 前端 SPA 页面兜底重定向
app.get('*', (req, res) => {
  res.sendFile(path.join(__dirname, 'public', 'index.html'));
});

// 服务初始化与启动 (同时启动 HTTP 与支持指纹密码器的 HTTPS)
async function bootstrap() {
  const initialPort = parseInt(process.env.PORT, 10) || 3002;
  currentHttpPort = await findAvailablePort(initialPort);

  // 获取或生成 SSL 证书
  let cert = null;
  try {
    cert = await getOrCreateCert();
  } catch (err) {
    console.warn('生成本地自签名 SSL 证书失败，HTTPS 暂不可用:', err.message);
  }

  const serversToInitWs = [httpServer];

  if (cert) {
    const initialHttpsPort = currentHttpPort + 443;
    currentHttpsPort = await findAvailablePort(initialHttpsPort);
    httpsServer = https.createServer({ key: cert.key, cert: cert.cert }, app);
    serversToInitWs.push(httpsServer);
  }

  // 初始化统一 WebSocket 房间连接池
  initWebSocketServer(serversToInitWs);

  // 启动 HTTP 服务
  httpServer.listen(currentHttpPort, '0.0.0.0', () => {
    // 若同时启用了 HTTPS，启动 HTTPS 服务
    if (httpsServer) {
      httpsServer.listen(currentHttpsPort, '0.0.0.0', () => {
        printServerBanner(currentHttpPort, currentHttpsPort);
      });
    } else {
      printServerBanner(currentHttpPort, null);
    }
  });
}

bootstrap().catch((err) => {
  console.error('服务启动遇到致命错误:', err);
  process.exit(1);
});
