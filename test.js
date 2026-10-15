import http from 'http';
import fs from 'fs';
import path from 'path';
import crypto from 'crypto';
import { fileURLToPath } from 'url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

async function request(url, options = {}, body = null) {
  return new Promise((resolve, reject) => {
    const req = http.request(url, options, (res) => {
      let data = '';
      res.on('data', (chunk) => data += chunk);
      res.on('end', () => {
        try {
          resolve({ status: res.statusCode, headers: res.headers, data: JSON.parse(data) });
        } catch {
          resolve({ status: res.statusCode, headers: res.headers, raw: data });
        }
      });
    });
    req.on('error', reject);
    if (body) {
      if (typeof body === 'string' || Buffer.isBuffer(body)) {
        req.write(body);
      } else {
        req.write(JSON.stringify(body));
      }
    }
    req.end();
  });
}

// 模拟 multipart/form-data 上传
async function uploadMockFile(url, fieldName, filename, contentBuffer, mimeType, token = null) {
  const boundary = '----WeCopyTestBoundary' + Date.now();
  const header = `--${boundary}\r\nContent-Disposition: form-data; name="${fieldName}"; filename="${filename}"\r\nContent-Type: ${mimeType}\r\n\r\n`;
  const footer = `\r\n--${boundary}--\r\n`;
  const body = Buffer.concat([
    Buffer.from(header, 'utf-8'),
    contentBuffer,
    Buffer.from(footer, 'utf-8')
  ]);

  const headers = {
    'Content-Type': `multipart/form-data; boundary=${boundary}`,
    'Content-Length': body.length
  };
  if (token) {
    headers['X-Room-Token'] = token;
  }

  return new Promise((resolve, reject) => {
    const req = http.request(url, {
      method: 'POST',
      headers
    }, (res) => {
      let data = '';
      res.on('data', (chunk) => data += chunk);
      res.on('end', () => {
        try {
          resolve({ status: res.statusCode, data: JSON.parse(data) });
        } catch {
          resolve({ status: res.statusCode, raw: data });
        }
      });
    });
    req.on('error', reject);
    req.write(body);
    req.end();
  });
}

