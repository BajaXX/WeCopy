import crypto from 'crypto';
import path from 'path';
import OSS from 'ali-oss';
import { getOssConfig } from './config.js';

/**
 * 创建 ali-oss 客户端 (仅在服务端使用，AccessKey 不会下发到前端)
 */
function createOssClient(config) {
  if (!config.enabled) {
    throw new Error('系统未开启阿里云 OSS 功能，请检查 .env 或环境变量配置');
  }
  if (!config.bucket || !config.accessKeyId || !config.accessKeySecret || !config.region) {
    throw new Error('阿里云 OSS 配置不完整，需提供 OSS_REGION、OSS_BUCKET、OSS_ACCESS_KEY_ID、OSS_ACCESS_KEY_SECRET');
  }

  return new OSS({
    region: config.region,
    bucket: config.bucket,
    accessKeyId: config.accessKeyId,
    accessKeySecret: config.accessKeySecret,
    secure: true
  });
}

/**
 * 后端集中生成 OSS 存储路径与随机文件名
 * 规范：[rootDir][roomCode]/[timestamp]_[随机串][原始扩展名]
 * - 保留原始文件的扩展名
 * - 文件名全随机化，杜绝重名覆盖
 * - 前端无权决定路径，只能使用后端签发的上传地址
 */
export function generateOssKey(roomCode, originalName = '') {
  const config = getOssConfig();
  const ext = path.extname(originalName || '').toLowerCase().replace(/[^a-z0-9.]/g, '');
  const randomFileName = `${Date.now()}_${crypto.randomBytes(12).toString('hex')}${ext}`;
  const cleanRoomCode = String(roomCode || '').trim().toUpperCase();

  return {
    ossKey: `${config.rootDir}${cleanRoomCode}/${randomFileName}`,
    randomFileName
  };
}

/**
 * 为指定房间的一次上传生成「预签名 PUT 地址」
 * 仅需 region / bucket / accessKeyId / accessKeySecret，无需 RAM 角色与 STS。
 * 前端拿到地址后直接 PUT 文件即可，路径与文件名完全由后端决定。
 */
export function createPresignedUpload(roomCode, originalName, mimeType) {
  const config = getOssConfig();
  const client = createOssClient(config);
  const { ossKey, randomFileName } = generateOssKey(roomCode, originalName);
  const contentType = mimeType || 'application/octet-stream';

  const uploadUrl = client.signatureUrl(ossKey, {
    method: 'PUT',
    expires: config.expiresSeconds,
    'Content-Type': contentType
  });

  return {
    ossKey,
    randomFileName,
    uploadUrl,
    contentType,
    expiresIn: config.expiresSeconds
  };
}

/**
 * 生成带原始文件名的限时下载 / 预览地址 (支持私有 Bucket)
 * @param {string} ossKey 对象 Key
 * @param {string} originalName 用户原始文件名
 * @param {boolean} asAttachment true=强制下载，false=浏览器内预览
 */
export function createSignedDownloadUrl(ossKey, originalName, asAttachment = false) {
  const config = getOssConfig();
  const client = createOssClient(config);

  const encoded = encodeURIComponent(originalName).replace(/['()*]/g, (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`);
  const fallback = String(originalName).replace(/[^\x20-\x7e]/g, '_').replace(/["\\]/g, '_');
  const disposition = `${asAttachment ? 'attachment' : 'inline'}; filename="${fallback}"; filename*=UTF-8''${encoded}`;

  const signed = client.signatureUrl(ossKey, {
    method: 'GET',
    expires: 600,
    response: { 'content-disposition': disposition }
  });

  // 配置了自定义域名 / CDN 域名时，替换域名部分 (签名与域名无关)
  if (config.customDomain) {
    const u = new URL(signed);
    return `${config.customDomain.replace(/\/+$/, '')}${u.pathname}${u.search}`;
  }
  return signed;
}

/**
 * 删除 OSS 上的单个对象 (对象不存在时 OSS 同样返回成功，视为幂等)
 */
export async function deleteOssObject(ossKey) {
  if (!ossKey) return;
  const client = createOssClient(getOssConfig());
  await client.delete(ossKey);
}

/**
 * 批量删除 OSS 对象 (DeleteMultipleObjects 单次最多 1000 个，自动分批)
 */
export async function deleteOssObjects(ossKeys = []) {
  const keys = ossKeys.filter(Boolean);
  if (keys.length === 0) return;
  const client = createOssClient(getOssConfig());
  for (let i = 0; i < keys.length; i += 1000) {
    await client.deleteMulti(keys.slice(i, i + 1000), { quiet: true });
  }
}
