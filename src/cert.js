import selfsigned from 'selfsigned';
import { db } from './db.js';
import { getLocalIpAddresses } from './network.js';

// 内存中缓存已加载的 SSL 证书对象，避免反复读库
let inMemoryCert = null;

/**
 * 从 SQLite 数据库读取或自动生成 SSL 证书，并加载到内存中
 */
export async function getOrCreateCert() {
  if (inMemoryCert) {
    return inMemoryCert;
  }

  // 1. 尝试从数据库查询已保存的证书
  const row = db.prepare('SELECT key_pem, cert_pem FROM system_certs WHERE id = ?').get('default');
  if (row && row.key_pem && row.cert_pem) {
    inMemoryCert = {
      key: row.key_pem,
      cert: row.cert_pem
    };
    return inMemoryCert;
  }

  // 2. 数据库中不存在证书，则自动生成全套局域网 SAN 自签名证书
  const ipList = getLocalIpAddresses();
  const altNames = [
    { type: 2, value: 'localhost' },
    { type: 7, ip: '127.0.0.1' }
  ];

  ipList.forEach((item) => {
    altNames.push({ type: 7, ip: item.address });
  });

  const attrs = [
    { name: 'commonName', value: 'WeCopy-Security' },
    { name: 'organizationName', value: 'WeCopy Security' }
  ];

  const pems = await selfsigned.generate(attrs, {
    days: 3650,
    keySize: 2048,
    algorithm: 'sha256',
    extensions: [
      { name: 'basicConstraints', cA: true },
      { name: 'subjectAltName', altNames }
    ]
  });

  // 3. 持久化存入 SQLite 数据库
  db.prepare(`
    INSERT OR REPLACE INTO system_certs (id, key_pem, cert_pem, created_at)
    VALUES (?, ?, ?, ?)
  `).run('default', pems.private, pems.cert, new Date().toISOString());

  // 4. 加载到内存并返回
  inMemoryCert = {
    key: pems.private,
    cert: pems.cert
  };

  return inMemoryCert;
}
