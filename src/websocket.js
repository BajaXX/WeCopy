import { WebSocketServer, WebSocket } from 'ws';
import url from 'url';
import { normalizeCode, addP2PLogItem } from './storage.js';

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

    // 绑定基础属性
    ws.roomCode = roomCode;
    ws.clientId = parsedUrl.query.clientId || `client_${Date.now()}_${Math.random().toString(36).substring(2, 7)}`;
    ws.deviceName = parsedUrl.query.deviceName || '未知终端';
    ws.isAlive = true;
    ws.lastActiveAt = Date.now();

    // 加入房间连接池 (自动清理相同 clientId 的僵死旧连接，防止刷新页面产生幽灵设备)
    if (!roomClients.has(roomCode)) {
      roomClients.set(roomCode, new Set());
    }
    const currentRoomSet = roomClients.get(roomCode);
    for (const oldClient of currentRoomSet) {
      if (oldClient.clientId === ws.clientId && oldClient !== ws) {
        currentRoomSet.delete(oldClient);
        try {
          oldClient.terminate();
        } catch (e) {}
      }
    }
    currentRoomSet.add(ws);

    // 响应心跳 pong
    ws.on('pong', () => {
      ws.isAlive = true;
      ws.lastActiveAt = Date.now();
    });

    // 欢迎并通知当前在线设备列表与总数
    notifyRoomUserCount(roomCode);

    ws.on('message', async (message) => {
      try {
        const data = JSON.parse(message.toString());
        ws.lastActiveAt = Date.now();
        
        // 1. 心跳响应
        if (data.type === 'ping') {
          ws.isAlive = true;
          ws.send(JSON.stringify({ type: 'pong' }));
          return;
        }

        // 2. 客户端主动离开 (页面刷新、切后台或关闭标签页)
        if (data.type === 'client_leave') {
          const clients = roomClients.get(roomCode);
          if (clients) {
            clients.delete(ws);
            if (clients.size === 0) {
              roomClients.delete(roomCode);
            } else {
              notifyRoomUserCount(roomCode);
            }
          }
          try { ws.close(1000, 'Client left'); } catch (e) {}
          return;
        }

        // 3. 客户端初始化自身元数据 (设备名称、唯一 ClientId)
        if (data.type === 'client_init') {
          const targetId = data.clientId || ws.clientId;
          if (data.deviceName) ws.deviceName = data.deviceName;
          if (targetId && targetId !== ws.clientId) {
            const set = roomClients.get(roomCode);
            if (set) {
              for (const oldClient of set) {
                if (oldClient.clientId === targetId && oldClient !== ws) {
                  set.delete(oldClient);
                  try { oldClient.terminate(); } catch (e) {}
                }
              }
            }
            ws.clientId = targetId;
          }
          notifyRoomUserCount(roomCode);
          return;
        }

        // 3. WebRTC P2P 请求信令 (发送方 -> 接收方)
        if (data.type === 'p2p_request') {
          sendToTargetOrBroadcast(roomCode, data.targetId, {
            type: 'p2p_request',
            fileId: data.fileId,
            fileName: data.fileName,
            fileSize: data.fileSize,
            fileType: data.fileType,
            senderId: ws.clientId,
            senderDevice: ws.deviceName
          }, ws);
          return;
        }

        // 4. WebRTC P2P 响应信令 (接收方同意/拒绝 -> 发送方)
        if (data.type === 'p2p_response') {
          sendToTargetOrBroadcast(roomCode, data.targetId, {
            type: 'p2p_response',
            fileId: data.fileId,
            accepted: !!data.accepted,
            reason: data.reason || '',
            responderId: ws.clientId,
            responderDevice: ws.deviceName
          }, ws);
          return;
        }

        // 5. WebRTC P2P 握手信令 (Offer / Answer / ICE Candidate)
        if (data.type === 'p2p_signal') {
          sendToTargetOrBroadcast(roomCode, data.targetId, {
            type: 'p2p_signal',
            fileId: data.fileId,
            senderId: ws.clientId,
            signal: data.signal
          }, ws);
          return;
        }

        // 6. WebSocket 降级实时中继 (纯内存流式分片，不写入磁盘)
        if (data.type === 'p2p_relay_chunk') {
          sendToTargetOrBroadcast(roomCode, data.targetId, {
            type: 'p2p_relay_chunk',
            fileId: data.fileId,
            senderId: ws.clientId,
            chunkIndex: data.chunkIndex,
            totalChunks: data.totalChunks,
            chunkData: data.chunkData,
            isLast: !!data.isLast
          }, ws);
          return;
        }

        // 7. P2P / 中继传输完成：在服务端记录审计日志并广播给房间
        if (data.type === 'p2p_log') {
          try {
            const newItem = await addP2PLogItem(roomCode, {
              fileName: data.fileName,
              fileSize: data.fileSize,
              fileType: data.fileType,
              senderDevice: data.senderDevice || ws.deviceName,
              receiverDevice: data.receiverDevice || '未知接收端',
              transferMode: data.transferMode || 'p2p',
              durationMs: data.durationMs || 0
            });
            // 广播新生成的日志条目
            broadcastToRoom(roomCode, 'item_created', newItem);
          } catch (logErr) {
            console.warn('[P2P Log Error]:', logErr.message);
          }
          return;
        }

      } catch (e) {
        // 忽略非JSON格式或解析错误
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

  // 定时心跳与僵尸连接检测 (每 15 秒)
  const heartbeatInterval = setInterval(() => {
    const now = Date.now();
    wss.clients.forEach((ws) => {
      // 超过 45 秒无任何活跃迹象，或者 ping 后未回应 pong，坚决踢除
      if (ws.isAlive === false || (ws.lastActiveAt && (now - ws.lastActiveAt > 45000))) {
        return ws.terminate();
      }
      ws.isAlive = false;
      try {
        ws.ping();
      } catch (e) {
        ws.terminate();
      }
    });
  }, 15000);

  wss.on('close', () => {
    clearInterval(heartbeatInterval);
  });

  return wss;
}

/**
 * 通知房间当前在线设备列表及数量 (深度过滤已断开/非OPEN连接，严格按 clientId 去重)
 */
function notifyRoomUserCount(roomCode) {
  const clients = roomClients.get(roomCode);
  if (!clients) {
    broadcastToRoom(roomCode, 'online_count', { count: 0, clients: [] });
    return;
  }

  const activeClients = [];
  const seenClientIds = new Set();

  for (const c of Array.from(clients)) {
    if (c.readyState !== WebSocket.OPEN) {
      clients.delete(c);
      try { c.terminate(); } catch (e) {}
      continue;
    }
    // 同一终端去重保护：每个 clientId 仅保留最新一个连接
    if (seenClientIds.has(c.clientId)) {
      clients.delete(c);
      try { c.terminate(); } catch (e) {}
      continue;
    }
    seenClientIds.add(c.clientId);
    activeClients.push({
      clientId: c.clientId,
      deviceName: c.deviceName || '在线终端'
    });
  }

  if (clients.size === 0) {
    roomClients.delete(roomCode);
  }

  broadcastToRoom(roomCode, 'online_count', {
    count: activeClients.length,
    clients: activeClients
  });
}

/**
 * 发送给指定 ClientId 或广播给房间内所有其他设备
 */
function sendToTargetOrBroadcast(roomCode, targetId, payload, senderWs) {
  const clients = roomClients.get(roomCode);
  if (!clients) return;

  const msg = JSON.stringify(payload);

  if (targetId) {
    // 定向发给目标客户端
    for (const client of clients) {
      if (client.clientId === targetId && client.readyState === WebSocket.OPEN) {
        client.send(msg);
        return;
      }
    }
  }

  // 若无指定目标，则广播给除自己以外的所有客户端
  for (const client of clients) {
    if (client !== senderWs && client.readyState === WebSocket.OPEN) {
      client.send(msg);
    }
  }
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
  const clients = roomClients.get(normalized);
  if (!clients || clients.size === 0) return;

  const dataObj = (data && typeof data === 'object') ? data : { value: data };
  // 双向兼容：同时平铺字段，并保留 data 字段，确保外层 type 不被覆写
  const payload = JSON.stringify({
    ...dataObj,
    type,
    data: dataObj
  });

  for (const client of clients) {
    if (client !== excludeWs && client.readyState === WebSocket.OPEN) {
      client.send(payload);
    }
  }
}
