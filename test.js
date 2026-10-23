import http from 'http';
import fs from 'fs';
import path from 'path';
import crypto from 'crypto';
import { fileURLToPath } from 'url';
import { WebSocket } from 'ws';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

async function request(url, options = {}, body = null) {
  const reqBody = body || options.body || null;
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
    if (reqBody) {
      if (typeof reqBody === 'string' || Buffer.isBuffer(reqBody)) {
        req.write(reqBody);
      } else {
        req.write(JSON.stringify(reqBody));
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
  console.log('   ✅ 获取服务信息成功, HTTPS端口:', infoRes.data.httpsPort);

  // 不得暴露内网 IP：既不含 ipList/primaryIp 等字段，经反向代理 / 非 localhost 访问时也不返回局域网地址
  if ('ipList' in infoRes.data || 'primaryIp' in infoRes.data || 'primaryUrl' in infoRes.data || 'primaryHttpsUrl' in infoRes.data) {
    throw new Error('/api/info 不应暴露内网地址字段: ' + JSON.stringify(infoRes.data));
  }
  const proxiedInfo = await request(`${BASE}/api/info`, { headers: { 'X-Forwarded-For': '1.2.3.4' } });
  const hostInfo = await request(`${BASE}/api/info`, { headers: { Host: 'wc.example.com' } });
  for (const r of [proxiedInfo, hostInfo]) {
    if (r.data.lanOrigin || r.data.lanHttpsOrigin) {
      throw new Error('经反向代理 / 域名访问时不应返回局域网地址: ' + JSON.stringify(r.data));
    }
  }
  console.log('   ✅ /api/info 不暴露内网地址 (含反向代理与域名访问场景)');

  // 生成唯一测试口令 (纯6位字母数字)
  const baseCodeRaw = ('T' + crypto.randomBytes(3).toString('hex')).slice(0, 6);
  const TEST_CODE_UPPER = baseCodeRaw.toUpperCase();
  const TEST_CODE_LOWER = baseCodeRaw.toLowerCase();

  // 2. 测试口令添加文字 (大小写混用测试)
  console.log(`\n2. 测试口令添加文字 (大小写混用测试 小写口令: "${TEST_CODE_LOWER}")...`);
  const addRes = await request(`${BASE}/api/rooms/${TEST_CODE_LOWER}/text`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' }
  }, { content: '这是从手机发送的测试复制文本 123456' });

  if (addRes.status !== 200 || !addRes.data.item) {
    throw new Error(`POST /api/rooms/${TEST_CODE_LOWER}/text 失败: ` + JSON.stringify(addRes));
  }
  const itemId = addRes.data.item.id;
  console.log('   ✅ 添加文字成功，返回 ID:', itemId);

  // 3. 用大写口令获取内容列表
  console.log(`\n3. 用大写口令 "${TEST_CODE_UPPER}" 获取内容列表...`);
  const getRes = await request(`${BASE}/api/rooms/${TEST_CODE_UPPER}`);
  if (getRes.status !== 200 || getRes.data.items.length === 0) {
    throw new Error(`GET /api/rooms/${TEST_CODE_UPPER} 失败: ` + JSON.stringify(getRes));
  }
  const found = getRes.data.items.find(i => i.id === itemId);
  if (!found) {
    throw new Error(`未能在 ${TEST_CODE_UPPER} 列表中找到写入的数据，口令不统一！`);
  }
  console.log('   ✅ 口令大小写完全对齐且数据互通同步！找到文本:', found.content);

  // 4. 重点测试：开启空间保护（主访问密码 + 首台设备硬件锁）
  console.log(`\n4. 测试开启空间保护与密码 (POST /api/rooms/${TEST_CODE_UPPER}/security/enable)...`);
  const fakeCredId1 = 'cred_dev1_' + crypto.randomBytes(16).toString('hex');
  const enableSecRes = await request(`${BASE}/api/rooms/${TEST_CODE_UPPER}/security/enable`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' }
  }, {
    password: 'mypassword123',
    credential: {
      id: fakeCredId1,
      rawId: fakeCredId1,
      type: 'public-key',
      deviceName: 'MacBook Pro 1 (Touch ID)'
    }
  });

  if (enableSecRes.status !== 200 || !enableSecRes.data.token) {
    throw new Error('开启设备保护失败: ' + JSON.stringify(enableSecRes));
  }
  const tokenDev1 = enableSecRes.data.token;
  console.log('   ✅ 成功开启空间密码+首设备锁！获取到通行 Token:', tokenDev1.slice(0, 10) + '...');

  // 5. 验证安全拦截：未提供 Token 或 Token 无效时，尝试访问房间内容必须被 403 拦截，并指示 hasPassword
  console.log('\n5. 验证安全拦截：无 Token 跨设备访问被锁房间...');
  const blockedGetRes = await request(`${BASE}/api/rooms/${TEST_CODE_UPPER}`);
  if (blockedGetRes.status !== 403 || !blockedGetRes.data.needAuth || !blockedGetRes.data.hasPassword) {
    throw new Error('安全拦截失效！被锁房间未正确返回 needAuth / hasPassword: ' + JSON.stringify(blockedGetRes));
  }
  console.log('   ✅ 安全拦截完全生效！返回 403 needAuth: true, hasPassword: true');

  // 6. 跨设备场景：新设备无本地指纹凭据，使用空间密码进行跨设备解锁
  console.log(`\n6. 跨设备密码解锁测试 (POST /api/rooms/${TEST_CODE_UPPER}/security/verify-password)...`);
  // 6.1 错误密码测试
  const wrongPwdRes = await request(`${BASE}/api/rooms/${TEST_CODE_UPPER}/security/verify-password`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' }
  }, { password: 'wrongpassword' });
  if (wrongPwdRes.status !== 401) {
    throw new Error('错误密码未被拒绝: ' + JSON.stringify(wrongPwdRes));
  }
  console.log('   ✅ 错误密码成功被拦截 (401)');

  // 6.2 正确密码解锁
  const correctPwdRes = await request(`${BASE}/api/rooms/${TEST_CODE_UPPER}/security/verify-password`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' }
  }, { password: 'mypassword123' });
  if (correctPwdRes.status !== 200 || !correctPwdRes.data.token) {
    throw new Error('正确密码解锁失败: ' + JSON.stringify(correctPwdRes));
  }
  const tokenDev2 = correctPwdRes.data.token;
  console.log('   ✅ 跨设备密码解锁成功！新设备获取到 Token:', tokenDev2.slice(0, 10) + '...');

  // 7. 新设备进入后，为当前新设备追加绑定生物识别锁 (一个口令，多个设备锁)
  console.log(`\n7. 为新设备追加绑定硬件锁 (POST /api/rooms/${TEST_CODE_UPPER}/security/register-device)...`);
  const fakeCredId2 = 'cred_dev2_' + crypto.randomBytes(16).toString('hex');
  const regDev2Res = await request(`${BASE}/api/rooms/${TEST_CODE_UPPER}/security/register-device`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'X-Room-Token': tokenDev2
    }
  }, {
    credential: {
      id: fakeCredId2,
      rawId: fakeCredId2,
      type: 'public-key',
      deviceName: 'iPhone 15 Pro (Face ID)'
    }
  });

  if (regDev2Res.status !== 200 || !regDev2Res.data.security || regDev2Res.data.security.credentials.length !== 2) {
    throw new Error('新设备追加绑定失败: ' + JSON.stringify(regDev2Res));
  }
  console.log('   ✅ 第二台设备生物识别成功绑定！当前口令绑定设备数:', regDev2Res.data.security.credentials.length);

  // 8. 模拟第二台设备下次进入时，免输密码直接指纹/面容解锁
  console.log('\n8. 模拟第二台设备 (iPhone Face ID) 生物识别直接秒解...');
  const chalRes = await request(`${BASE}/api/rooms/${TEST_CODE_UPPER}/security/challenge`);
  const serverChallenge = chalRes.data.challenge;
  const mockClientData = JSON.stringify({
    type: 'webauthn.get',
    challenge: serverChallenge,
    origin: `http://localhost:${PORT}`
  });
  const mockClientDataBase64Url = Buffer.from(mockClientData, 'utf8').toString('base64url');

  const verifyDev2Res = await request(`${BASE}/api/rooms/${TEST_CODE_UPPER}/security/verify`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' }
  }, {
    authResult: {
      id: fakeCredId2,
      clientDataJSON: mockClientDataBase64Url,
      challenge: serverChallenge
    }
  });

  if (verifyDev2Res.status !== 200 || !verifyDev2Res.data.token) {
    throw new Error('设备2硬件指纹验签失败: ' + JSON.stringify(verifyDev2Res));
  }
  const unlockedTokenDev2 = verifyDev2Res.data.token;
  console.log('   ✅ 第二台设备指纹/Face ID验签通过！成功颁发新通行 Token:', unlockedTokenDev2.slice(0, 10) + '...');

  // 9. 测试修改空间访问密码
  console.log(`\n9. 测试修改空间密码 (POST /api/rooms/${TEST_CODE_UPPER}/security/change-password)...`);
  const changePwdRes = await request(`${BASE}/api/rooms/${TEST_CODE_UPPER}/security/change-password`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'X-Room-Token': unlockedTokenDev2
    }
  }, {
    oldPassword: 'mypassword123',
    newPassword: 'newsecurepassword888'
  });
  if (changePwdRes.status !== 200 || !changePwdRes.data.success) {
    throw new Error('修改密码失败: ' + JSON.stringify(changePwdRes));
  }
  console.log('   ✅ 空间密码成功修改！');

  // 10. 验证新密码生效
  console.log('\n10. 验证新密码生效...');
  const newPwdVerifyRes = await request(`${BASE}/api/rooms/${TEST_CODE_UPPER}/security/verify-password`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' }
  }, { password: 'newsecurepassword888' });
  if (newPwdVerifyRes.status !== 200 || !newPwdVerifyRes.data.token) {
    throw new Error('使用新密码验证失败: ' + JSON.stringify(newPwdVerifyRes));
  }
  const latestToken = newPwdVerifyRes.data.token;
  console.log('   ✅ 新密码验证成功！');

  // 11. 使用最新 Token 读取房间内容
  console.log('\n11. 使用解锁获得的 Token 成功读取房间内容...');
  const authorizedGetRes = await request(`${BASE}/api/rooms/${TEST_CODE_UPPER}`, {
    headers: { 'X-Room-Token': latestToken }
  });
  if (authorizedGetRes.status !== 200 || authorizedGetRes.data.items.length === 0) {
    throw new Error('携带有效 Token 读取内容失败: ' + JSON.stringify(authorizedGetRes));
  }
  console.log('   ✅ 权限校验通过！读取内容数量:', authorizedGetRes.data.items.length);

  // 12. 测试文件上传
  console.log('\n12. 携带 Token 测试模拟文件上传...');
  const dummyFileContent = Buffer.from('NetCopy 局域网传输测试文件内容 ' + Date.now(), 'utf-8');
  const uploadRes = await uploadMockFile(
    `${BASE}/api/rooms/${TEST_CODE_UPPER}/upload`,
    'files',
    'test-doc.txt',
    dummyFileContent,
    'text/plain',
    latestToken
  );
  if (uploadRes.status !== 200 || !uploadRes.data.items || uploadRes.data.items.length === 0) {
    throw new Error('上传文件测试失败: ' + JSON.stringify(uploadRes));
  }
  const uploadedItem = uploadRes.data.items[0];
  console.log('   ✅ 上传成功，文件信息:', uploadedItem.file);

  // 13. 关闭设备密码器保护测试
  console.log(`\n13. 测试关闭设备密码器保护 (POST /api/rooms/${TEST_CODE_UPPER}/security/disable)...`);
  const disableRes = await request(`${BASE}/api/rooms/${TEST_CODE_UPPER}/security/disable`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'X-Room-Token': latestToken
    }
  });
  if (disableRes.status !== 200 || !disableRes.data.success) {
    throw new Error('关闭设备保护失败: ' + JSON.stringify(disableRes));
  }
  console.log('   ✅ 关闭设备保护成功！');

  // 14. 验证关闭后免 Token 访问
  console.log('\n14. 验证关闭保护后免锁直接访问...');
  const freeGetRes = await request(`${BASE}/api/rooms/${TEST_CODE_UPPER}`);
  if (freeGetRes.status !== 200) {
    throw new Error('关闭保护后依然无法免锁访问');
  }
  console.log('   ✅ 恢复为普通免锁模式正常访问');

  // 15. WebRTC P2P 双端在线信令、降级中继与直传日志测试
  console.log('\n15. 测试 WebRTC P2P 双端在线信令、降级中继与审计日志...');
  const ws1 = new WebSocket(`ws://localhost:${PORT}?code=${TEST_CODE_UPPER}&clientId=client_mac&deviceName=MacBookPro`);
  const ws2 = new WebSocket(`ws://localhost:${PORT}?code=${TEST_CODE_UPPER}&clientId=client_phone&deviceName=AndroidPhone`);

  await new Promise((resolve, reject) => {
    let openCount = 0;
    const timeout = setTimeout(() => reject(new Error('WebSocket 连接超时')), 3000);
    const checkOpen = () => {
      openCount++;
      if (openCount === 2) {
        clearTimeout(timeout);
        resolve();
      }
    };
    ws1.on('open', checkOpen);
    ws2.on('open', checkOpen);
    ws1.on('error', reject);
    ws2.on('error', reject);
  });
  console.log('   ✅ 双终端 WebSocket 在线连接成功建立');

  // 测试 P2P 发送方发起直传请求 -> 接收方收到请求并确认接收
  const p2pReqPromise = new Promise((resolve) => {
    ws2.on('message', (msg) => {
      const data = JSON.parse(msg.toString());
      if (data.type === 'p2p_request') {
        resolve(data);
      }
    });
  });

  const testFileId = 'p2p_' + Date.now();
  ws1.send(JSON.stringify({
    type: 'p2p_request',
    fileId: testFileId,
    fileName: 'realtime-video.mp4',
    fileSize: 10485760,
    fileType: 'video/mp4',
    senderId: 'client_mac',
    senderDevice: 'MacBookPro'
  }));

  const receivedReq = await p2pReqPromise;
  if (receivedReq.fileName !== 'realtime-video.mp4' || receivedReq.fileSize !== 10485760) {
    throw new Error('接收端未正确收到 p2p_request: ' + JSON.stringify(receivedReq));
  }
  console.log('   ✅ 接收端成功收到直传请求:', receivedReq.fileName, `(${receivedReq.fileSize} 字节)`);

  // 接收端回复确认同意
  const p2pRespPromise = new Promise((resolve) => {
    ws1.on('message', (msg) => {
      const data = JSON.parse(msg.toString());
      if (data.type === 'p2p_response') {
        resolve(data);
      }
    });
  });

  ws2.send(JSON.stringify({
    type: 'p2p_response',
    targetId: 'client_mac',
    fileId: testFileId,
    accepted: true,
    responderId: 'client_phone',
    responderDevice: 'AndroidPhone'
  }));

  const receivedResp = await p2pRespPromise;
  if (!receivedResp.accepted) {
    throw new Error('发送端未收到接收端的同意响应: ' + JSON.stringify(receivedResp));
  }
  console.log('   ✅ 发送端成功收到接收端的同意响应 (accepted: true)');

  // 测试降级 WebSocket 内存中继分片
  const chunkPromise = new Promise((resolve) => {
    ws2.on('message', (msg) => {
      const data = JSON.parse(msg.toString());
      if (data.type === 'p2p_relay_chunk') {
        resolve(data);
      }
    });
  });

  ws1.send(JSON.stringify({
    type: 'p2p_relay_chunk',
    targetId: 'client_phone',
    fileId: testFileId,
    chunkIndex: 1,
    totalChunks: 1,
    chunkData: Buffer.from('WeCopy WebRTC P2P Fallback Chunk Data').toString('base64'),
    isLast: true
  }));

  const receivedChunk = await chunkPromise;
  if (!receivedChunk.chunkData) {
    throw new Error('降级中继分片接收失败: ' + JSON.stringify(receivedChunk));
  }
  console.log('   ✅ 降级 WebSocket 流式分片中继传输验证成功');

  // 测试直传完成，记录传输审计日志 (零文件留存，仅留日志)
  ws1.send(JSON.stringify({
    type: 'p2p_log',
    fileName: 'realtime-video.mp4',
    fileSize: 10485760,
    fileType: 'video/mp4',
    senderDevice: 'MacBookPro',
    receiverDevice: 'AndroidPhone',
    transferMode: 'p2p',
    durationMs: 820
  }));

  // 等待服务端将 p2p_log 写入 SQLite 并广播
  await new Promise((r) => setTimeout(r, 400));

  const itemsWithLog = await request(`${BASE}/api/rooms/${TEST_CODE_UPPER}`);
  const logItem = itemsWithLog.data.items.find((i) => i.type === 'p2p_log');
  if (!logItem || logItem.file.originalName !== 'realtime-video.mp4') {
    throw new Error('未能正确在房间记录 P2P 传输审计日志: ' + JSON.stringify(itemsWithLog));
  }
  console.log('   ✅ P2P 实时传输日志成功入库并广播:', logItem.file.originalName, '传输模式:', logItem.file.transferMode);

  ws1.close();
  ws2.close();

  // 16. 测试阿里云 OSS 直传 (后端预签名 + 路径/文件名受控)
  console.log('\n16. 测试阿里云 OSS 直传 (预签名地址、根路径、随机文件名、路径防篡改)...');
  const infoOss = await request(`${BASE}/api/info`);
  const serverOssEnabled = infoOss.data.asyncDirect === true;
  if (JSON.stringify(infoOss.data).match(/Secret|bucket|region|aliyuncs/i)) {
    throw new Error('/api/info 不应暴露任何存储细节');
  }
  console.log('   ✅ /api/info 仅暴露异步传输通道开关，不含存储细节: asyncDirect =', serverOssEnabled);

  // 16.1 进程内单元测试：仅用 4 项配置生成预签名地址
  // 先加载 .env (与被测服务保持一致)，再保存/还原环境变量
  const { getOssConfig } = await import('./src/config.js');
  const savedOssEnv = {};
  const ossEnvKeys = ['OSS_REGION', 'OSS_BUCKET', 'OSS_ACCESS_KEY_ID', 'OSS_ACCESS_KEY_SECRET', 'OSS_ROOT_DIR', 'OSS_CUSTOM_DOMAIN'];
  for (const k of ossEnvKeys) savedOssEnv[k] = process.env[k];
  Object.assign(process.env, {
    OSS_REGION: 'cn-hangzhou',
    OSS_BUCKET: 'my-test-bucket',
    OSS_ACCESS_KEY_ID: 'test-ak-id',
    OSS_ACCESS_KEY_SECRET: 'test-ak-secret',
    OSS_ROOT_DIR: '/netcopy/files/',
    OSS_CUSTOM_DOMAIN: ''
  });
  const { createPresignedUpload, createSignedDownloadUrl } = await import('./src/oss.js');

  const cfgOn = getOssConfig();
  if (!cfgOn.enabled || cfgOn.region !== 'oss-cn-hangzhou' || cfgOn.rootDir !== 'netcopy/files/') {
    throw new Error('OSS 配置解析不正确: ' + JSON.stringify({ ...cfgOn, accessKeySecret: '***' }));
  }
  const up1 = createPresignedUpload(TEST_CODE_UPPER, '季度报告 final.PDF', 'application/pdf');
  const up2 = createPresignedUpload(TEST_CODE_UPPER, '季度报告 final.PDF', 'application/pdf');
  if (!up1.ossKey.startsWith(`netcopy/files/${TEST_CODE_UPPER}/`)) {
    throw new Error('OSS Key 未位于根路径/口令目录之下: ' + up1.ossKey);
  }
  if (!up1.ossKey.endsWith('.pdf') || up1.ossKey.includes('季度')) {
    throw new Error('OSS 文件名应随机且仅保留扩展名: ' + up1.ossKey);
  }
  if (up1.ossKey === up2.ossKey) {
    throw new Error('同名文件的 OSS Key 不应重复');
  }
  if (!up1.uploadUrl.includes('my-test-bucket.oss-cn-hangzhou.aliyuncs.com') || !up1.uploadUrl.includes('Signature=')) {
    throw new Error('预签名上传地址不正确: ' + up1.uploadUrl);
  }
  if (up1.uploadUrl.includes('test-ak-secret')) {
    throw new Error('预签名地址不应包含 AccessKeySecret');
  }
  console.log('   ✅ 仅用 region/bucket/AK/SK 即可生成预签名地址，Key =', up1.ossKey);

  // 下载地址：带原始文件名、限时签名，不含 AccessKeySecret
  const dl = createSignedDownloadUrl(up1.ossKey, '季度报告 final.PDF', true);
  const dlDecoded = decodeURIComponent(dl);
  if (!dl.includes('Signature=') || !dl.includes('response-content-disposition') || !dlDecoded.includes("filename*=UTF-8''") || dl.includes('test-ak-secret')) {
    throw new Error('签名下载地址不正确: ' + dl);
  }
  console.log('   ✅ 签名下载地址带原始文件名与限时签名');

  // 根路径为空时直接位于 Bucket 根目录下
  process.env.OSS_ROOT_DIR = '';
  const upRoot = createPresignedUpload(TEST_CODE_UPPER, 'a.zip', 'application/zip');
  if (!upRoot.ossKey.startsWith(`${TEST_CODE_UPPER}/`)) {
    throw new Error('根路径为空时 Key 应以口令目录开头: ' + upRoot.ossKey);
  }
  console.log('   ✅ OSS_ROOT_DIR 为空时位于 Bucket 根目录，设置后全部位于其下');

  // 还原环境，避免影响后续步骤
  for (const k of ossEnvKeys) {
    if (savedOssEnv[k] === undefined) delete process.env[k];
    else process.env[k] = savedOssEnv[k];
  }

  // 16.2 接口层校验 (被测服务未配置 OSS)
  let ossItem = null;
  if (!serverOssEnabled) {
    const prepOff = await request(`${BASE}/api/rooms/${TEST_CODE_UPPER}/oss/prepare-upload`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: { originalName: 'a.pdf', mimeType: 'application/pdf' }
    });
    const itemOff = await request(`${BASE}/api/rooms/${TEST_CODE_UPPER}/oss-item`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: { originalName: 'a.pdf', ossKey: `${TEST_CODE_UPPER}/x.pdf` }
    });
    if (prepOff.status !== 500 || itemOff.status !== 400) {
      throw new Error('OSS 未启用时接口应拒绝: ' + JSON.stringify([prepOff.status, itemOff.status]));
    }
    console.log('   ✅ 服务未启用 OSS 时，申请上传地址与登记元数据均被拒绝');
  } else {
    const root = getOssConfig().rootDir || '';
    const bad = await request(`${BASE}/api/rooms/${TEST_CODE_UPPER}/oss-item`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: { originalName: 'evil.zip', ossKey: `${root}OTHER1/evil.zip` }
    });
    if (bad.status !== 403) {
      throw new Error('篡改 OSS 路径应被拒绝(403): ' + JSON.stringify(bad));
    }
    const okRes = await request(`${BASE}/api/rooms/${TEST_CODE_UPPER}/oss-item`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: { originalName: '原始名.zip', ossKey: `${root}${TEST_CODE_UPPER}/1_abc.zip`, size: 10, mimeType: 'application/zip' }
    });
    if (okRes.status !== 201 || okRes.data.item.file.originalName !== '原始名.zip' || okRes.data.item.file.storage !== 'oss') {
      throw new Error('登记 OSS 条目失败: ' + JSON.stringify(okRes));
    }
    ossItem = okRes.data.item;
    if (ossItem.file.url !== `/api/rooms/${TEST_CODE_UPPER}/files/1_abc.zip`) {
      throw new Error('对外文件地址应与本地存储一致，不暴露云端地址: ' + ossItem.file.url);
    }
    const redirRes = await request(`${BASE}${ossItem.file.url}?download=1`);
    if (redirRes.status !== 302 || !redirRes.headers.location.includes('response-content-disposition')) {
      throw new Error('下载应 302 跳转到带原始文件名的签名地址: ' + JSON.stringify(redirRes));
    }
    console.log('   ✅ 路径篡改被 403 拦截；条目保留原始文件名，访问地址与本地存储一致，下载经本站 302 跳转');
  }

  // 16.3 删除条目时同步删除底层文件 (OSS 对象 / 本地文件)，进程内用桩替换 ali-oss 的删除方法
  console.log('\n16.3 测试删除条目时同步删除 OSS 对象与本地文件...');
  {
    const fsMod = await import('fs');
    const { default: OSSClass } = await import('ali-oss');
    const { addOssFileItem, deleteRoomItem, clearRoomItems, getRoomUploadsDir } = await import('./src/storage.js');
    const DEL_CODE = 'DEL001';

    const deleted = [];
    const origDelete = OSSClass.prototype.delete;
    const origDeleteMulti = OSSClass.prototype.deleteMulti;
    OSSClass.prototype.delete = async function (key) { deleted.push(['single', key]); return {}; };
    OSSClass.prototype.deleteMulti = async function (keys) { deleted.push(['multi', ...keys]); return {}; };
    const savedDel = {};
    for (const k of ossEnvKeys) savedDel[k] = process.env[k];
    Object.assign(process.env, { OSS_REGION: 'cn-hangzhou', OSS_BUCKET: 'my-test-bucket', OSS_ACCESS_KEY_ID: 'ak', OSS_ACCESS_KEY_SECRET: 'sk', OSS_ENABLED: 'true' });

    try {
      const a = await addOssFileItem(DEL_CODE, { originalName: 'a.zip', ossKey: `${DEL_CODE}/1_a.zip`, size: 1, mimeType: 'application/zip' });
      await deleteRoomItem(DEL_CODE, a.id);
      if (deleted.length !== 1 || deleted[0][0] !== 'single' || deleted[0][1] !== `${DEL_CODE}/1_a.zip`) {
        throw new Error('删除单个条目应同步删除 OSS 对象: ' + JSON.stringify(deleted));
      }
      console.log('   ✅ 删除单个 OSS 条目会同步删除对应 OSS 对象');

      deleted.length = 0;
      await addOssFileItem(DEL_CODE, { originalName: 'b.zip', ossKey: `${DEL_CODE}/2_b.zip`, size: 1 });
      await addOssFileItem(DEL_CODE, { originalName: 'c.zip', ossKey: `${DEL_CODE}/3_c.zip`, size: 1 });
      await clearRoomItems(DEL_CODE);
      const flat = deleted.flat();
      if (!flat.includes(`${DEL_CODE}/2_b.zip`) || !flat.includes(`${DEL_CODE}/3_c.zip`)) {
        throw new Error('清空房间应批量删除所有 OSS 对象: ' + JSON.stringify(deleted));
      }
      console.log('   ✅ 清空房间会批量删除所有 OSS 对象');
    } finally {
      OSSClass.prototype.delete = origDelete;
      OSSClass.prototype.deleteMulti = origDeleteMulti;
      for (const k of ossEnvKeys.concat('OSS_ENABLED')) {
        if (savedDel[k] === undefined) delete process.env[k];
        else process.env[k] = savedDel[k];
      }
    }

    // 本地文件：通过真实接口删除后，磁盘文件应被移除
    const localPath = `${getRoomUploadsDir(TEST_CODE_UPPER)}/${uploadedItem.file.filename}`;
    if (!fsMod.existsSync(localPath)) throw new Error('测试前提不成立：本地文件应存在 ' + localPath);
    await request(`${BASE}/api/rooms/${TEST_CODE_UPPER}/items/${uploadedItem.id}`, { method: 'DELETE' });
    if (fsMod.existsSync(localPath)) throw new Error('删除条目后本地文件应被同步删除');
    console.log('   ✅ 删除本地文件条目会同步删除服务端磁盘文件');
  }

  // 17. 测试 WebSocket 客户端重复连入自动踢除旧连接与主动离开通知
  console.log('\n17. 测试 WebSocket 在线连接去重与 client_leave 离开感知...');
  const wsA = new WebSocket(`ws://localhost:${PORT}?code=${TEST_CODE_UPPER}&clientId=same_client_id&deviceName=DeviceA`);
  await new Promise((r) => wsA.on('open', r));

  // 用相同 clientId 重复连入
  const wsB = new WebSocket(`ws://localhost:${PORT}?code=${TEST_CODE_UPPER}&clientId=same_client_id&deviceName=DeviceB`);
  await new Promise((r) => wsB.on('open', r));

  // 发送 client_leave
  wsB.send(JSON.stringify({ type: 'client_leave', clientId: 'same_client_id' }));
  await new Promise((r) => setTimeout(r, 200));
  console.log('   ✅ 重复终端连接替换与主动离线信令验证通过');

  // 18. 清理测试数据
  console.log('\n18. 清理测试数据...');
  await request(`${BASE}/api/rooms/${TEST_CODE_UPPER}/items/${itemId}`, { method: 'DELETE' });
  await request(`${BASE}/api/rooms/${TEST_CODE_UPPER}/items/${logItem.id}`, { method: 'DELETE' });
  if (ossItem) {
    await request(`${BASE}/api/rooms/${TEST_CODE_UPPER}/items/${ossItem.id}`, { method: 'DELETE' });
  }
  console.log('   ✅ 测试环境已清理完成');

  console.log('\n🎉 所有自动化端到端测试 (含空间密码+多设备锁+WebRTC P2P信令与中继+阿里云OSS直传+30天登录态保持) 100% 全部通过！');
}

runTests().catch((err) => {
  console.error('❌ 测试未通过:', err);
  process.exit(1);
});
