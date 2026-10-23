import crypto from 'crypto';
import { db } from './db.js';
import { normalizeCode } from './storage.js';

// 内存中挑战与临时通行证管理 (生命周期与防重放)
const activeChallenges = new Map(); // Map<challengeStr, { code, expiresAt }>
const validTokens = new Map(); // Map<tokenStr, { code, expiresAt }>

// 启动时从 SQLite 加载未过期的 30 天登录凭证 (保证服务重启后免密免验依然有效)
try {
  const now = Date.now();
  db.prepare('DELETE FROM room_tokens WHERE expires_at < ?').run(now);
  const rows = db.prepare('SELECT token, room_code, expires_at FROM room_tokens WHERE expires_at >= ?').all(now);
  for (const r of rows) {
    validTokens.set(r.token, { code: r.room_code, expiresAt: r.expires_at });
  }
} catch (e) {}

/**
 * 密码哈希与盐值计算 (基于 pbkdf2-sha256)
 */
export function hashPassword(password, salt) {
  return crypto.pbkdf2Sync(String(password), salt, 10000, 32, 'sha256').toString('hex');
}

/**
 * 验证密码是否与哈希一致 (恒定时间比对防时序攻击)
 */
export function verifyPassword(password, storedHash, salt) {
  if (!password || !storedHash || !salt) return false;
  try {
    const hash = hashPassword(password, salt);
    return crypto.timingSafeEqual(Buffer.from(hash, 'hex'), Buffer.from(storedHash, 'hex'));
  } catch (e) {
    return false;
  }
}

/**
 * 读取房间安全配置 (从 SQLite 数据库)
 */
export async function getRoomSecurity(code) {
  const normalized = normalizeCode(code);
  if (!normalized) return { enabled: false, hasPassword: false, credentials: [] };

  const secRow = db.prepare('SELECT enabled, password_hash, created_at, updated_at FROM room_security WHERE room_code = ?').get(normalized);
  const credRows = db.prepare('SELECT id, raw_id, type, device_name, created_at FROM room_credentials WHERE room_code = ?').all(normalized);

  return {
    enabled: secRow ? Boolean(secRow.enabled) : false,
    hasPassword: Boolean(secRow?.password_hash),
    createdAt: secRow?.created_at,
    updatedAt: secRow?.updated_at,
    credentials: credRows.map((c) => ({
      id: c.id,
      rawId: c.raw_id,
      type: c.type,
      deviceName: c.device_name,
      createdAt: c.created_at
    }))
  };
}

/**
 * 生成用于 WebAuthn 调起的随机 Challenge (防重放攻击)
 */
export function generateChallenge(code) {
  const normalized = normalizeCode(code);
  const challenge = crypto.randomBytes(32).toString('base64url');
  
  // 3分钟有效期
  activeChallenges.set(challenge, {
    code: normalized,
    expiresAt: Date.now() + 3 * 60 * 1000
  });

  return challenge;
}

/**
 * 校验并消耗 Challenge
 */
function verifyAndConsumeChallenge(code, challenge) {
  const normalized = normalizeCode(code);
  const record = activeChallenges.get(challenge);
  if (!record) return false;

  activeChallenges.delete(challenge);
  if (record.code !== normalized || Date.now() > record.expiresAt) {
    return false;
  }
  return true;
}

/**
 * 为已通过指纹/密码验证的设备颁发访问通行 Token (30天免密有效期，持久化至 SQLite)
 */
export function issueRoomToken(code) {
  const normalized = normalizeCode(code);
  const token = `nct_${crypto.randomBytes(24).toString('hex')}`;
  const now = Date.now();
  const expiresAt = now + 30 * 24 * 60 * 60 * 1000; // 30天有效期
  
  validTokens.set(token, {
    code: normalized,
    expiresAt
  });

  try {
    db.prepare(`
      INSERT OR REPLACE INTO room_tokens (token, room_code, created_at, expires_at)
      VALUES (?, ?, ?, ?)
    `).run(token, normalized, now, expiresAt);
  } catch (e) {
    console.warn('[Security] 保存通行 Token 失败:', e.message);
  }

  return token;
}

/**
 * 验证客户端携带的通行 Token 是否有效 (支持 SQLite 持久化回查)
 */
