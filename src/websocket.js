import { WebSocketServer, WebSocket } from 'ws';
import url from 'url';
import { normalizeCode } from './storage.js';

/**
 * 房间连接池: Map<ROOM_CODE, Set<WebSocket>>
 */
const roomClients = new Map();

/**
 * 初始化 WebSocket 服务 (支持同时挂载到 HTTP 与 HTTPS 服务器)
 */
export function initWebSocketServer(servers) {
  const serverList = (Array.isArray(servers) ? servers : [servers]).filter(Boolean);
  const wss = new WebSocketServer({ noServer: true });

  serverList.forEach((server) => {
    server.on('upgrade', (request, socket, head) => {
      wss.handleUpgrade(request, socket, head, (ws) => {
        wss.emit('connection', ws, request);
      });
    });
  });

  wss.on('connection', (ws, req) => {
    const parsedUrl = url.parse(req.url, true);
    const codeParam = parsedUrl.query.code;
    const roomCode = normalizeCode(codeParam);

    if (!roomCode) {
      ws.send(JSON.stringify({
        type: 'error',
        message: '无效的6位口令，连接已拒绝'
      }));
      ws.close(4001, 'Invalid passcode');
      return;
    }

    // 绑定属性
    ws.roomCode = roomCode;
    ws.isAlive = true;

    // 加入房间连接池
    if (!roomClients.has(roomCode)) {
      roomClients.set(roomCode, new Set());
    }
    roomClients.get(roomCode).add(ws);

    // 响应心跳 pong
    ws.on('pong', () => {
      ws.isAlive = true;
    });

    // 欢迎并通知当前在线设备数
    notifyRoomUserCount(roomCode);

    ws.on('message', (message) => {
      try {
        const data = JSON.parse(message.toString());
        if (data.type === 'ping') {
          ws.send(JSON.stringify({ type: 'pong' }));
        }
      } catch (e) {
        // 忽略非JSON消息
      }
    });

    ws.on('close', () => {
      const clients = roomClients.get(roomCode);
      if (clients) {
        clients.delete(ws);
        if (clients.size === 0) {
          roomClients.delete(roomCode);
        } else {
          notifyRoomUserCount(roomCode);
        }
      }
    });

    ws.on('error', (err) => {
      console.warn(`[WS Error] 房间 ${roomCode}:`, err.message);
    });
  });

  // 定时心跳检测 (每 25 秒)
  const heartbeatInterval = setInterval(() => {
    wss.clients.forEach((ws) => {
      if (ws.isAlive === false) {
        return ws.terminate();
      }
      ws.isAlive = false;
      ws.ping();
    });
  }, 25000);

  wss.on('close', () => {
    clearInterval(heartbeatInterval);
  });

  return wss;
}

/**
 * 通知房间当前在线设备数
 */
function notifyRoomUserCount(roomCode) {
  const clients = roomClients.get(roomCode);
  const count = clients ? clients.size : 0;
  broadcastToRoom(roomCode, 'online_count', { count });
}

/**
 * 向指定房间广播事件
 * @param {string} code 6位口令
 * @param {string} type 事件名称
 * @param {any} data 负载数据
 * @param {WebSocket|null} excludeWs 排除的客户端(可选)
 */
export function broadcastToRoom(code, type, data, excludeWs = null) {
  const normalized = normalizeCode(code);
  if (!normalized) return;

  const clients = roomClients.get(normalized);
  if (!clients || clients.size === 0) return;

  const payload = JSON.stringify({
    type,
    data,
    timestamp: Date.now()
  });

  clients.forEach((client) => {
    if (client !== excludeWs && client.readyState === WebSocket.OPEN) {
      client.send(payload);
    }
  });
}
