/**
 * 微传 (WeCopy) 客户端核心交互脚本
 * 包含 WebAuthn 设备密码器 (Mac Touch ID / Windows Hello / 手机指纹人脸) 支持
 */

(function () {
  'use strict';

  // 全局状态
  const state = {
    roomCode: null,
    items: [],
    filter: 'all',
    searchQuery: '',
    ws: null,
    wsReconnectTimer: null,
    serverInfo: null,
    editingItemId: null,
    security: {
      enabled: false,
      credentials: []
    },
    pendingCodeForAuth: null
  };

  // DOM 元素缓存
  const dom = {
    // 视图
    passcodeView: document.getElementById('landing-view') || document.getElementById('passcode-view'),
    workspaceView: document.getElementById('workspace-view'),
    btnBackHome: document.getElementById('btn-back-home'),
    btnBackHomeTitle: document.getElementById('btn-back-home-title'),
    
    // 口令卡片
    passcodeForm: document.getElementById('passcode-form'),
    passcodeInput: document.getElementById('passcode-input'),
    btnEnterRoom: document.getElementById('btn-enter-room'),
    btnRandomCode: document.getElementById('btn-random-code'),
    recentCodesBox: document.getElementById('recent-codes-box'),
    recentCodesList: document.getElementById('recent-codes-list'),
    serverLanHint: document.getElementById('server-lan-hint'),

    // 生物识别解锁卡片
    biometricAuthCard: document.getElementById('biometric-auth-card'),
    bioTipText: document.getElementById('bio-tip-text'),
    btnTriggerBio: document.getElementById('btn-trigger-bio'),
    btnCancelBio: document.getElementById('btn-cancel-bio'),

    // 顶部导航
    currentRoomCode: document.getElementById('current-room-code'),
    btnCopyCode: document.getElementById('btn-copy-code'),
    btnSecurityToggle: document.getElementById('btn-security-toggle'),
    securityIcon: document.getElementById('security-icon'),
    securityStatusText: document.getElementById('security-status-text'),
    statusIndicator: document.getElementById('status-indicator'),
    statusText: document.getElementById('status-text'),
    btnShowQr: document.getElementById('btn-show-qr'),
    btnSwitchRoom: document.getElementById('btn-switch-room'),

    // 发送区
    tabBtnText: document.getElementById('tab-btn-text'),
    tabBtnUpload: document.getElementById('tab-btn-upload'),
    paneText: document.getElementById('pane-text'),
    paneUpload: document.getElementById('pane-upload'),
    textInput: document.getElementById('text-input'),
    charCount: document.getElementById('char-count'),
    btnClearText: document.getElementById('btn-clear-text'),
    btnSendText: document.getElementById('btn-send-text'),

    // 上传与拖拽
    dropzone: document.getElementById('dropzone'),
    fileInput: document.getElementById('file-input'),
    btnSelectImages: document.getElementById('btn-select-images'),
    btnSelectFiles: document.getElementById('btn-select-files'),
    uploadProgressBox: document.getElementById('upload-progress-box'),
    uploadFilename: document.getElementById('upload-filename'),
    uploadPercent: document.getElementById('upload-percent'),
    progressBarFill: document.getElementById('progress-bar-fill'),

    // 工具栏
    filterTabs: document.getElementById('filter-tabs'),
    searchInput: document.getElementById('search-input'),
    btnClearRoom: document.getElementById('btn-clear-room'),
    countAll: document.getElementById('count-all'),
    countText: document.getElementById('count-text'),
    countImage: document.getElementById('count-image'),
    countFile: document.getElementById('count-file'),

    // 列表与空状态
    itemsContainer: document.getElementById('items-container'),
    emptyState: document.getElementById('empty-state'),
    emptyHintCode: document.getElementById('empty-hint-code'),

    // 弹窗
    modalQr: document.getElementById('modal-qr'),
    btnCloseQr: document.getElementById('btn-close-qr'),
    qrImage: document.getElementById('qr-image'),
    qrUrlText: document.getElementById('qr-url-text'),
    btnCopyUrl: document.getElementById('btn-copy-url'),

    modalEdit: document.getElementById('modal-edit'),
    btnCloseEdit: document.getElementById('btn-close-edit'),
    editTextarea: document.getElementById('edit-textarea'),
    btnCancelEdit: document.getElementById('btn-cancel-edit'),
    btnSaveEdit: document.getElementById('btn-save-edit'),

    modalLightbox: document.getElementById('modal-lightbox'),
    btnCloseLightbox: document.getElementById('btn-close-lightbox'),
    lightboxImg: document.getElementById('lightbox-img'),
    lightboxFilename: document.getElementById('lightbox-filename'),
    lightboxDownload: document.getElementById('lightbox-download'),

    // 设备密码器安全弹窗
    modalSecurity: document.getElementById('modal-security'),
    btnCloseSecurity: document.getElementById('btn-close-security'),
    secViewDisabled: document.getElementById('sec-view-disabled'),
    secViewEnabled: document.getElementById('sec-view-enabled'),
    btnEnableSecurity: document.getElementById('btn-enable-security'),
    btnDisableSecurity: document.getElementById('btn-disable-security'),
    btnAddDevice: document.getElementById('btn-add-device'),
    secDeviceItems: document.getElementById('sec-device-items'),
    secHttpsWarning: document.getElementById('sec-https-warning'),
    linkSwitchHttps: document.getElementById('link-switch-https'),

    toast: document.getElementById('toast')
  };

  /* ==================== 辅助方法 ==================== */

  function showToast(msg, duration = 2500) {
    dom.toast.textContent = msg;
    dom.toast.classList.add('show');
    clearTimeout(dom.toast._timer);
    dom.toast._timer = setTimeout(() => {
      dom.toast.classList.remove('show');
    }, duration);
  }

  function copyToClipboard(text, successMsg = '已复制到剪贴板') {
    if (navigator.clipboard && window.isSecureContext) {
      navigator.clipboard.writeText(text).then(() => {
        showToast(successMsg);
      }).catch(() => fallbackCopy(text, successMsg));
    } else {
      fallbackCopy(text, successMsg);
    }
  }

  function fallbackCopy(text, successMsg) {
    const input = document.createElement('textarea');
    input.value = text;
    input.style.position = 'fixed';
    input.style.opacity = '0';
    document.body.appendChild(input);
    input.focus();
    input.select();
    try {
      const ok = document.execCommand('copy');
      if (ok) showToast(successMsg);
      else showToast('复制失败，请手动长按复制');
    } catch (e) {
      showToast('复制失败，请手动长按复制');
    }
    document.body.removeChild(input);
  }

  function formatFileSize(bytes) {
    if (bytes === 0) return '0 B';
    const k = 1024;
    const sizes = ['B', 'KB', 'MB', 'GB', 'TB'];
    const i = Math.floor(Math.log(bytes) / Math.log(k));
    return parseFloat((bytes / Math.pow(k, i)).toFixed(2)) + ' ' + sizes[i];
  }

  function formatTime(isoString) {
    if (!isoString) return '';
    const date = new Date(isoString);
    const now = new Date();
    const isToday = date.toDateString() === now.toDateString();
    
    const pad = (n) => String(n).padStart(2, '0');
    const timeStr = `${pad(date.getHours())}:${pad(date.getMinutes())}:${pad(date.getSeconds())}`;
    
    if (isToday) {
      return `今天 ${timeStr}`;
    }
    return `${date.getMonth() + 1}/${date.getDate()} ${timeStr}`;
  }

  function getFileIcon(filename) {
    const ext = filename.split('.').pop().toLowerCase();
    if (['jpg', 'jpeg', 'png', 'gif', 'webp', 'svg', 'bmp'].includes(ext)) return '🖼️';
    if (['mp4', 'mov', 'avi', 'mkv', 'webm'].includes(ext)) return '🎬';
    if (['mp3', 'wav', 'flac', 'aac', 'm4a'].includes(ext)) return '🎵';
    if (['pdf'].includes(ext)) return '📕';
    if (['doc', 'docx'].includes(ext)) return '📘';
    if (['xls', 'xlsx', 'csv'].includes(ext)) return '📗';
    if (['ppt', 'pptx'].includes(ext)) return '📙';
    if (['zip', 'rar', '7z', 'tar', 'gz'].includes(ext)) return '📦';
    if (['js', 'ts', 'html', 'css', 'json', 'py', 'java', 'c', 'cpp', 'go', 'rs', 'sh'].includes(ext)) return '💻';
    if (['txt', 'md', 'log'].includes(ext)) return '📝';
    return '📁';
  }

  function generateRandomCode() {
    const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'; // 剔除容易混淆的 0, O, 1, I
    let code = '';
    for (let i = 0; i < 6; i++) {
      code += chars.charAt(Math.floor(Math.random() * chars.length));
    }
    return code;
  }

  function detectDeviceName() {
    const ua = navigator.userAgent;
    if (/iPhone/i.test(ua)) return 'iPhone (Face ID / 密码器)';
    if (/iPad/i.test(ua)) return 'iPad (Touch ID / Face ID)';
    if (/Android/i.test(ua)) return 'Android 手机 (系统生物密码器)';
    if (/Macintosh/i.test(ua)) return 'Mac (Touch ID 密码器)';
    if (/Windows/i.test(ua)) return 'Windows PC (Windows Hello)';
    return '当前设备密码器';
  }

  /* ==================== WebAuthn 编码辅助转换 ==================== */

  function bufferToBase64Url(buffer) {
    const bytes = new Uint8Array(buffer);
    let binary = '';
    for (let i = 0; i < bytes.byteLength; i++) {
      binary += String.fromCharCode(bytes[i]);
    }
    return btoa(binary)
      .replace(/\+/g, '-')
      .replace(/\//g, '_')
      .replace(/=/g, '');
  }

  function base64UrlToBuffer(base64Url) {
    let base64 = base64Url.replace(/-/g, '+').replace(/_/g, '/');
    while (base64.length % 4) {
      base64 += '=';
    }
    const binary = atob(base64);
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i++) {
      bytes[i] = binary.charCodeAt(i);
    }
    return bytes.buffer;
  }

  /* ==================== 本地口令与 Token 缓存 ==================== */

  function getRoomToken(code) {
    try {
      return sessionStorage.getItem(`netcopy_token_${code}`) || null;
    } catch {
      return null;
    }
  }

  function setRoomToken(code, token) {
    try {
      sessionStorage.setItem(`netcopy_token_${code}`, token);
    } catch (e) {}
  }

  function clearRoomToken(code) {
    try {
      sessionStorage.removeItem(`netcopy_token_${code}`);
      localStorage.removeItem(`netcopy_token_${code}`);
    } catch (e) {}
  }

  function getRecentCodes() {
    try {
      return JSON.parse(localStorage.getItem('netcopy_recent_codes') || '[]');
    } catch {
      return [];
    }
  }

  function saveRecentCode(code) {
    let list = getRecentCodes();
    list = list.filter((c) => c !== code);
    list.unshift(code);
    if (list.length > 6) list.pop();
    localStorage.setItem('netcopy_recent_codes', JSON.stringify(list));
    renderRecentCodes();
  }

  function renderRecentCodes() {
    const list = getRecentCodes();
    if (list.length === 0) {
      dom.recentCodesBox.style.display = 'none';
      return;
    }
    dom.recentCodesBox.style.display = 'block';
    dom.recentCodesList.innerHTML = list
      .map((c) => `<span class="recent-tag" data-code="${c}">${c}</span>`)
      .join('');

    dom.recentCodesList.querySelectorAll('.recent-tag').forEach((el) => {
      el.addEventListener('click', () => {
        handleEnterAttempt(el.getAttribute('data-code'));
      });
    });
  }

  /* ==================== 统一 API 请求包装 (自动附带 Token) ==================== */

  async function apiRequest(url, options = {}) {
    options.headers = options.headers || {};
    const code = state.roomCode || state.pendingCodeForAuth;
    if (code) {
      const token = getRoomToken(code);
      if (token) {
        options.headers['X-Room-Token'] = token;
      }
    }
    return fetch(url, options);
  }

  /* ==================== 口令门禁与设备密码器生物识别校验 ==================== */

  /**
   * 用户尝试进入房间的核心调度方法
   */
  async function handleEnterAttempt(code) {
    if (!code) return;
    const cleanCode = code.trim().toUpperCase();
    if (!/^[A-Z0-9]{6}$/.test(cleanCode)) {
      showToast('口令必须由 6 位字母或数字组成');
      return;
    }

    state.pendingCodeForAuth = cleanCode;

    // 1. 查询该口令是否开启了设备加密锁
    try {
      const secRes = await fetch(`/api/rooms/${cleanCode}/security`);
      const secJson = await secRes.json();

      if (secJson.success && secJson.enabled) {
        // 该口令开启了设备密码器保护
        state.security = {
          enabled: true,
          credentials: secJson.credentials || []
        };

        // 只要开启了密码器保护，重新进入时必须弹出设备密码器校验
        clearRoomToken(cleanCode);
        showBiometricUnlockCard(cleanCode);
        await triggerBiometricUnlock(cleanCode);
        return;
      }
    } catch (e) {
      console.warn('查询安全状态失败:', e);
    }

    // 未开启加密或免锁状态，直接进入
    enterRoom(cleanCode);
  }

  /**
   * 展示生物识别解锁卡片
   */
  function showBiometricUnlockCard(code) {
    dom.passcodeForm.style.display = 'none';
    dom.recentCodesBox.style.display = 'none';
    dom.biometricAuthCard.style.display = 'block';
    dom.bioTipText.textContent = `口令 [${code}] 已被保护，正在唤起系统的指纹 / 面容 / 锁屏密码器验证...`;
  }

  /**
   * 隐藏生物识别解锁卡片，返回口令输入
   */
  function hideBiometricUnlockCard() {
    dom.biometricAuthCard.style.display = 'none';
    dom.passcodeForm.style.display = 'block';
    dom.recentCodesBox.style.display = 'block';
    dom.passcodeInput.focus();
  }

  /**
   * 核心：唤起系统原生的设备密码器 (Mac Touch ID / Windows Hello / 手机指纹 Face ID)
   */
  async function triggerBiometricUnlock(code) {
    // 检查环境是否支持 WebAuthn
    if (!window.PublicKeyCredential || !navigator.credentials) {
      showToast('当前浏览器环境不支持设备密码器 (WebAuthn)');
      return;
    }

    dom.bioTipText.textContent = '👆 请轻触设备指纹器或面容解锁...';

    try {
      // 1. 从服务端获取防重放 Challenge
      const chalRes = await fetch(`/api/rooms/${code}/security/challenge`);
      const chalJson = await chalRes.json();
      if (!chalJson.success) {
        throw new Error('获取验证 Challenge 失败');
      }

      // 2. 构造 PublicKeyCredentialRequestOptions
      const allowCreds = state.security.credentials.map((c) => ({
        id: base64UrlToBuffer(c.id),
        type: 'public-key'
      }));

      const getOptions = {
        publicKey: {
          challenge: base64UrlToBuffer(chalJson.challenge),
          timeout: 60000,
          userVerification: 'required', // 强制调起设备本地生物/硬件锁
          rpId: window.location.hostname
        }
      };

      if (allowCreds.length > 0) {
        getOptions.publicKey.allowCredentials = allowCreds;
      }

      // 3. 唤起系统原生密码器
      const assertion = await navigator.credentials.get(getOptions);
      if (!assertion) {
        throw new Error('未获取到设备凭证签名');
      }

      // 4. 将验证数据回传服务端验签
      const authResult = {
        id: assertion.id,
        rawId: bufferToBase64Url(assertion.rawId),
        clientDataJSON: bufferToBase64Url(assertion.response.clientDataJSON),
        authenticatorData: bufferToBase64Url(assertion.response.authenticatorData),
        signature: bufferToBase64Url(assertion.response.signature),
        challenge: chalJson.challenge
      };

      const verifyRes = await fetch(`/api/rooms/${code}/security/verify`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ authResult })
      });

      const verifyJson = await verifyRes.json();
      if (verifyJson.success && verifyJson.token) {
        // 验证通过！保存 Token 并进入房间
        setRoomToken(code, verifyJson.token);
        showToast('🎉 设备指纹验证通过！');
        hideBiometricUnlockCard();
        enterRoom(code);
      } else {
        showToast(verifyJson.message || '设备密码器验证未通过');
        dom.bioTipText.textContent = verifyJson.message || '验证失败，请点击下方按钮重新尝试';
      }
    } catch (err) {
      console.warn('设备生物验证异常:', err);
      if (err.name === 'NotAllowedError') {
        showToast('已取消设备验证');
        dom.bioTipText.textContent = '您取消了设备验证，请点击下方按钮再次唤起解锁';
      } else {
        showToast(err.message || '设备密码器调起失败');
        dom.bioTipText.textContent = err.message || '调起失败，请重试';
      }
    }
  }

  /* ==================== 视图切换与房间逻辑 ==================== */

  async function enterRoom(code) {
    state.roomCode = code;
    state.pendingCodeForAuth = null;
    saveRecentCode(code);

    // 更新 URL 查询参数 (不刷新页面)
    const newUrl = `${window.location.pathname}?code=${code}`;
    window.history.replaceState({ code }, '', newUrl);

    // 切换界面
    dom.passcodeView.style.display = 'none';
    dom.workspaceView.style.display = 'flex';
    dom.currentRoomCode.textContent = code;
    dom.emptyHintCode.textContent = code;

    // 拉取房间数据与安全状态
    await Promise.all([
      fetchRoomItems(),
      refreshRoomSecurityStatus()
    ]);

    // 建立 WebSocket
    connectWebSocket();
  }

  function exitRoom() {
    if (state.ws) {
      state.ws.close();
      state.ws = null;
    }
    clearTimeout(state.wsReconnectTimer);

    if (state.roomCode) {
      clearRoomToken(state.roomCode);
    }

    state.roomCode = null;
    state.items = [];
    state.security = { enabled: false, credentials: [] };

    // 清理 URL
    window.history.replaceState({}, '', window.location.pathname);

    dom.workspaceView.style.display = 'none';
    dom.passcodeView.style.display = 'flex';
    dom.passcodeForm.style.display = 'block';
    dom.biometricAuthCard.style.display = 'none';
    dom.passcodeInput.value = '';
    dom.passcodeInput.focus();
    renderRecentCodes();
  }

  /* ==================== 房间安全状态与管理 ==================== */

  async function refreshRoomSecurityStatus() {
    if (!state.roomCode) return;
    try {
      const res = await apiRequest(`/api/rooms/${state.roomCode}/security`);
      const data = await res.json();
      if (data.success) {
        state.security = {
          enabled: !!data.enabled,
          credentials: data.credentials || []
        };
        updateSecurityBadgeUI();
      }
    } catch (e) {
      console.warn('刷新安全状态失败:', e);
    }
  }

  function updateSecurityBadgeUI() {
    if (state.security.enabled) {
      dom.btnSecurityToggle.classList.add('secured');
      dom.securityIcon.textContent = '🔒';
      dom.securityStatusText.textContent = '设备锁: 已保护';
    } else {
      dom.btnSecurityToggle.classList.remove('secured');
      dom.securityIcon.textContent = '🔓';
      dom.securityStatusText.textContent = '设备锁: 未开启';
    }
  }

  function openSecurityModal() {
    if (!state.roomCode) return;
    
    // 渲染模态框内容
    if (state.security.enabled) {
      dom.secViewDisabled.style.display = 'none';
      dom.secViewEnabled.style.display = 'flex';
      
      // 渲染设备列表
      if (state.security.credentials && state.security.credentials.length > 0) {
        dom.secDeviceItems.innerHTML = state.security.credentials.map((c) => `
          <div class="sec-device-item">
            <span class="dev-name">🔑 ${escapeHtml(c.deviceName || '已信任设备')}</span>
            <span class="dev-date">${formatTime(c.createdAt)}</span>
          </div>
        `).join('');
      } else {
        dom.secDeviceItems.innerHTML = '<div class="sec-device-item">当前已有设备密码器绑定</div>';
      }
    } else {
      dom.secViewDisabled.style.display = 'flex';
      dom.secViewEnabled.style.display = 'none';
    }

    // 检查是否非 HTTPS 且非 localhost (局域网移动端提示)
    if (!window.isSecureContext && state.serverInfo && state.serverInfo.primaryHttpsUrl) {
      dom.secHttpsWarning.style.display = 'flex';
      dom.linkSwitchHttps.href = `${state.serverInfo.primaryHttpsUrl}/?code=${state.roomCode}`;
    } else {
      dom.secHttpsWarning.style.display = 'none';
    }

    dom.modalSecurity.style.display = 'flex';
  }

  function closeSecurityModal() {
    dom.modalSecurity.style.display = 'none';
  }

  /**
   * 为当前口令开启设备密码器保护 / 添加当前设备信任
   */
  async function enableDeviceSecurity() {
    if (!state.roomCode) return;

    if (!window.PublicKeyCredential || !navigator.credentials) {
      showToast('当前环境不支持设备密码器 (需支持 WebAuthn)');
      return;
    }

    showToast('正在调起设备密码器，请轻按指纹...');

    try {
      // 1. 获取 Challenge
      const chalRes = await fetch(`/api/rooms/${state.roomCode}/security/challenge`);
      const chalJson = await chalRes.json();
      if (!chalJson.success) throw new Error('获取 Challenge 失败');

      // 2. 创建凭据选项
      const deviceName = detectDeviceName();
      const userId = new TextEncoder().encode(`wecopy-${state.roomCode}`);

      const createOptions = {
        publicKey: {
          challenge: base64UrlToBuffer(chalJson.challenge),
          rp: {
            name: '微传 (WeCopy)',
            id: window.location.hostname
          },
          user: {
            id: userId,
            name: `room-${state.roomCode.toLowerCase()}`,
            displayName: `WeCopy 空间 ${state.roomCode}`
          },
          pubKeyCredParams: [
            { alg: -7, type: 'public-key' },   // ES256
            { alg: -257, type: 'public-key' }  // RS256
          ],
          authenticatorSelection: {
            authenticatorAttachment: 'platform', // 关键：指定本机硬件密码器 (TouchID/FaceID/WindowsHello)
            userVerification: 'required'
          },
          timeout: 60000,
          attestation: 'none'
        }
      };

      // 3. 调起系统指纹/面容注册
      const credential = await navigator.credentials.create(createOptions);
      if (!credential) throw new Error('未创建有效凭证');

      // 4. 提交给服务端保存
      const payload = {
        credential: {
          id: credential.id,
          rawId: bufferToBase64Url(credential.rawId),
          type: credential.type,
          deviceName
        }
      };

      const enableRes = await fetch(`/api/rooms/${state.roomCode}/security/enable`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload)
      });

      const enableJson = await enableRes.json();
      if (enableJson.success) {
        setRoomToken(state.roomCode, enableJson.token);
        state.security.enabled = true;
        updateSecurityBadgeUI();
        closeSecurityModal();
        showToast('🔒 已成功开启设备密码器保护！');
      } else {
        showToast(enableJson.message || '开启保护失败');
      }
    } catch (err) {
      console.warn('开启设备保护异常:', err);
      if (err.name === 'NotAllowedError') {
        showToast('已取消开启设备保护');
      } else {
        showToast(err.message || '开启设备保护失败');
      }
    }
  }

  /**
   * 关闭设备密码器保护
   */
  async function disableDeviceSecurity() {
    if (!state.roomCode) return;
    if (!confirm('确定要关闭该口令的设备密码器保护吗？关闭后任何知道口令的人都可直接进入。')) {
      return;
    }

    try {
      const res = await apiRequest(`/api/rooms/${state.roomCode}/security/disable`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' }
      });
      const json = await res.json();
      if (json.success) {
        state.security.enabled = false;
        clearRoomToken(state.roomCode);
        updateSecurityBadgeUI();
        closeSecurityModal();
        showToast('已关闭设备密码器保护');
      } else {
        showToast(json.message || '关闭失败');
      }
    } catch (e) {
      showToast('网络请求错误，关闭失败');
    }
  }

  /* ==================== 数据请求 (REST API) ==================== */

  async function fetchRoomItems() {
    if (!state.roomCode) return;
    try {
      const res = await apiRequest(`/api/rooms/${state.roomCode}`);
      
      if (res.status === 403) {
        // 需要生物认证
        exitRoom();
        handleEnterAttempt(state.roomCode);
        return;
      }

      const json = await res.json();
      if (json.success) {
        state.items = json.items || [];
        renderItems();
      } else {
        showToast(json.message || '加载房间内容失败');
      }
    } catch (err) {
      showToast('网络请求错误，请检查网络连接');
    }
  }

  async function sendText() {
    const text = dom.textInput.value.trim();
    if (!text) {
      showToast('请输入要发送的文字');
      return;
    }

    dom.btnSendText.disabled = true;
    try {
      const res = await apiRequest(`/api/rooms/${state.roomCode}/text`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ content: text })
      });
      const json = await res.json();
      if (json.success) {
        dom.textInput.value = '';
        dom.charCount.textContent = '0 字';
        showToast('文字已发送并同步');
      } else {
        showToast(json.message || '发送失败');
      }
    } catch (err) {
      showToast('网络发送失败');
    } finally {
      dom.btnSendText.disabled = false;
    }
  }

  async function saveEditedText() {
    if (!state.editingItemId) return;
    const content = dom.editTextarea.value.trim();
    if (!content) {
      showToast('文字内容不能为空');
      return;
    }

    try {
      const res = await apiRequest(`/api/rooms/${state.roomCode}/text/${state.editingItemId}`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ content })
      });
      const json = await res.json();
      if (json.success) {
        closeEditModal();
        showToast('修改已保存并同步');
      } else {
        showToast(json.message || '保存失败');
      }
    } catch (err) {
      showToast('保存修改失败');
    }
  }

  async function deleteItem(id) {
    if (!confirm('确定要删除这条内容吗？')) return;
    try {
      const res = await apiRequest(`/api/rooms/${state.roomCode}/items/${id}`, {
        method: 'DELETE'
      });
      const json = await res.json();
      if (json.success) {
        showToast('已删除');
      } else {
        showToast(json.message || '删除失败');
      }
    } catch (err) {
      showToast('删除请求失败');
    }
  }

  async function clearRoom() {
    if (!confirm(`确定要清空房间 [${state.roomCode}] 内的所有内容吗？此操作不可恢复！`)) return;
    try {
      const res = await apiRequest(`/api/rooms/${state.roomCode}/clear`, {
        method: 'DELETE'
      });
      const json = await res.json();
      if (json.success) {
        showToast('已清空当前房间所有内容');
      } else {
        showToast(json.message || '清空失败');
      }
    } catch (err) {
      showToast('清空请求失败');
    }
  }

  /* ==================== 文件与图片上传 ==================== */

  function uploadFiles(fileList) {
    if (!fileList || fileList.length === 0) return;
    if (!state.roomCode) return;

    const formData = new FormData();
    for (let i = 0; i < fileList.length; i++) {
      formData.append('files', fileList[i]);
    }

    dom.uploadProgressBox.style.display = 'block';
    dom.uploadFilename.textContent = `正在上传 ${fileList.length} 个文件...`;
    dom.uploadPercent.textContent = '0%';
    dom.progressBarFill.style.width = '0%';

    const xhr = new XMLHttpRequest();
    xhr.open('POST', `/api/rooms/${state.roomCode}/upload`);

    const token = getRoomToken(state.roomCode);
    if (token) {
      xhr.setRequestHeader('X-Room-Token', token);
    }

    xhr.upload.onprogress = (e) => {
      if (e.lengthComputable) {
        const percent = Math.round((e.loaded / e.total) * 100);
        dom.uploadPercent.textContent = `${percent}%`;
        dom.progressBarFill.style.width = `${percent}%`;
      }
    };

    xhr.onload = () => {
      dom.uploadProgressBox.style.display = 'none';
      dom.fileInput.value = '';
      if (xhr.status >= 200 && xhr.status < 300) {
        showToast(`上传成功 (${fileList.length} 个文件)`);
      } else {
        showToast('上传失败，请重试');
      }
    };

    xhr.onerror = () => {
      dom.uploadProgressBox.style.display = 'none';
      dom.fileInput.value = '';
      showToast('网络错误，上传失败');
    };

    xhr.send(formData);
  }

  /* ==================== WebSocket 实时同步 ==================== */

  function connectWebSocket() {
    if (!state.roomCode) return;
    if (state.ws) {
      try { state.ws.close(); } catch (e) {}
    }

    const protocol = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
    const wsUrl = `${protocol}//${window.location.host}?code=${state.roomCode}`;

    state.ws = new WebSocket(wsUrl);

    state.ws.onopen = () => {
      dom.statusIndicator.classList.remove('offline');
      dom.statusText.textContent = '实时在线';
    };

    state.ws.onmessage = (event) => {
      try {
        const msg = JSON.parse(event.data);
        handleWsMessage(msg);
      } catch (err) {
        console.warn('WS message parse error:', err);
      }
    };

    state.ws.onclose = () => {
      dom.statusIndicator.classList.add('offline');
      dom.statusText.textContent = '重连中...';
      clearTimeout(state.wsReconnectTimer);
      state.wsReconnectTimer = setTimeout(() => {
        if (state.roomCode) {
          connectWebSocket();
        }
      }, 3000);
    };

    state.ws.onerror = () => {
      dom.statusIndicator.classList.add('offline');
      dom.statusText.textContent = '连接异常';
    };
  }

  function handleWsMessage(msg) {
    const { type, data } = msg;

    if (type === 'item_created') {
      if (!state.items.some((i) => i.id === data.id)) {
        state.items.unshift(data);
        renderItems();
        showToast(`收到新的${data.type === 'text' ? '文字' : data.type === 'image' ? '图片' : '文件'}`);
      }
    } else if (type === 'item_updated') {
      const idx = state.items.findIndex((i) => i.id === data.id);
      if (idx !== -1) {
        state.items[idx] = data;
        renderItems();
      }
    } else if (type === 'item_deleted') {
      state.items = state.items.filter((i) => i.id !== data.id);
      renderItems();
    } else if (type === 'items_cleared') {
      state.items = [];
      renderItems();
      showToast('房间内容已被清空');
    } else if (type === 'online_count') {
      dom.statusText.textContent = `${data.count} 台设备在线`;
    } else if (type === 'security_updated') {
      refreshRoomSecurityStatus();
    }
  }

  /* ==================== 渲染列表与卡片 ==================== */

  function renderItems() {
    const query = state.searchQuery.toLowerCase().trim();
    
    // 统计计数
    const totalAll = state.items.length;
    const totalText = state.items.filter((i) => i.type === 'text').length;
    const totalImage = state.items.filter((i) => i.type === 'image').length;
    const totalFile = state.items.filter((i) => i.type === 'file').length;

    dom.countAll.textContent = totalAll;
    dom.countText.textContent = totalText;
    dom.countImage.textContent = totalImage;
    dom.countFile.textContent = totalFile;

    // 过滤列表
    const filtered = state.items.filter((item) => {
      if (state.filter !== 'all' && item.type !== state.filter) return false;
      if (query) {
        if (item.type === 'text') {
          return item.content && item.content.toLowerCase().includes(query);
        } else if (item.file) {
          return item.file.originalName && item.file.originalName.toLowerCase().includes(query);
        }
      }
      return true;
    });

    if (filtered.length === 0) {
      dom.emptyState.style.display = 'block';
      const cards = dom.itemsContainer.querySelectorAll('.item-card');
      cards.forEach((c) => c.remove());
      return;
    }

    dom.emptyState.style.display = 'none';
    const cardsHtml = filtered.map((item) => renderCardHtml(item)).join('');
    dom.itemsContainer.innerHTML = cardsHtml;

    bindCardEvents();
  }

  function renderCardHtml(item) {
    const timeText = formatTime(item.updatedAt || item.createdAt);

    if (item.type === 'text') {
      const content = String(item.content || '');
      const rawLines = content.split(/\r?\n/);

      const linesHtml = rawLines.map((line) => {
        const displayLine = escapeHtml(line);
        return `
          <div class="text-line-unit" data-line-text="${escapeHtml(line)}" title="点击直接复制这行文字">
            <span class="text-line-text">${displayLine || '<span class="empty-line-placeholder">(空行)</span>'}</span>
            <span class="text-line-action">
              <span class="line-copy-icon">📋</span>
              <span class="line-copy-label">复制</span>
            </span>
          </div>
        `;
      }).join('');

      return `
        <div class="item-card" data-id="${item.id}" data-type="text">
          <div class="card-header">
            <span class="card-type-tag type-text">📝 文字 (${rawLines.length} 行)</span>
            <div class="card-actions">
              <span class="card-time">${timeText}</span>
              <button class="btn btn-outline btn-xs btn-copy-card-text" title="一键复制整卡全部文字">📋 复制全部</button>
              <button class="btn btn-ghost btn-xs btn-edit-text" title="编辑修改">✏️ 编辑</button>
              <button class="btn btn-danger-ghost btn-xs btn-delete-item" title="删除">🗑️</button>
            </div>
          </div>
          <div class="card-text-body">
            <div class="text-lines-container">
              ${linesHtml}
            </div>
          </div>
        </div>
      `;
    }

    if (item.type === 'image') {
      const fileName = item.file?.originalName || '图片';
      const fileSize = formatFileSize(item.file?.size || 0);
      const fileUrl = item.file?.url || '';

      return `
        <div class="item-card" data-id="${item.id}" data-type="image">
          <div class="card-header">
            <span class="card-type-tag type-image">🖼️ 图片</span>
            <div class="card-actions">
              <span class="card-time">${timeText}</span>
              <button class="btn btn-outline btn-xs btn-preview-img" data-src="${fileUrl}" data-name="${escapeHtml(fileName)}" title="查看原图">🔍 查看</button>
              <a href="${fileUrl}?download=1" class="btn btn-outline btn-xs" download="${escapeHtml(fileName)}" title="下载图片">⬇️ 下载</a>
              <button class="btn btn-ghost btn-xs btn-copy-link" data-url="${fileUrl}" title="复制图片链接">🔗 链接</button>
              <button class="btn btn-danger-ghost btn-xs btn-delete-item" title="删除">🗑️</button>
            </div>
          </div>
          <div class="card-image-box">
            <div class="card-image-preview btn-preview-img" data-src="${fileUrl}" data-name="${escapeHtml(fileName)}">
              <img src="${fileUrl}" alt="${escapeHtml(fileName)}" loading="lazy">
            </div>
            <div class="card-image-meta">
              <span class="image-name">${escapeHtml(fileName)}</span>
              <span class="image-size">${fileSize}</span>
            </div>
          </div>
        </div>
      `;
    }

    if (item.type === 'file') {
      const fileName = item.file?.originalName || '文件';
      const fileSize = formatFileSize(item.file?.size || 0);
      const fileUrl = item.file?.url || '';
      const icon = getFileIcon(fileName);

      return `
        <div class="item-card" data-id="${item.id}" data-type="file">
          <div class="card-header">
            <span class="card-type-tag type-file">📁 文件</span>
            <div class="card-actions">
              <span class="card-time">${timeText}</span>
              <a href="${fileUrl}?download=1" class="btn btn-primary btn-xs" download="${escapeHtml(fileName)}" title="直接下载">⬇️ 下载</a>
              <button class="btn btn-ghost btn-xs btn-copy-link" data-url="${fileUrl}" title="复制下载链接">🔗 链接</button>
              <button class="btn btn-danger-ghost btn-xs btn-delete-item" title="删除">🗑️</button>
            </div>
          </div>
          <div class="card-file-box">
            <div class="file-icon-box">${icon}</div>
            <div class="file-meta">
              <div class="file-name" title="${escapeHtml(fileName)}">${escapeHtml(fileName)}</div>
              <div class="file-sub">${fileSize} · 点击右上角一键下载</div>
            </div>
          </div>
        </div>
      `;
    }

    return '';
  }

  function escapeHtml(str) {
    if (!str) return '';
    return String(str)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#039;');
  }

  function bindCardEvents() {
    // 1. 点击某一行文字小单元 -> 直接复制该行文字
    dom.itemsContainer.querySelectorAll('.text-line-unit').forEach((unit) => {
      unit.addEventListener('click', (e) => {
        const lineText = unit.getAttribute('data-line-text') ?? '';
        copyToClipboard(lineText, '已复制该行文字！');

        // 视觉高亮反馈动画
        unit.classList.add('copied-flash');
        const copyLabel = unit.querySelector('.line-copy-label');
        if (copyLabel) copyLabel.textContent = '已复制';
        setTimeout(() => {
          unit.classList.remove('copied-flash');
          if (copyLabel) copyLabel.textContent = '复制';
        }, 800);
      });
    });

    // 2. 点击右上角“复制全部” -> 复制整条卡片文字
    dom.itemsContainer.querySelectorAll('.btn-copy-card-text').forEach((btn) => {
      btn.addEventListener('click', (e) => {
        e.stopPropagation();
        const card = e.target.closest('.item-card');
        const id = card.getAttribute('data-id');
        const item = state.items.find((i) => i.id === id);
        if (item && item.content) {
          copyToClipboard(item.content, '整条文字已复制！');
        }
      });
    });

    dom.itemsContainer.querySelectorAll('.btn-edit-text').forEach((btn) => {
      btn.addEventListener('click', (e) => {
        const card = e.target.closest('.item-card');
        const id = card.getAttribute('data-id');
        const item = state.items.find((i) => i.id === id);
        if (item) {
          openEditModal(item);
        }
      });
    });

    dom.itemsContainer.querySelectorAll('.btn-delete-item').forEach((btn) => {
      btn.addEventListener('click', (e) => {
        const card = e.target.closest('.item-card');
        const id = card.getAttribute('data-id');
        deleteItem(id);
      });
    });

    dom.itemsContainer.querySelectorAll('.btn-preview-img').forEach((el) => {
      el.addEventListener('click', (e) => {
        const target = e.currentTarget;
        const src = target.getAttribute('data-src');
        const name = target.getAttribute('data-name');
        openLightbox(src, name);
      });
    });

    dom.itemsContainer.querySelectorAll('.btn-copy-link').forEach((btn) => {
      btn.addEventListener('click', (e) => {
        const path = e.target.getAttribute('data-url');
        const fullUrl = `${window.location.origin}${path}`;
        copyToClipboard(fullUrl, '下载直链已复制');
      });
    });
  }

  /* ==================== 模态框逻辑 ==================== */

  function openEditModal(item) {
    state.editingItemId = item.id;
    dom.editTextarea.value = item.content || '';
    dom.modalEdit.style.display = 'flex';
    dom.editTextarea.focus();
  }

  function closeEditModal() {
    state.editingItemId = null;
    dom.modalEdit.style.display = 'none';
  }

  function openLightbox(src, filename) {
    dom.lightboxImg.src = src;
    dom.lightboxFilename.textContent = filename || '图片预览';
    dom.lightboxDownload.href = `${src}?download=1`;
    dom.lightboxDownload.download = filename || 'image.png';
    dom.modalLightbox.style.display = 'flex';
  }

  function closeLightbox() {
    dom.modalLightbox.style.display = 'none';
    dom.lightboxImg.src = '';
  }

  async function openQrModal() {
    if (!state.roomCode) return;
    
    // 如果是 HTTPS，手机扫码优先使用 HTTPS 链接以支持设备指纹锁
    let baseUrl = window.location.origin;
    if (window.location.protocol === 'https:' && state.serverInfo && state.serverInfo.primaryHttpsUrl) {
      baseUrl = state.serverInfo.primaryHttpsUrl;
    } else if (state.serverInfo && state.serverInfo.primaryUrl) {
      baseUrl = state.serverInfo.primaryUrl;
    }
    const fullRoomUrl = `${baseUrl}/?code=${state.roomCode}`;

    dom.qrUrlText.textContent = fullRoomUrl;
    dom.qrImage.src = `/api/qrcode?text=${encodeURIComponent(fullRoomUrl)}`;
    dom.modalQr.style.display = 'flex';
  }

  function closeQrModal() {
    dom.modalQr.style.display = 'none';
  }

  /* ==================== 获取服务与局域网信息 ==================== */

  async function fetchServerInfo() {
    try {
      const res = await fetch('/api/info');
      const data = await res.json();
      if (data.success) {
        state.serverInfo = data;
        if (data.primaryIp) {
          dom.serverLanHint.textContent = `局域网服务运行于: ${data.primaryUrl}`;
        }
      }
    } catch (e) {
      dom.serverLanHint.textContent = '局域网状态就绪';
    }
  }

  /* ==================== 全局剪贴板粘贴与拖拽上传 ==================== */

  function initClipboardAndDrop() {
    window.addEventListener('paste', (e) => {
      if (!state.roomCode) return;

      const items = e.clipboardData?.items;
      if (!items) return;

      const files = [];
      for (let i = 0; i < items.length; i++) {
        const item = items[i];
        if (item.kind === 'file') {
          const file = item.getAsFile();
          if (file) files.push(file);
        } else if (item.kind === 'string' && item.type === 'text/plain') {
          if (document.activeElement !== dom.textInput && document.activeElement !== dom.editTextarea) {
            item.getAsString((text) => {
              if (text && text.trim()) {
                dom.textInput.value = text;
                dom.charCount.textContent = `${text.length} 字`;
                dom.tabBtnText.click();
                showToast('已从剪贴板粘贴文字，可点击发送');
              }
            });
          }
        }
      }

      if (files.length > 0) {
        e.preventDefault();
        uploadFiles(files);
        showToast('检测到截图/文件，开始上传...');
      }
    });

    const dropzone = dom.dropzone;
    ['dragenter', 'dragover'].forEach((eventName) => {
      dropzone.addEventListener(eventName, (e) => {
        e.preventDefault();
        e.stopPropagation();
        dropzone.classList.add('dragover');
      });
    });

    ['dragleave', 'drop'].forEach((eventName) => {
      dropzone.addEventListener(eventName, (e) => {
        e.preventDefault();
        e.stopPropagation();
        dropzone.classList.remove('dragover');
      });
    });

    dropzone.addEventListener('drop', (e) => {
      const dt = e.dataTransfer;
      const files = dt.files;
      if (files && files.length > 0) {
        uploadFiles(files);
      }
    });

    window.addEventListener('dragover', (e) => e.preventDefault());
    window.addEventListener('drop', (e) => e.preventDefault());
  }

  /* ==================== 事件绑定与初始化 ==================== */

  function initEvents() {
    // 1. 口令表单提交
    dom.passcodeForm.addEventListener('submit', (e) => {
      e.preventDefault();
      handleEnterAttempt(dom.passcodeInput.value);
    });

    // 自动大写转换与满6位自动进入
    dom.passcodeInput.addEventListener('input', (e) => {
      e.target.value = e.target.value.toUpperCase();
      if (e.target.value.length === 6) {
        handleEnterAttempt(e.target.value);
      }
    });

    // 随机口令按钮
    dom.btnRandomCode.addEventListener('click', () => {
      const randomCode = generateRandomCode();
      dom.passcodeInput.value = randomCode;
      handleEnterAttempt(randomCode);
    });

    // 指纹卡片中的按钮
    dom.btnTriggerBio.addEventListener('click', () => {
      if (state.pendingCodeForAuth) {
        triggerBiometricUnlock(state.pendingCodeForAuth);
      }
    });

    dom.btnCancelBio.addEventListener('click', () => {
      state.pendingCodeForAuth = null;
      hideBiometricUnlockCard();
    });

    // 退出/切换房间与返回官网首页
    dom.btnSwitchRoom.addEventListener('click', exitRoom);
    if (dom.btnBackHome) {
      dom.btnBackHome.addEventListener('click', exitRoom);
    }
    if (dom.btnBackHomeTitle) {
      dom.btnBackHomeTitle.addEventListener('click', exitRoom);
    }

    // 官网部署命令选项卡切换
    document.querySelectorAll('.code-tab-btn').forEach((tabBtn) => {
      tabBtn.addEventListener('click', () => {
        const targetTab = tabBtn.getAttribute('data-tab');
        document.querySelectorAll('.code-tab-btn').forEach((b) => b.classList.remove('active'));
        document.querySelectorAll('.code-tab-pane').forEach((p) => p.classList.remove('active'));
        tabBtn.classList.add('active');
        const targetPane = document.getElementById(`pane-${targetTab}`);
        if (targetPane) targetPane.classList.add('active');
      });
    });

    // 点击复制房间口令
    dom.btnCopyCode.addEventListener('click', () => {
      copyToClipboard(state.roomCode, `口令 [${state.roomCode}] 已复制！`);
    });

    // 设备密码器安全弹窗与操作
    dom.btnSecurityToggle.addEventListener('click', openSecurityModal);
    dom.btnCloseSecurity.addEventListener('click', closeSecurityModal);
    dom.btnEnableSecurity.addEventListener('click', enableDeviceSecurity);
    dom.btnAddDevice.addEventListener('click', enableDeviceSecurity);
    dom.btnDisableSecurity.addEventListener('click', disableDeviceSecurity);

    // 扫码弹窗
    dom.btnShowQr.addEventListener('click', openQrModal);
    dom.btnCloseQr.addEventListener('click', closeQrModal);
    dom.btnCopyUrl.addEventListener('click', () => {
      copyToClipboard(dom.qrUrlText.textContent, '完整房间链接已复制');
    });

    // 标签切换 (发文字 / 传文件)
    dom.tabBtnText.addEventListener('click', () => {
      dom.tabBtnText.classList.add('active');
      dom.tabBtnUpload.classList.remove('active');
      dom.paneText.classList.add('active');
      dom.paneUpload.classList.remove('active');
    });

    dom.tabBtnUpload.addEventListener('click', () => {
      dom.tabBtnUpload.classList.add('active');
      dom.tabBtnText.classList.remove('active');
      dom.paneUpload.classList.add('active');
      dom.paneText.classList.remove('active');
    });

    // 文字输入监听
    dom.textInput.addEventListener('input', () => {
      dom.charCount.textContent = `${dom.textInput.value.length} 字`;
    });

    dom.textInput.addEventListener('keydown', (e) => {
      if ((e.ctrlKey || e.metaKey) && e.key === 'Enter') {
        e.preventDefault();
        sendText();
      }
    });

    dom.btnClearText.addEventListener('click', () => {
      dom.textInput.value = '';
      dom.charCount.textContent = '0 字';
    });

    dom.btnSendText.addEventListener('click', sendText);

    // 文件选择
    dom.btnSelectImages.addEventListener('click', () => {
      dom.fileInput.accept = 'image/*';
      dom.fileInput.click();
    });

    dom.btnSelectFiles.addEventListener('click', () => {
      dom.fileInput.removeAttribute('accept');
      dom.fileInput.click();
    });

    dom.fileInput.addEventListener('change', (e) => {
      if (e.target.files && e.target.files.length > 0) {
        uploadFiles(e.target.files);
      }
    });

    // 过滤与搜索
    dom.filterTabs.addEventListener('click', (e) => {
      const chip = e.target.closest('.filter-chip');
      if (!chip) return;
      dom.filterTabs.querySelectorAll('.filter-chip').forEach((c) => c.classList.remove('active'));
      chip.classList.add('active');
      state.filter = chip.getAttribute('data-filter');
      renderItems();
    });

    dom.searchInput.addEventListener('input', (e) => {
      state.searchQuery = e.target.value;
      renderItems();
    });

    dom.btnClearRoom.addEventListener('click', clearRoom);

    // 模态弹窗关闭事件
    dom.btnCloseEdit.addEventListener('click', closeEditModal);
    dom.btnCancelEdit.addEventListener('click', closeEditModal);
    dom.btnSaveEdit.addEventListener('click', saveEditedText);

    dom.btnCloseLightbox.addEventListener('click', closeLightbox);
    dom.modalLightbox.addEventListener('click', (e) => {
      if (e.target === dom.modalLightbox || e.target.classList.contains('lightbox-content')) {
        closeLightbox();
      }
    });

    [dom.modalQr, dom.modalEdit, dom.modalSecurity].forEach((modal) => {
      modal.addEventListener('click', (e) => {
        if (e.target === modal) {
          modal.style.display = 'none';
        }
      });
    });

    window.addEventListener('keydown', (e) => {
      if (e.key === 'Escape') {
        closeEditModal();
        closeQrModal();
        closeLightbox();
        closeSecurityModal();
      }
    });

    initClipboardAndDrop();
  }

  // 页面入口检测
  async function init() {
    initEvents();
    renderRecentCodes();
    await fetchServerInfo();

    // 检查 URL 是否带口令参数: ?code=ABC123
    const urlParams = new URLSearchParams(window.location.search);
    const codeParam = urlParams.get('code');
    if (codeParam && /^[a-zA-Z0-9]{6}$/.test(codeParam.trim())) {
      handleEnterAttempt(codeParam.trim());
    } else {
      dom.passcodeInput.focus();
    }
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init);
  } else {
    init();
  }
})();