export function verifyRoomToken(code, token) {
  const normalized = normalizeCode(code);
  if (!token) return false;

  let record = validTokens.get(token);
  if (!record) {
    try {
      const row = db.prepare('SELECT room_code, expires_at FROM room_tokens WHERE token = ?').get(token);
      if (row) {
        record = { code: row.room_code, expiresAt: row.expires_at };
        validTokens.set(token, record);
      }
    } catch (e) {}
  }
  if (!record) return false;

  if (record.code !== normalized || Date.now() > record.expiresAt) {
    validTokens.delete(token);
    try { db.prepare('DELETE FROM room_tokens WHERE token = ?').run(token); } catch (e) {}
    return false;
  }

  return true;
}

/**
 * 开启房间设备加密 / 设置空间主访问密码与当前设备凭证
 */
export async function enableRoomSecurity(code, options = {}) {
  const normalized = normalizeCode(code);
  if (!normalized) throw new Error('无效的6位口令');

  const { password, credentialData } = options;

  // 检查已有密码状态
  const secRow = db.prepare('SELECT password_hash, password_salt FROM room_security WHERE room_code = ?').get(normalized);
  let salt = secRow?.password_salt;
  let hash = secRow?.password_hash;

  if (password && typeof password === 'string' && password.trim()) {
    const trimmed = password.trim();
    if (trimmed.length < 4) {
      throw new Error('空间访问密码长度不能少于 4 位');
    }
    salt = crypto.randomBytes(16).toString('hex');
    hash = hashPassword(trimmed, salt);
  } else if (!hash) {
    throw new Error('开启保护必须设置空间访问密码，以便跨设备访问');
  }

  const now = new Date().toISOString();

  const enableTransaction = db.transaction(() => {
    // 1. 确保安全主表启用并更新密码
    db.prepare(`
      INSERT INTO room_security (room_code, enabled, password_hash, password_salt, created_at, updated_at)
      VALUES (?, 1, ?, ?, ?, ?)
      ON CONFLICT(room_code) DO UPDATE SET
        enabled = 1,
        password_hash = excluded.password_hash,
        password_salt = excluded.password_salt,
        updated_at = excluded.updated_at
    `).run(normalized, hash, salt, now, now);

    // 2. 若附带了当前设备的设备锁凭据，写入凭证表
    if (credentialData && credentialData.id) {
      const { id, rawId, type, deviceName } = credentialData;
      db.prepare(`
        INSERT INTO room_credentials (id, room_code, raw_id, type, device_name, created_at)
        VALUES (?, ?, ?, ?, ?, ?)
        ON CONFLICT(id) DO UPDATE SET
          device_name = excluded.device_name,
          created_at = excluded.created_at
      `).run(id, normalized, rawId || id, type || 'public-key', deviceName || '设备密码器', now);
    }
  });

  enableTransaction();

  const currentSec = await getRoomSecurity(normalized);
  const token = issueRoomToken(normalized);
  return { success: true, token, security: currentSec };
}

/**
 * 跨设备输入空间密码进行校验解锁
 */
export async function verifyRoomPassword(code, password) {
  const normalized = normalizeCode(code);
  if (!normalized) throw new Error('无效的6位口令');

  const secRow = db.prepare('SELECT enabled, password_hash, password_salt FROM room_security WHERE room_code = ?').get(normalized);
  if (!secRow || !secRow.enabled) {
    const token = issueRoomToken(normalized);
    return { success: true, token };
  }

  if (!secRow.password_hash || !secRow.password_salt) {
    throw new Error('该空间未设置访问密码，请使用已绑定的设备解锁');
  }

  if (!password || !verifyPassword(String(password).trim(), secRow.password_hash, secRow.password_salt)) {
    throw new Error('空间访问密码错误，请重新输入');
  }

  const token = issueRoomToken(normalized);
  return { success: true, token };
}

/**
 * 为已解锁的空间追加注册新设备的 WebAuthn 生物识别凭证 (多设备锁支持)
 */
export async function registerDeviceCredential(code, token, credentialData) {
  const normalized = normalizeCode(code);
  if (!normalized) throw new Error('无效的6位口令');

  if (!verifyRoomToken(normalized, token)) {
    throw new Error('无权为此空间添加设备凭证，请先解锁空间');
  }

  const { id, rawId, type, deviceName } = credentialData || {};
  if (!id) throw new Error('缺少设备凭据数据');

  const now = new Date().toISOString();
  db.prepare(`
    INSERT INTO room_credentials (id, room_code, raw_id, type, device_name, created_at)
    VALUES (?, ?, ?, ?, ?, ?)
    ON CONFLICT(id) DO UPDATE SET
      device_name = excluded.device_name,
      created_at = excluded.created_at
  `).run(id, normalized, rawId || id, type || 'public-key', deviceName || '设备密码器', now);

  const currentSec = await getRoomSecurity(normalized);
  return { success: true, security: currentSec };
}

