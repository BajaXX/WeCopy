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
  deleteRoomItem,
  clearRoomItems,
  getRoomUploadsDir
} from './src/storage.js';
import {
  getRoomSecurity,
  generateChallenge,
  enableRoomSecurity,
  verifyDeviceAuthentication,
  disableRoomSecurity,
  verifyRoomToken
} from './src/security.js';
import { initWebSocketServer, broadcastToRoom } from './src/websocket.js';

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
        needBiometricAuth: true,
        message: '此口令已启用设备密码器保护，请使用设备的指纹/面容解锁后访问'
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
 * 获取服务网络信息（IP列表、访问地址等）
 */
app.get('/api/info', (req, res) => {
  const ipList = getLocalIpAddresses();
  const primaryIp = ipList[0]?.address || 'localhost';

  res.json({
    success: true,
    port: currentHttpPort,
    httpsPort: currentHttpsPort,
    ipList,
    primaryIp,
    primaryUrl: ipList[0] ? `http://${primaryIp}:${currentHttpPort}` : `http://localhost:${currentHttpPort}`,
    primaryHttpsUrl: currentHttpsPort ? (ipList[0] ? `https://${primaryIp}:${currentHttpsPort}` : `https://localhost:${currentHttpsPort}`) : null
  });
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
   RESTful APIs: 设备密码器 (WebAuthn / 生物识别锁) 安全接口
============================================================ */

/**
 * 1. 查询口令是否开启了设备加密锁
 */
app.get('/api/rooms/:code/security', validateRoomCodeMiddleware, async (req, res) => {
  try {
    const sec = await getRoomSecurity(req.roomCode);
    res.json({
      success: true,
      code: req.roomCode,
      enabled: sec.enabled,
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
 * 3. 开启设备加密 / 注册当前设备的密码器凭据
 */
app.post('/api/rooms/:code/security/enable', validateRoomCodeMiddleware, async (req, res) => {
  try {
    const { credential } = req.body;
    if (!credential) {
      return res.status(400).json({ success: false, message: '缺少设备凭据数据' });
    }

    const result = await enableRoomSecurity(req.roomCode, credential);
    // 广播房间安全状态更新通知
    broadcastToRoom(req.roomCode, 'security_updated', { enabled: true });

    res.json(result);
  } catch (err) {
    res.status(500).json({ success: false, message: err.message });
  }
});

/**
 * 4. 提交设备密码器验证 (Touch ID / Face ID / 指纹解锁)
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
 * 5. 关闭设备加密锁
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

    if (!fs.existsSync(filePath)) {
      return res.status(404).send('文件不存在或已被删除');
    }

    const items = await getRoomItems(req.roomCode);
    const item = items.find((i) => i.file && i.file.filename === filename);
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
  const initialPort = parseInt(process.env.PORT, 10) || 3000;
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
