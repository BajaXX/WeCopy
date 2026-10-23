import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import { db } from './db.js';
import { getOssConfig } from './config.js';
import { deleteOssObject, deleteOssObjects } from './oss.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT_DIR = path.resolve(__dirname, '..');
const DATA_DIR = path.join(ROOT_DIR, 'data');
const UPLOADS_DIR = path.join(DATA_DIR, 'uploads');

// 确保存储目录存在
if (!fs.existsSync(UPLOADS_DIR)) {
  fs.mkdirSync(UPLOADS_DIR, { recursive: true });
}

/**
 * 校验并规范化 6 位口令 (不区分大小写，统一转为大写)
 */
export function normalizeCode(code) {
  if (!code || typeof code !== 'string') return null;
  const clean = code.trim().toUpperCase();
  if (/^[A-Z0-9]{6}$/.test(clean)) {
    return clean;
  }
  return null;
}

/**
 * 获取房间文件上传存储目录 (文件依然隔离存储在文件夹中)
 */
export function getRoomUploadsDir(code) {
  const normalized = normalizeCode(code);
  const dir = path.join(UPLOADS_DIR, normalized);
  if (!fs.existsSync(dir)) {
    fs.mkdirSync(dir, { recursive: true });
  }
  return dir;
}

/**
 * 生成唯一 ID
 */
function generateId() {
  return `item_${Date.now()}_${Math.random().toString(36).substring(2, 8)}`;
}

/**
 * 读取房间的所有条目 (从 SQLite 数据库)
 */
export async function getRoomItems(code) {
  const normalized = normalizeCode(code);
  if (!normalized) throw new Error('无效的6位口令，仅支持字母和数字');

  const rows = db.prepare(`
    SELECT id, room_code, type, content, file_json, created_at, updated_at
    FROM room_items
    WHERE room_code = ?
    ORDER BY created_at DESC
  `).all(normalized);

  return rows.map((row) => ({
    id: row.id,
    type: row.type,
    content: row.content || '',
    file: row.file_json ? JSON.parse(row.file_json) : undefined,
    createdAt: row.created_at,
    updatedAt: row.updated_at
  }));
}

/**
 * 添加一条文本
 */
export async function addTextItem(code, content) {
  const normalized = normalizeCode(code);
  if (!normalized) throw new Error('无效的6位口令');
  if (typeof content !== 'string' || !content.trim()) {
    throw new Error('文字内容不能为空');
  }

  const now = new Date().toISOString();
  const newItem = {
    id: generateId(),
    type: 'text',
    content: content.trim(),
    createdAt: now,
    updatedAt: now
  };

  db.prepare(`
    INSERT INTO room_items (id, room_code, type, content, file_json, created_at, updated_at)
    VALUES (?, ?, ?, ?, ?, ?, ?)
  `).run(newItem.id, normalized, newItem.type, newItem.content, null, newItem.createdAt, newItem.updatedAt);

  return newItem;
}

/**
 * 修改一条文本
 */
export async function updateTextItem(code, id, content) {
  const normalized = normalizeCode(code);
  if (!normalized) throw new Error('无效的6位口令');
  if (typeof content !== 'string' || !content.trim()) {
    throw new Error('文字内容不能为空');
  }

  const row = db.prepare('SELECT * FROM room_items WHERE id = ? AND room_code = ?').get(id, normalized);
  if (!row) {
    throw new Error('未找到指定内容');
  }
  if (row.type !== 'text') {
    throw new Error('仅支持修改文字类型内容');
  }

  const now = new Date().toISOString();
  const trimmed = content.trim();

  db.prepare(`
    UPDATE room_items
    SET content = ?, updated_at = ?
    WHERE id = ? AND room_code = ?
  `).run(trimmed, now, id, normalized);

  return {
    id: row.id,
    type: 'text',
    content: trimmed,
    createdAt: row.created_at,
    updatedAt: now
  };
}

/**
 * 添加文件或图片条目
 */
export async function addFileItems(code, files, caption = '') {
  const normalized = normalizeCode(code);
  if (!normalized) throw new Error('无效的6位口令');
  if (!files || files.length === 0) {
    throw new Error('上传文件列表为空');
  }

  const now = new Date().toISOString();
  const addedItems = [];

  const insertStmt = db.prepare(`
    INSERT INTO room_items (id, room_code, type, content, file_json, created_at, updated_at)
    VALUES (?, ?, ?, ?, ?, ?, ?)
  `);

  const insertTransaction = db.transaction((fileList) => {
    for (const file of fileList) {
      const isImage = file.mimetype.startsWith('image/');
      const fileData = {
        originalName: Buffer.from(file.originalname, 'latin1').toString('utf8'),
        filename: file.filename,
        size: file.size,
        mimeType: file.mimetype,
        url: `/api/rooms/${normalized}/files/${file.filename}`
      };

      const item = {
        id: generateId(),
        type: isImage ? 'image' : 'file',
        content: caption || '',
        file: fileData,
        createdAt: now,
        updatedAt: now
      };

      insertStmt.run(
        item.id,
        normalized,
        item.type,
        item.content,
        JSON.stringify(item.file),
        item.createdAt,
        item.updatedAt
      );

      addedItems.push(item);
    }
  });

  insertTransaction(files);
  return addedItems;
}

/**
 * 添加一条 P2P 实时直传日志条目 (不保存实体文件，仅在 SQLite 记录传输审计日志)
 */
