import crypto from 'crypto';
import { db } from './db.js';
import { normalizeCode } from './storage.js';

// 内存中挑战与临时通行证管理 (生命周期与防重放)
const activeChallenges = new Map(); // Map<challengeStr, { code, expiresAt }>
const validTokens = new Map(); // Map<tokenStr, { code, expiresAt }>

/**
 * 读取房间安全配置 (从 SQLite 数据库)
 */
export async function getRoomSecurity(code) {
  const normalized = normalizeCode(code);
  if (!normalized) return { enabled: false, credentials: [] };

  const secRow = db.prepare('SELECT enabled, created_at, updated_at FROM room_security WHERE room_code = ?').get(normalized);
  const credRows = db.prepare('SELECT id, raw_id, type, device_name, created_at FROM room_credentials WHERE room_code = ?').all(normalized);

  return {
    enabled: secRow ? Boolean(secRow.enabled) : false,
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
 * 为已通过指纹/密码器验证的设备颁发访问通行 Token
 */
export function issueRoomToken(code) {
  const normalized = normalizeCode(code);
  const token = `nct_${crypto.randomBytes(24).toString('hex')}`;
  
  // 7天有效期
  validTokens.set(token, {
    code: normalized,
    expiresAt: Date.now() + 7 * 24 * 60 * 60 * 1000
  });

  return token;
}

/**
 * 验证客户端携带的通行 Token 是否有效
 */
export function verifyRoomToken(code, token) {
  const normalized = normalizeCode(code);
  if (!token) return false;

  const record = validTokens.get(token);
  if (!record) return false;

  if (record.code !== normalized || Date.now() > record.expiresAt) {
    validTokens.delete(token);
    return false;
  }

  return true;
}

/**
 * 开启房间设备加密 / 注册设备凭证 (写入 SQLite 数据库)
 */
export async function enableRoomSecurity(code, credentialData) {
  const normalized = normalizeCode(code);
  if (!normalized) throw new Error('无效的6位口令');

  const { id, rawId, type, deviceName } = credentialData;
  if (!id) throw new Error('缺少设备凭证 ID');

  const now = new Date().toISOString();

  const enableTransaction = db.transaction(() => {
    // 1. 确保安全主表启用
    db.prepare(`
      INSERT INTO room_security (room_code, enabled, created_at, updated_at)
      VALUES (?, 1, ?, ?)
      ON CONFLICT(room_code) DO UPDATE SET
        enabled = 1,
        updated_at = excluded.updated_at
    `).run(normalized, now, now);

    // 2. 写入或更新凭证表
    db.prepare(`
      INSERT INTO room_credentials (id, room_code, raw_id, type, device_name, created_at)
      VALUES (?, ?, ?, ?, ?, ?)
      ON CONFLICT(id) DO UPDATE SET
        device_name = excluded.device_name,
        created_at = excluded.created_at
    `).run(id, normalized, rawId || id, type || 'public-key', deviceName || '设备密码器', now);
  });

  enableTransaction();

  const currentSec = await getRoomSecurity(normalized);
  const token = issueRoomToken(normalized);
  return { success: true, token, security: currentSec };
}

/**
 * 校验设备密码器验证结果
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

  // 1. 检查凭据 ID 是否属于该房间已信任的设备
  const matchedCred = sec.credentials.find((c) => c.id === id);
  if (!matchedCred) {
    throw new Error('当前设备尚未绑定到该口令，请使用已绑定的设备或先在原设备上授权');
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
 * 关闭设备密码器加密
 */
export async function disableRoomSecurity(code, token) {
  const normalized = normalizeCode(code);
  if (!normalized) throw new Error('无效的6位口令');

  if (!verifyRoomToken(normalized, token)) {
    throw new Error('未通过设备身份验证，无权关闭加密');
  }

  const now = new Date().toISOString();

  const disableTransaction = db.transaction(() => {
    db.prepare(`
      UPDATE room_security
      SET enabled = 0, updated_at = ?
      WHERE room_code = ?
    `).run(now, normalized);

    db.prepare('DELETE FROM room_credentials WHERE room_code = ?').run(normalized);
  });

  disableTransaction();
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