/**
 * 校验设备密码器验证结果 (Touch ID / Face ID / Windows Hello)
 */
export async function verifyDeviceAuthentication(code, authResult) {
  const normalized = normalizeCode(code);
  if (!normalized) throw new Error('无效的6位口令');

  const sec = await getRoomSecurity(normalized);
  if (!sec.enabled) {
    const token = issueRoomToken(normalized);
    return { success: true, token };
  }

  const { id, clientDataJSON } = authResult;

  // 1. 检查凭据 ID 是否属于该房间已信任的设备列表
  const matchedCred = sec.credentials.find((c) => c.id === id);
  if (!matchedCred) {
    throw new Error('当前设备尚未绑定到该口令，请使用空间密码解锁，进入后可一键绑定本设备');
  }

  // 2. 解析 clientDataJSON 验证 Challenge
  let parsedClientData;
  try {
    const rawClientData = Buffer.from(clientDataJSON, 'base64url').toString('utf8');
    parsedClientData = JSON.parse(rawClientData);
  } catch (err) {
    throw new Error('客户端验证数据格式不正确');
  }

  const clientChallenge = parsedClientData.challenge;
  if (!clientChallenge || !verifyAndConsumeChallenge(normalized, clientChallenge)) {
    throw new Error('身份验证请求已过期或无效，请重新验证');
  }

  // 3. 校验通过，颁发 Token
  const token = issueRoomToken(normalized);
  return { success: true, token };
}

/**
 * 修改空间访问密码
 */
export async function changeRoomPassword(code, token, oldPassword, newPassword) {
  const normalized = normalizeCode(code);
  if (!verifyRoomToken(normalized, token)) {
    throw new Error('无权修改密码，请先解锁空间');
  }

  if (!newPassword || typeof newPassword !== 'string' || newPassword.trim().length < 4) {
    throw new Error('新密码长度不能少于 4 位');
  }

  const secRow = db.prepare('SELECT password_hash, password_salt FROM room_security WHERE room_code = ?').get(normalized);
  if (secRow && secRow.password_hash && secRow.password_salt) {
    if (!verifyPassword(oldPassword ? String(oldPassword).trim() : '', secRow.password_hash, secRow.password_salt)) {
      throw new Error('原密码不正确');
    }
  }

  const salt = crypto.randomBytes(16).toString('hex');
  const hash = hashPassword(newPassword.trim(), salt);
  const now = new Date().toISOString();

  db.prepare(`
    UPDATE room_security
    SET password_hash = ?, password_salt = ?, updated_at = ?
    WHERE room_code = ?
  `).run(hash, salt, now, normalized);

  // 密码变更后，清理旧 Token
  try {
    db.prepare('DELETE FROM room_tokens WHERE room_code = ?').run(normalized);
    for (const [t, rec] of validTokens.entries()) {
      if (rec.code === normalized) validTokens.delete(t);
    }
  } catch (e) {}

  return { success: true };
}

/**
 * 关闭设备密码器与空间安全保护
 */
export async function disableRoomSecurity(code, token) {
  const normalized = normalizeCode(code);
  if (!normalized) throw new Error('无效的6位口令');

  if (!verifyRoomToken(normalized, token)) {
    throw new Error('未通过身份验证，无权关闭加密');
  }

  const now = new Date().toISOString();

  const disableTransaction = db.transaction(() => {
    db.prepare(`
      UPDATE room_security
      SET enabled = 0, password_hash = NULL, password_salt = NULL, updated_at = ?
      WHERE room_code = ?
    `).run(now, normalized);

    db.prepare('DELETE FROM room_credentials WHERE room_code = ?').run(normalized);
    db.prepare('DELETE FROM room_tokens WHERE room_code = ?').run(normalized);
  });

  disableTransaction();

  for (const [t, rec] of validTokens.entries()) {
    if (rec.code === normalized) validTokens.delete(t);
  }

  return { success: true };
}

// 定期清理过期内存数据
setInterval(() => {
  const now = Date.now();
  for (const [key, value] of activeChallenges.entries()) {
    if (now > value.expiresAt) activeChallenges.delete(key);
  }
  for (const [key, value] of validTokens.entries()) {
    if (now > value.expiresAt) validTokens.delete(key);
  }
}, 60000);
