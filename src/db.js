import Database from 'better-sqlite3';
import path from 'path';
import fs from 'fs';
import { fileURLToPath } from 'url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT_DIR = path.resolve(__dirname, '..');
const DATA_DIR = path.join(ROOT_DIR, 'data');
const OLD_DB_PATH = path.join(DATA_DIR, 'netcopy.db');
const NEW_DB_PATH = path.join(DATA_DIR, 'wecopy.db');
let DB_PATH = NEW_DB_PATH;
if (fs.existsSync(OLD_DB_PATH) && !fs.existsSync(NEW_DB_PATH)) {
  try {
    fs.renameSync(OLD_DB_PATH, NEW_DB_PATH);
  } catch (e) {
    DB_PATH = OLD_DB_PATH;
  }
}
const UPLOADS_DIR = path.join(DATA_DIR, 'uploads');
const ROOMS_DIR = path.join(DATA_DIR, 'rooms');

// 确保基本数据与上传目录存在
for (const dir of [DATA_DIR, UPLOADS_DIR]) {
  if (!fs.existsSync(dir)) {
    fs.mkdirSync(dir, { recursive: true });
  }
}

// 初始化 SQLite 数据库连接
export const db = new Database(DB_PATH);

// 开启 WAL 模式以获得更优异的读写并发性能
db.pragma('journal_mode = WAL');

// 初始化表结构
db.exec(`
  -- 1. 系统证书表 (包含私钥与证书文本，供启动时直接加载到内存)
  CREATE TABLE IF NOT EXISTS system_certs (
    id TEXT PRIMARY KEY,
    key_pem TEXT NOT NULL,
    cert_pem TEXT NOT NULL,
    created_at TEXT NOT NULL
  );

  -- 2. 房间安全设置表 (口令是否开启保护，包含跨设备主密码与多设备锁)
  CREATE TABLE IF NOT EXISTS room_security (
    room_code TEXT PRIMARY KEY,
    enabled INTEGER NOT NULL DEFAULT 0,
    password_hash TEXT,
    password_salt TEXT,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
  );

  -- 3. 房间设备凭证表 (WebAuthn 公钥与设备指纹凭证)
  CREATE TABLE IF NOT EXISTS room_credentials (
    id TEXT PRIMARY KEY,
    room_code TEXT NOT NULL,
    raw_id TEXT NOT NULL,
    type TEXT NOT NULL,
    device_name TEXT NOT NULL,
    created_at TEXT NOT NULL
  );
  CREATE INDEX IF NOT EXISTS idx_room_credentials_code ON room_credentials(room_code);

  -- 4. 房间条目表 (文字、图片、文件记录)
  CREATE TABLE IF NOT EXISTS room_items (
    id TEXT PRIMARY KEY,
    room_code TEXT NOT NULL,
    type TEXT NOT NULL,
    content TEXT,
    file_json TEXT,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
  );
  CREATE INDEX IF NOT EXISTS idx_room_items_code ON room_items(room_code, created_at DESC);

  -- 5. 房间通行证表 (支持30天免密免验证与持久化，防服务重启失效)
  CREATE TABLE IF NOT EXISTS room_tokens (
    token TEXT PRIMARY KEY,
    room_code TEXT NOT NULL,
    created_at INTEGER NOT NULL,
    expires_at INTEGER NOT NULL
  );
  CREATE INDEX IF NOT EXISTS idx_room_tokens_code ON room_tokens(room_code);
`);

// 平滑为已存在数据库追加字段
try {
  db.exec(`ALTER TABLE room_security ADD COLUMN password_hash TEXT;`);
} catch (e) {}
try {
  db.exec(`ALTER TABLE room_security ADD COLUMN password_salt TEXT;`);
} catch (e) {}

/**
 * 自动迁移旧版本 JSON 格式的数据（若存在）
 */
export function migrateLegacyDataIfNeeded() {
  if (!fs.existsSync(ROOMS_DIR)) return;

  try {
    const files = fs.readdirSync(ROOMS_DIR);
    for (const file of files) {
      if (file.endsWith('.security.json')) {
        const code = file.replace('.security.json', '').toUpperCase();
        try {
          const raw = fs.readFileSync(path.join(ROOMS_DIR, file), 'utf8');
          const data = JSON.parse(raw);
          const now = new Date().toISOString();

          // 写入安全配置
          db.prepare(`
            INSERT OR REPLACE INTO room_security (room_code, enabled, created_at, updated_at)
            VALUES (?, ?, ?, ?)
          `).run(code, data.enabled ? 1 : 0, data.createdAt || now, data.updatedAt || now);

          // 写入凭证
          if (Array.isArray(data.credentials)) {
            const insertCred = db.prepare(`
              INSERT OR REPLACE INTO room_credentials (id, room_code, raw_id, type, device_name, created_at)
              VALUES (?, ?, ?, ?, ?, ?)
            `);
            for (const cred of data.credentials) {
              insertCred.run(cred.id, code, cred.rawId || cred.id, cred.type || 'public-key', cred.deviceName || '设备', cred.createdAt || now);
            }
          }
          fs.renameSync(path.join(ROOMS_DIR, file), path.join(ROOMS_DIR, `${file}.migrated`));
        } catch (e) {
          console.warn(`迁移旧安全配置 ${file} 失败:`, e.message);
        }
      } else if (file.endsWith('.json') && !file.includes('.migrated')) {
        const code = file.replace('.json', '').toUpperCase();
        try {
          const raw = fs.readFileSync(path.join(ROOMS_DIR, file), 'utf8');
          const items = JSON.parse(raw);
          if (Array.isArray(items)) {
            const insertItem = db.prepare(`
              INSERT OR REPLACE INTO room_items (id, room_code, type, content, file_json, created_at, updated_at)
              VALUES (?, ?, ?, ?, ?, ?, ?)
            `);
            for (const item of items) {
              insertItem.run(
                item.id,
                code,
                item.type,
                item.content || '',
                item.file ? JSON.stringify(item.file) : null,
                item.createdAt,
                item.updatedAt || item.createdAt
              );
            }
          }
          fs.renameSync(path.join(ROOMS_DIR, file), path.join(ROOMS_DIR, `${file}.migrated`));
        } catch (e) {
          console.warn(`迁移旧数据 ${file} 失败:`, e.message);
        }
      }
    }
  } catch (err) {
    console.warn('检查旧数据迁移出错:', err.message);
  }
}

// 启动时自动执行可能存在的老数据平滑迁移
migrateLegacyDataIfNeeded();
