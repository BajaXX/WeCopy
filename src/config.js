import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT_DIR = path.resolve(__dirname, '..');

/**
 * 自动加载本地 .env 文件至 process.env (本地优先，同时保留系统环境变量与 Docker 注入)
 */
export function loadEnv(customPath = null) {
  const envPath = customPath || path.join(ROOT_DIR, '.env');
  if (!fs.existsSync(envPath)) return;

  // 1. 尝试使用 Node 20.6+ 原生内置 process.loadEnvFile
  if (typeof process.loadEnvFile === 'function') {
    try {
      process.loadEnvFile(envPath);
      return;
    } catch (e) {
      // 若原生解析失败，降级为内置文本逐行解析
    }
  }

  // 2. 降级兼容解析器
  try {
    const content = fs.readFileSync(envPath, 'utf8');
    const lines = content.split('\n');
    for (const rawLine of lines) {
      const line = rawLine.trim();
      if (!line || line.startsWith('#')) continue;
      const eqIdx = line.indexOf('=');
      if (eqIdx === -1) continue;
      const key = line.substring(0, eqIdx).trim();
      let val = line.substring(eqIdx + 1).trim();

      // 去除首尾引号
      if ((val.startsWith('"') && val.endsWith('"')) || (val.startsWith("'") && val.endsWith("'"))) {
        val = val.substring(1, val.length - 1);
      }

      // 如果环境变量中尚未定义，则注入
      if (process.env[key] === undefined) {
        process.env[key] = val;
      }
    }
  } catch (err) {
    console.warn('[Env] 加载 .env 异常:', err.message);
  }
}

// 自动执行加载
loadEnv();

/**
 * 导出当前 OSS 运行配置
 * 只需 region / bucket / accessKeyId / accessKeySecret 四项即可启用，
 * 后端通过 ali-oss 生成预签名上传地址，无需 RAM 角色 (RoleArn) 与 STS。
 */
export function getOssConfig() {
  const bucket = (process.env.OSS_BUCKET || '').trim();
  const accessKeyId = (process.env.OSS_ACCESS_KEY_ID || '').trim();
  const accessKeySecret = (process.env.OSS_ACCESS_KEY_SECRET || '').trim();

  // 区域兼容 "cn-hangzhou" 与 "oss-cn-hangzhou" 两种写法，统一为 ali-oss 需要的 oss- 前缀
  let region = (process.env.OSS_REGION || '').trim();
  if (region && !region.startsWith('oss-')) {
    region = `oss-${region}`;
  }

  const configured = Boolean(bucket && accessKeyId && accessKeySecret && region);
  // 显式 OSS_ENABLED=false 可强制关闭；未设置时，四项齐全即自动启用
  const enabledEnv = (process.env.OSS_ENABLED || '').trim().toLowerCase();
  const enabled = enabledEnv ? enabledEnv === 'true' && configured : configured;

  // OSS 根路径：为空表示 Bucket 根目录；否则所有上传都放在该路径之下
  const trimmedRoot = String(process.env.OSS_ROOT_DIR || '').trim().replace(/^\/+/, '').replace(/\/+$/, '');
  const rootDir = trimmedRoot ? `${trimmedRoot}/` : '';

  return {
    enabled,
    region,
    bucket,
    accessKeyId,
    accessKeySecret,
    customDomain: (process.env.OSS_CUSTOM_DOMAIN || '').trim(),
    rootDir,
    // 预签名上传地址有效期 (秒)，默认 1800
    expiresSeconds: parseInt(process.env.OSS_EXPIRES_SECONDS || '1800', 10) || 1800
  };
}
