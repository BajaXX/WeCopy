import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import { db } from './db.js';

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

  // 物理删除磁盘文件
  if (row.file_json) {
    try {
      const file = JSON.parse(row.file_json);
      if (file && file.filename) {
        const filePath = path.join(getRoomUploadsDir(normalized), file.filename);
        if (fs.existsSync(filePath)) {
          await fs.promises.unlink(filePath);
        }
      }
    } catch (err) {
      console.warn('删除物理文件失败:', err.message);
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

  // 物理删除所有文件
  for (const row of rows) {
    try {
      const file = JSON.parse(row.file_json);
      if (file && file.filename) {
        const filePath = path.join(uploadsDir, file.filename);
        if (fs.existsSync(filePath)) {
          await fs.promises.unlink(filePath);
        }
      }
    } catch (e) {}
  }

  db.prepare('DELETE FROM room_items WHERE room_code = ?').run(normalized);
  return true;
}
