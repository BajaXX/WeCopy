import os from 'os';
import net from 'net';
import qrcodeTerminal from 'qrcode-terminal';

/**
 * 探测并获取可用端口
 */
export async function findAvailablePort(startPort = 3000) {
  function checkPort(port) {
    return new Promise((resolve) => {
      const tester = net.createServer()
        .once('error', (err) => {
          if (err.code === 'EADDRINUSE') {
            resolve(false);
          } else {
            resolve(false);
          }
        })
        .once('listening', () => {
          tester.once('close', () => resolve(true)).close();
        })
        .listen(port, '0.0.0.0');
    });
  }

  let port = startPort;
  while (!(await checkPort(port))) {
    console.warn(`\x1b[33m⚠️  端口 ${port} 已被占用，正在尝试端口 ${port + 1}...\x1b[0m`);
    port++;
  }
  return port;
}

/**
 * 获取本机所有局域网 IPv4 地址
 */
export function getLocalIpAddresses() {
  const interfaces = os.networkInterfaces();
  const addresses = [];

  for (const interfaceName of Object.keys(interfaces)) {
    for (const iface of interfaces[interfaceName] || []) {
      // 仅保留 IPv4 且非内部回路地址
      if (iface.family === 'IPv4' && !iface.internal) {
        addresses.push({
          interface: interfaceName,
          address: iface.address
        });
      }
    }
  }

  // 优先排序：192.168.x.x, 10.x.x.x, 172.x.x.x
  addresses.sort((a, b) => {
    const isPreferred = (ip) => ip.startsWith('192.168.') || ip.startsWith('10.') || ip.startsWith('172.');
    return isPreferred(b.address) - isPreferred(a.address);
  });

  return addresses;
}

/**
 * 打印服务启动横幅与访问指引（包含终端二维码）
 */
export function printServerBanner(httpPort, httpsPort = null) {
  const ipList = getLocalIpAddresses();
  const localHttpUrl = `http://localhost:${httpPort}`;
  const lanHttpUrl = ipList.length > 0 ? `http://${ipList[0].address}:${httpPort}` : localHttpUrl;
  const localHttpsUrl = httpsPort ? `https://localhost:${httpsPort}` : null;
  const lanHttpsUrl = (httpsPort && ipList.length > 0) ? `https://${ipList[0].address}:${httpsPort}` : localHttpsUrl;

  console.log('\n============================================================');
  console.log('         🚀 微传 (WeCopy) 服务已成功启动！');
  console.log('============================================================');
  console.log(`  🖥️  本机电脑访问 (HTTP):      \x1b[36m${localHttpUrl}\x1b[0m`);
  console.log(`  📱 手机/局域网访问 (HTTP):    \x1b[32m\x1b[1m${lanHttpUrl}\x1b[0m`);
  
  if (httpsPort) {
    console.log('------------------------------------------------------------');
    console.log(`  🔐 移动端设备指纹锁 (HTTPS):  \x1b[35m\x1b[1m${lanHttpsUrl}\x1b[0m`);
    console.log('     (说明：手机端如需使用 Face ID/指纹密码器，请访问 HTTPS 链接)');
  }

  if (ipList.length > 1) {
    console.log('------------------------------------------------------------');
    console.log('  🌐 局域网其他可用 IP:');
    ipList.slice(1).forEach((item) => {
      console.log(`      - [${item.interface}]: http://${item.address}:${httpPort}`);
    });
  }

  console.log('------------------------------------------------------------');
  console.log('  📱 手机扫码直达空间（打开手机相机/微信扫一扫）：');
  qrcodeTerminal.generate(lanHttpUrl, { small: true }, (qrcode) => {
    console.log(qrcode);
  });
  console.log('============================================================\n');

  return { localHttpUrl, lanHttpUrl, localHttpsUrl, lanHttpsUrl, ipList };
}