export async function addP2PLogItem(code, logData = {}) {
  const normalized = normalizeCode(code);
  if (!normalized) throw new Error('无效的6位口令');

  const now = new Date().toISOString();
  const fileMeta = {
    originalName: logData.fileName || '未知文件',
    size: Number(logData.fileSize) || 0,
    mimeType: logData.fileType || 'application/octet-stream',
    senderDevice: logData.senderDevice || '未知设备',
    receiverDevice: logData.receiverDevice || '未知设备',
    transferMode: logData.transferMode || 'p2p', // 'p2p' 或 'relay'
    durationMs: Number(logData.durationMs) || 0,
    isP2P: true
  };

  const newItem = {
    id: generateId(),
    type: 'p2p_log',
    content: logData.content || `[实时传输] 从「${fileMeta.senderDevice}」直传至「${fileMeta.receiverDevice}」`,
    file: fileMeta,
    createdAt: now,
    updatedAt: now
  };

  db.prepare(`
    INSERT INTO room_items (id, room_code, type, content, file_json, created_at, updated_at)
    VALUES (?, ?, ?, ?, ?, ?, ?)
  `).run(newItem.id, normalized, newItem.type, newItem.content, JSON.stringify(fileMeta), newItem.createdAt, newItem.updatedAt);

  return newItem;
}

/**
 * 删除条目对应的底层文件：OSS 文件删云端对象，其余删本地磁盘文件
 */
async function removeStoredFile(normalizedCode, file) {
  if (!file) return;

  if (file.storage === 'oss') {
    if (!file.ossKey) return;
    if (!getOssConfig().enabled) {
      console.error(`[存储] OSS 当前未启用，无法删除云端对象: ${file.ossKey}`);
      return;
    }
    await deleteOssObject(file.ossKey);
    return;
  }

  if (file.filename) {
    // 仅取文件名部分，防止数据被篡改后越出口令目录
    const filePath = path.join(getRoomUploadsDir(normalizedCode), path.basename(file.filename));
    if (fs.existsSync(filePath)) {
      await fs.promises.unlink(filePath);
    }
  }
}

/**
 * 删除单个条目 (如果是文件/图片，物理删除文件)
 */
export async function deleteRoomItem(code, id) {
  const normalized = normalizeCode(code);
  if (!normalized) throw new Error('无效的6位口令');

  const row = db.prepare('SELECT * FROM room_items WHERE id = ? AND room_code = ?').get(id, normalized);
  if (!row) {
    throw new Error('未找到指定内容或已被删除');
  }

  db.prepare('DELETE FROM room_items WHERE id = ? AND room_code = ?').run(id, normalized);

  // 同步删除底层文件 (本地磁盘或 OSS，由条目自身记录的存储位置决定)
  if (row.file_json) {
    try {
      const file = JSON.parse(row.file_json);
      await removeStoredFile(normalized, file);
    } catch (err) {
      console.error(`[存储] 删除底层文件失败 (条目 ${id}):`, err.message);
    }
  }

  return { id, room_code: normalized };
}

/**
 * 清空房间所有内容
 */
export async function clearRoomItems(code) {
  const normalized = normalizeCode(code);
  if (!normalized) throw new Error('无效的6位口令');

  const rows = db.prepare('SELECT file_json FROM room_items WHERE room_code = ? AND file_json IS NOT NULL').all(normalized);
  const uploadsDir = getRoomUploadsDir(normalized);

  // 同步删除所有底层文件：本地文件逐个删除，OSS 对象批量删除
  const ossKeys = [];
  for (const row of rows) {
    try {
      const file = JSON.parse(row.file_json);
      if (file && file.storage === 'oss') {
        if (file.ossKey) ossKeys.push(file.ossKey);
      } else {
        await removeStoredFile(normalized, file);
      }
    } catch (err) {
      console.error('[存储] 删除本地文件失败:', err.message);
    }
  }
  if (ossKeys.length > 0) {
    try {
      if (!getOssConfig().enabled) throw new Error('OSS 当前未启用，无法删除云端对象');
      await deleteOssObjects(ossKeys);
    } catch (err) {
      console.error(`[存储] 批量删除 OSS 对象失败 (${ossKeys.length} 个):`, err.message);
    }
  }

  db.prepare('DELETE FROM room_items WHERE room_code = ?').run(normalized);
  return true;
}

/**
 * 添加阿里云 OSS 直传文件记录
 */
export async function addOssFileItem(code, ossData = {}) {
  const normalized = normalizeCode(code);
  if (!normalized) throw new Error('无效的6位口令');

  const { originalName, ossKey, size, mimeType } = ossData;
  if (!originalName || !ossKey) {
    throw new Error('缺少文件必要元数据');
  }
  // 对外统一使用与本地文件一致的访问地址，由服务端决定实际去哪里取文件
  const storedName = path.posix.basename(ossKey);

  const isImage = (mimeType && mimeType.startsWith('image/')) || /\.(jpg|jpeg|png|gif|webp|svg)$/i.test(originalName);
  const type = isImage ? 'image' : 'file';
  const id = generateId();
  const now = new Date().toISOString();

  const fileInfo = {
    originalName,
    filename: storedName,
    ossKey,
    storage: 'oss',
    size: Number(size) || 0,
    mimeType: mimeType || (isImage ? 'image/jpeg' : 'application/octet-stream'),
    url: `/api/rooms/${normalized}/files/${storedName}`,
    caption: ''
  };

  db.prepare(`
    INSERT INTO room_items (id, room_code, type, content, file_json, created_at, updated_at)
    VALUES (?, ?, ?, ?, ?, ?, ?)
  `).run(id, normalized, type, '', JSON.stringify(fileInfo), now, now);

  return {
    id,
    type,
    content: '',
    file: fileInfo,
    createdAt: now,
    updatedAt: now
  };
}