async function runTests() {
  const PORT = process.env.TEST_PORT || 3002;
  const BASE = `http://localhost:${PORT}`;
  console.log(`🧪 开始端到端自动化测试 WeCopy (目标地址: ${BASE})...\n`);

  // 1. 测试 /api/info
  console.log('1. 测试 GET /api/info...');
  const infoRes = await request(`${BASE}/api/info`);
  if (infoRes.status !== 200 || !infoRes.data.success) {
    throw new Error('GET /api/info 测试失败: ' + JSON.stringify(infoRes));
  }
  console.log('   ✅ 获取网络信息成功, 主IP:', infoRes.data.primaryIp, 'HTTPS端口:', infoRes.data.httpsPort);

  // 2. 测试口令添加文字 (大小写混用测试 "a8k9m2")...
  console.log('\n2. 测试口令添加文字 (大小写混用测试 "a8k9m2")...');
  const addRes = await request(`${BASE}/api/rooms/a8k9m2/text`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' }
  }, { content: '这是从手机发送的测试复制文本 123456' });

  if (addRes.status !== 200 || !addRes.data.item) {
    throw new Error('POST /api/rooms/a8k9m2/text 失败: ' + JSON.stringify(addRes));
  }
  const itemId = addRes.data.item.id;
  console.log('   ✅ 添加文字成功，返回 ID:', itemId);

  // 3. 用大写口令 "A8K9M2" 获取内容列表
  console.log('\n3. 用大写口令 "A8K9M2" 获取内容列表...');
  const getRes = await request(`${BASE}/api/rooms/A8K9M2`);
  if (getRes.status !== 200 || getRes.data.items.length === 0) {
    throw new Error('GET /api/rooms/A8K9M2 失败: ' + JSON.stringify(getRes));
  }
  const found = getRes.data.items.find(i => i.id === itemId);
  if (!found) {
    throw new Error('未能在 A8K9M2 列表中找到 a8k9m2 写入的数据，口令不统一！');
  }
  console.log('   ✅ 口令大小写完全对齐且数据互通同步！找到文本:', found.content);

  // 4. 重点测试：开启设备密码器 (WebAuthn / 生物识别锁)
  console.log('\n4. 测试开启设备密码器锁 (POST /api/rooms/A8K9M2/security/enable)...');
  const fakeCredId = 'cred_' + crypto.randomBytes(16).toString('hex');
  const enableSecRes = await request(`${BASE}/api/rooms/A8K9M2/security/enable`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' }
  }, {
    credential: {
      id: fakeCredId,
      rawId: fakeCredId,
      type: 'public-key',
      deviceName: 'MacBook Pro (Touch ID)'
    }
  });

  if (enableSecRes.status !== 200 || !enableSecRes.data.token) {
    throw new Error('开启设备密码器失败: ' + JSON.stringify(enableSecRes));
  }
  const issuedToken = enableSecRes.data.token;
  console.log('   ✅ 成功开启设备密码器加密！获取到初次通行 Token:', issuedToken.slice(0, 10) + '...');

  // 5. 验证安全拦截：未提供 Token 或 Token 无效时，尝试访问房间内容必须被 403 拦截！
  console.log('\n5. 验证安全拦截：无 Token 访问被锁房间...');
  const blockedGetRes = await request(`${BASE}/api/rooms/A8K9M2`);
  if (blockedGetRes.status !== 403 || !blockedGetRes.data.needBiometricAuth) {
    throw new Error('安全拦截失效！被锁房间未拦截匿名请求: ' + JSON.stringify(blockedGetRes));
  }
  console.log('   ✅ 安全拦截完全生效！返回 403 needBiometricAuth: true');

  // 6. 模拟设备指纹验证流程：获取 Challenge 并提交验签
  console.log('\n6. 模拟设备密码器 (Touch ID / 指纹) 解锁流程...');
  const chalRes = await request(`${BASE}/api/rooms/A8K9M2/security/challenge`);
  if (chalRes.status !== 200 || !chalRes.data.challenge) {
    throw new Error('获取 Challenge 失败: ' + JSON.stringify(chalRes));
  }
  const serverChallenge = chalRes.data.challenge;

  // 构造 clientDataJSON
  const mockClientData = JSON.stringify({
    type: 'webauthn.get',
    challenge: serverChallenge,
    origin: `http://localhost:${PORT}`
  });
  const mockClientDataBase64Url = Buffer.from(mockClientData, 'utf8').toString('base64url');

  const verifyRes = await request(`${BASE}/api/rooms/A8K9M2/security/verify`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' }
  }, {
    authResult: {
      id: fakeCredId,
      clientDataJSON: mockClientDataBase64Url,
      challenge: serverChallenge
    }
  });

  if (verifyRes.status !== 200 || !verifyRes.data.token) {
    throw new Error('设备指纹模拟验证失败: ' + JSON.stringify(verifyRes));
  }
  const unlockedToken = verifyRes.data.token;
  console.log('   ✅ 设备指纹验签通过！成功颁发新通行 Token:', unlockedToken.slice(0, 10) + '...');

  // 7. 使用解锁 Token 访问受保护的内容
  console.log('\n7. 使用解锁获得的 Token 成功读取房间内容...');
  const authorizedGetRes = await request(`${BASE}/api/rooms/A8K9M2`, {
    headers: { 'X-Room-Token': unlockedToken }
  });
  if (authorizedGetRes.status !== 200 || authorizedGetRes.data.items.length === 0) {
    throw new Error('携带有效 Token 读取内容失败: ' + JSON.stringify(authorizedGetRes));
  }
  console.log('   ✅ 解锁成功！内容数量:', authorizedGetRes.data.items.length);

  // 8. 测试文件上传
  console.log('\n8. 携带 Token 测试模拟文件上传...');
  const dummyFileContent = Buffer.from('NetCopy 局域网传输测试文件内容 ' + Date.now(), 'utf-8');
  const uploadRes = await uploadMockFile(
    `${BASE}/api/rooms/A8K9M2/upload`,
    'files',
    'test-doc.txt',
    dummyFileContent,
    'text/plain',
    unlockedToken
  );
  if (uploadRes.status !== 200 || !uploadRes.data.items || uploadRes.data.items.length === 0) {
    throw new Error('上传文件测试失败: ' + JSON.stringify(uploadRes));
  }
  const uploadedItem = uploadRes.data.items[0];
  console.log('   ✅ 上传成功，文件信息:', uploadedItem.file);

  // 9. 关闭设备密码器保护测试
  console.log('\n9. 测试关闭设备密码器保护 (POST /api/rooms/A8K9M2/security/disable)...');
  const disableRes = await request(`${BASE}/api/rooms/A8K9M2/security/disable`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'X-Room-Token': unlockedToken
    }
  });
  if (disableRes.status !== 200 || !disableRes.data.success) {
    throw new Error('关闭设备保护失败: ' + JSON.stringify(disableRes));
  }
  console.log('   ✅ 关闭设备保护成功！');

  // 10. 验证关闭后免 Token 访问
  console.log('\n10. 验证关闭保护后免锁直接访问...');
  const freeGetRes = await request(`${BASE}/api/rooms/A8K9M2`);
  if (freeGetRes.status !== 200) {
    throw new Error('关闭保护后依然无法免锁访问');
  }
  console.log('   ✅ 恢复为普通免锁模式正常访问');

  // 11. 清理测试数据
  console.log('\n11. 清理测试数据...');
  await request(`${BASE}/api/rooms/A8K9M2/items/${itemId}`, { method: 'DELETE' });
  await request(`${BASE}/api/rooms/A8K9M2/items/${uploadedItem.id}`, { method: 'DELETE' });
  console.log('   ✅ 测试环境已清理完成');

  console.log('\n🎉 所有自动化端到端测试 (含设备密码器全流程) 100% 全部通过！');
}

runTests().catch((err) => {
  console.error('❌ 测试未通过:', err);
  process.exit(1);
});
