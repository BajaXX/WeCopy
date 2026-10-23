/**
 * 微传 (WeCopy) 客户端核心交互脚本
 * 包含 WebAuthn 设备密码器 (Mac Touch ID / Windows Hello / 手机指纹人脸) 支持
 */

(function () {
  'use strict';

  function detectDeviceName() {
    const ua = navigator.userAgent;
    if (/iPhone/i.test(ua)) return 'iPhone 手机';
    if (/iPad/i.test(ua)) return 'iPad 平板';
    if (/Android/i.test(ua)) return 'Android 手机';
    if (/Macintosh/i.test(ua)) return 'Mac 电脑';
    if (/Windows/i.test(ua)) return 'Windows 电脑';
    if (/Linux/i.test(ua)) return 'Linux 终端';
    return '移动终端';
  }

  function getOrCreateClientId() {
    try {
      let cid = localStorage.getItem('wecopy_client_id');
      if (!cid) {
        cid = `cli_${Date.now()}_${Math.random().toString(36).substring(2, 7)}`;
        localStorage.setItem('wecopy_client_id', cid);
      }
      return cid;
    } catch {
      return `cli_${Date.now()}_${Math.random().toString(36).substring(2, 7)}`;
    }
  }

  // 全局状态
  const state = {
    roomCode: null,
    items: [],
    filter: 'all',
    searchQuery: '',
    ws: null,
    wsReconnectTimer: null,
    wsHeartbeatTimer: null,
    serverInfo: null,
    editingItemId: null,
    security: {
      enabled: false,
      credentials: []
    },
    pendingCodeForAuth: null,

    // P2P 实时直传与多端状态
    clientId: getOrCreateClientId(),
    deviceName: detectDeviceName(),
    onlineCount: 1,
    onlineClients: [],
    transferMode: 'async', // 'async' (异步传输：先上传，其他端再下载) 或 'p2p' (实时直传)
    activeP2P: null,       // 发送中/接收中的 P2P 会话
    pendingIncomingP2P: null // 等待用户确认接收的 P2P 会话
  };

  // DOM 元素缓存
  const dom = {
    // 视图
    passcodeView: document.getElementById('landing-view') || document.getElementById('passcode-view'),
    workspaceView: document.getElementById('workspace-view'),
    btnBackHome: document.getElementById('btn-back-home'),
    btnBackHomeTitle: document.getElementById('btn-back-home-title'),
    
    // 口令卡片与安全解锁卡片
    passcodeForm: document.getElementById('passcode-form'),
    passcodeInput: document.getElementById('passcode-input'),
    btnEnterRoom: document.getElementById('btn-enter-room'),
    btnRandomCode: document.getElementById('btn-random-code'),
    recentCodesBox: document.getElementById('recent-codes-box'),
    recentCodesList: document.getElementById('recent-codes-list'),

    // 密码解锁卡片
    passwordAuthCard: document.getElementById('password-auth-card'),
    passwordAuthForm: document.getElementById('password-auth-form'),
    passwordAuthInput: document.getElementById('password-auth-input'),
    btnVerifyPassword: document.getElementById('btn-verify-password'),
    btnSwitchToBio: document.getElementById('btn-switch-to-bio'),
    btnCancelPwdAuth: document.getElementById('btn-cancel-pwd-auth'),

    // 生物识别解锁卡片
    biometricAuthCard: document.getElementById('biometric-auth-card'),
    bioTipText: document.getElementById('bio-tip-text'),
    btnTriggerBio: document.getElementById('btn-trigger-bio'),
    btnSwitchToPassword: document.getElementById('btn-switch-to-password'),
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
    btnOpenDebugLog: document.getElementById('btn-open-debug-log'),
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

    // 上传与模式切换
    labelModeAsync: document.getElementById('label-mode-async'),
    labelModeP2p: document.getElementById('label-mode-p2p'),
    p2pOnlineStatusBar: document.getElementById('p2p-online-status-bar'),
    p2pStatusDot: document.getElementById('p2p-status-dot'),
    p2pStatusText: document.getElementById('p2p-status-text'),
    dropzoneTitle: document.getElementById('dropzone-title'),
    dropzoneTip: document.getElementById('dropzone-tip'),

    // 上传与拖拽
    dropzone: document.getElementById('dropzone'),
    fileInput: document.getElementById('file-input'),
    btnSelectImages: document.getElementById('btn-select-images'),
    btnSelectFiles: document.getElementById('btn-select-files'),
    uploadProgressBox: document.getElementById('upload-progress-box'),
    uploadFilename: document.getElementById('upload-filename'),
    uploadPercent: document.getElementById('upload-percent'),
    progressBarFill: document.getElementById('progress-bar-fill'),

    // P2P 直传进度面板
    p2pTransferPanel: document.getElementById('p2p-transfer-panel'),
    p2pPanelFilename: document.getElementById('p2p-panel-filename'),
    p2pPanelChannel: document.getElementById('p2p-panel-channel'),
    btnCancelP2p: document.getElementById('btn-cancel-p2p'),
    p2pProgressFill: document.getElementById('p2p-progress-fill'),
    p2pPanelStats: document.getElementById('p2p-panel-stats'),
    p2pPanelPercent: document.getElementById('p2p-panel-percent'),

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

    modalEdit: document.getElementById('modal-edit-text') || document.getElementById('modal-edit'),
    btnCloseEdit: document.getElementById('btn-close-edit'),
    editTextarea: document.getElementById('edit-text-input') || document.getElementById('edit-textarea'),
    btnCancelEdit: document.getElementById('btn-cancel-edit'),
    btnSaveEdit: document.getElementById('btn-save-edit'),

    modalLightbox: document.getElementById('lightbox') || document.getElementById('modal-lightbox'),
    btnCloseLightbox: document.getElementById('lightbox-close') || document.getElementById('btn-close-lightbox'),
    lightboxImg: document.getElementById('lightbox-image') || document.getElementById('lightbox-img'),
    lightboxFilename: document.getElementById('lightbox-filename'),
    lightboxDownload: document.getElementById('lightbox-download'),

    // P2P 接收确认弹窗
    modalP2pIncoming: document.getElementById('modal-p2p-incoming'),
    p2pIncomingFilename: document.getElementById('p2p-incoming-filename'),
    p2pIncomingMeta: document.getElementById('p2p-incoming-meta'),
    btnRejectP2p: document.getElementById('btn-reject-p2p'),
    btnAcceptP2p: document.getElementById('btn-accept-p2p'),

    // 调试日志弹窗
    modalDebugLog: document.getElementById('modal-debug-log'),
    btnCloseDebugLog: document.getElementById('btn-close-debug-log'),
    linkLandingDebugLog: document.getElementById('link-landing-debug-log'),
    btnCopyDebugLogs: document.getElementById('btn-copy-debug-logs'),
    btnClearDebugLogs: document.getElementById('btn-clear-debug-logs'),
    debugLogContainer: document.getElementById('debug-log-container'),
    debugLogCount: document.getElementById('debug-log-count'),

    // 空间密码与设备锁安全弹窗
    modalSecurity: document.getElementById('modal-security'),
    btnCloseSecurity: document.getElementById('btn-close-security'),
    secViewDisabled: document.getElementById('sec-view-disabled'),
    secViewEnabled: document.getElementById('sec-view-enabled'),
    formSetupSecurity: document.getElementById('form-setup-security'),
    secPasswordInput: document.getElementById('sec-password-input'),
    secPasswordConfirm: document.getElementById('sec-password-confirm'),
    secBindBioCheckbox: document.getElementById('sec-bind-bio-checkbox'),
    secBioCheckboxRow: document.getElementById('sec-bio-checkbox-row'),
    btnSubmitEnableSecurity: document.getElementById('btn-submit-enable-security'),
    secCurrentDevicePanel: document.getElementById('sec-current-device-panel'),
    secDeviceItems: document.getElementById('sec-device-items'),
    btnOpenChangePwd: document.getElementById('btn-open-change-pwd'),
    secViewChangePwd: document.getElementById('sec-view-change-pwd'),
    formChangePassword: document.getElementById('form-change-password'),
    pwdOldInput: document.getElementById('pwd-old-input'),
    pwdNewInput: document.getElementById('pwd-new-input'),
    btnCancelChangePwd: document.getElementById('btn-cancel-change-pwd'),
    btnDisableSecurity: document.getElementById('btn-disable-security'),
    secHttpsWarning: document.getElementById('sec-https-warning'),
    linkSwitchHttps: document.getElementById('link-switch-https'),

    toast: document.getElementById('toast')
  };

  /* ==================== 移动端友好调试日志采集器 ==================== */

  const debugLogger = {
    logs: [],
    maxLogs: 120,
    init() {
      const origLog = console.log;
      const origWarn = console.warn;
      const origError = console.error;

      console.log = (...args) => {
        debugLogger.add('info', args);
        origLog.apply(console, args);
      };
      console.warn = (...args) => {
        debugLogger.add('warn', args);
        origWarn.apply(console, args);
      };
      console.error = (...args) => {
        debugLogger.add('error', args);
        origError.apply(console, args);
      };

      window.addEventListener('error', (e) => {
        debugLogger.add('error', [`[JS Exception] ${e.message} at ${e.filename || 'app.js'}:${e.lineno || 0}`]);
      });
      window.addEventListener('unhandledrejection', (e) => {
        debugLogger.add('error', [`[Promise Error] ${e.reason?.message || e.reason}`]);
      });
    },
    add(level, args) {
      const time = new Date().toTimeString().split(' ')[0];
      const text = args.map((a) => {
        if (typeof a === 'object') {
          try { return JSON.stringify(a); } catch { return String(a); }
        }
        return String(a);
      }).join(' ');

      debugLogger.logs.push({ time, level, text });
      if (debugLogger.logs.length > debugLogger.maxLogs) {
        debugLogger.logs.shift();
      }
      debugLogger.render();
    },
    render() {
      if (!dom.debugLogContainer) return;
      if (dom.modalDebugLog && dom.modalDebugLog.style.display !== 'none') {
        dom.debugLogContainer.innerHTML = debugLogger.logs.map((l) =>
          `<div class="debug-log-line log-${l.level}">[${l.time}] ${escapeHtml(l.text)}</div>`
        ).join('') || '<div style="color:#64748b;">暂无日志</div>';
        dom.debugLogContainer.scrollTop = dom.debugLogContainer.scrollHeight;
      }
      if (dom.debugLogCount) {
        dom.debugLogCount.textContent = `共 ${debugLogger.logs.length} 条`;
      }
    },
    open() {
      if (dom.modalDebugLog) {
        dom.modalDebugLog.style.display = 'flex';
        debugLogger.render();
      }
    },
    close() {
      if (dom.modalDebugLog) {
        dom.modalDebugLog.style.display = 'none';
      }
    },
    clear() {
      debugLogger.logs = [];
      debugLogger.render();
      showToast('调试日志已清空');
    },
    copy() {
      const allText = debugLogger.logs.map((l) => `[${l.time}] [${l.level.toUpperCase()}] ${l.text}`).join('\n');
      copyToClipboard(allText, '全部系统日志已复制！');
    }
  };

  debugLogger.init();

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

  /* ==================== 本地口令、30天免密通行证与设备凭据缓存 ==================== */

  const AUTH_STORAGE_KEY_PREFIX = 'wecopy_auth_';
  const ACTIVE_ROOM_KEY = 'wecopy_active_room';
  const THIRTY_DAYS_MS = 30 * 24 * 60 * 60 * 1000;

  function getRoomAuth(code) {
    if (!code) return null;
    const cleanCode = code.toUpperCase();
    try {
      const raw = localStorage.getItem(`${AUTH_STORAGE_KEY_PREFIX}${cleanCode}`);
      if (!raw) {
        // 兼容旧版 sessionStorage 凭据
        const oldToken = sessionStorage.getItem(`wecopy_token_${cleanCode}`) || sessionStorage.getItem(`netcopy_token_${cleanCode}`);
        if (oldToken) {
          saveRoomAuth(cleanCode, oldToken);
          return { token: oldToken, loginAt: Date.now() };
        }
        return null;
      }
      const auth = JSON.parse(raw);
      // 检查登录时长是否已超过 30 天
      if (!auth.token || !auth.loginAt || (Date.now() - auth.loginAt > THIRTY_DAYS_MS)) {
        clearRoomAuth(cleanCode);
        return null;
      }
      return auth;
    } catch {
      return null;
    }
  }

  function getRoomToken(code) {
    const auth = getRoomAuth(code);
    return auth ? auth.token : null;
  }

  function saveRoomAuth(code, token) {
    if (!code || !token) return;
    const cleanCode = code.toUpperCase();
    try {
      localStorage.setItem(`${AUTH_STORAGE_KEY_PREFIX}${cleanCode}`, JSON.stringify({
        token,
        loginAt: Date.now()
      }));
      localStorage.setItem(ACTIVE_ROOM_KEY, cleanCode);
      sessionStorage.setItem(`wecopy_token_${cleanCode}`, token);
    } catch (e) {}
  }

  function setRoomToken(code, token) {
    saveRoomAuth(code, token);
  }

  function clearRoomAuth(code) {
    if (!code) return;
    const cleanCode = code.toUpperCase();
    try {
      localStorage.removeItem(`${AUTH_STORAGE_KEY_PREFIX}${cleanCode}`);
      sessionStorage.removeItem(`wecopy_token_${cleanCode}`);
      sessionStorage.removeItem(`netcopy_token_${cleanCode}`);
      localStorage.removeItem(`wecopy_token_${cleanCode}`);
      localStorage.removeItem(`netcopy_token_${cleanCode}`);
      if (localStorage.getItem(ACTIVE_ROOM_KEY) === cleanCode) {
        localStorage.removeItem(ACTIVE_ROOM_KEY);
      }
    } catch (e) {}
  }

  function clearRoomToken(code) {
    clearRoomAuth(code);
  }

  function getLocalCredId(code) {
    try {
      return localStorage.getItem(`wecopy_cred_${code}`) || null;
    } catch {
      return null;
    }
  }

  function setLocalCredId(code, credId) {
    try {
      localStorage.setItem(`wecopy_cred_${code}`, credId);
    } catch (e) {}
  }

  function clearLocalCredId(code) {
    try {
      localStorage.removeItem(`wecopy_cred_${code}`);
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

  /* ==================== 口令门禁、空间密码与设备生物锁校验 ==================== */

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

    // 1. 查询该口令是否开启了安全保护
    try {
      const secRes = await fetch(`/api/rooms/${cleanCode}/security`);
      const secJson = await secRes.json();

      if (secJson.success && secJson.enabled) {
        state.security = {
          enabled: true,
          hasPassword: !!secJson.hasPassword,
          credentials: secJson.credentials || []
        };

        // 核心改造：检查本地是否存在 30 天免密登录期内的通行证
        const existingToken = getRoomToken(cleanCode);
        if (existingToken) {
          try {
            // 用已有通行证向后端发起一次读取探测
            const testRes = await fetch(`/api/rooms/${cleanCode}/items`, {
              headers: { 'X-Room-Token': existingToken }
            });
            if (testRes.ok) {
              // 通行证依然被信任，直接免密进入空间！无需每次刷新都跳登录页
              hideAuthCards();
              await enterRoom(cleanCode);
              return;
            } else if (testRes.status === 401 || testRes.status === 403) {
              // 服务端提示通行证失效（密码已被更改或超出30天），清除本地旧凭证
              clearRoomAuth(cleanCode);
            }
          } catch (e) {
            // 离线或弱网异常时直接进入
            hideAuthCards();
            await enterRoom(cleanCode);
            return;
          }
        }

        // 无有效本地登录态，进入验证流程
        // 检查本设备此前是否绑定过生物凭据
        const localCredId = getLocalCredId(cleanCode);
        const hasMatchedLocalCred = localCredId && state.security.credentials.some((c) => c.id === localCredId);

        if (window.PublicKeyCredential && hasMatchedLocalCred) {
          // 当前设备已绑定过硬件锁，优先调起指纹/Face ID
          showBiometricUnlockCard(cleanCode);
          await triggerBiometricUnlock(cleanCode);
        } else {
          // 当前设备为新设备（或未绑定过本设备硬件），弹出空间密码解锁
          showPasswordUnlockCard(cleanCode);
        }
        return;
      }
    } catch (e) {
      console.warn('查询安全状态失败:', e);
    }

    // 未开启加密或免锁状态，直接进入
    enterRoom(cleanCode);
  }

  /**
   * 展示空间密码验证解锁卡片 (跨设备访问时使用)
   */
  function showPasswordUnlockCard(code) {
    dom.passcodeForm.style.display = 'none';
    dom.recentCodesBox.style.display = 'none';
    dom.biometricAuthCard.style.display = 'none';
    dom.passwordAuthCard.style.display = 'block';
    dom.passwordAuthInput.value = '';

    // 若空间有绑定的设备凭证，且浏览器支持，显示切换回指纹验证的按钮
    if (window.PublicKeyCredential && state.security.credentials && state.security.credentials.length > 0) {
      dom.btnSwitchToBio.style.display = 'block';
    } else {
      dom.btnSwitchToBio.style.display = 'none';
    }

    setTimeout(() => {
      dom.passwordAuthInput.focus();
    }, 80);
  }

  /**
   * 展示生物识别解锁卡片
   */
  function showBiometricUnlockCard(code) {
    dom.passcodeForm.style.display = 'none';
    dom.recentCodesBox.style.display = 'none';
    dom.passwordAuthCard.style.display = 'none';
    dom.biometricAuthCard.style.display = 'block';
    dom.bioTipText.textContent = `口令 [${code}] 已被保护，正在唤起系统的指纹 / 面容 / 锁屏密码器验证...`;
  }

  /**
   * 隐藏所有解锁卡片，返回普通口令输入
   */
  function hideAuthCards() {
    dom.biometricAuthCard.style.display = 'none';
    dom.passwordAuthCard.style.display = 'none';
    dom.passcodeForm.style.display = 'block';
    dom.recentCodesBox.style.display = 'block';
    dom.passcodeInput.focus();
  }

  /**
   * 提交空间密码解锁 (跨设备进入)
   */
  async function submitPasswordUnlock(e) {
    if (e && typeof e.preventDefault === 'function') {
      e.preventDefault();
    }

    const code = state.pendingCodeForAuth;
    if (!code) {
      showToast('口令丢失，请重新输入口令');
      hideAuthCards();
      return;
    }

    const password = (typeof e === 'string' ? e : (dom.passwordAuthInput?.value || '')).trim();

    if (!password) {
      showToast('请输入空间访问密码');
      if (dom.passwordAuthInput) dom.passwordAuthInput.focus();
      return;
    }

    if (dom.btnVerifyPassword) dom.btnVerifyPassword.disabled = true;
    try {
      const res = await fetch(`/api/rooms/${code}/security/verify-password`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ password })
      });

      const text = await res.text();
      let json = null;
      try {
        json = JSON.parse(text);
      } catch (parseErr) {
        if (res.status === 404) {
          showToast('⚠️ 服务返回 404：检测到当前后台 Node 进程未重启，请重启服务！', 6000);
          console.error('后台服务返回 404 HTML，表明当前运行的 node server.js 是旧进程，请重启 node 服务以加载新增的 /api/rooms/:code/security/verify-password 接口');
          return;
        }
        throw new Error(`服务器响应格式异常 (${res.status}): ${text.slice(0, 100)}`);
      }

      if (json && json.success && json.token) {
        setRoomToken(code, json.token);
        showToast('🎉 密码验证通过！');
        if (dom.passwordAuthInput) dom.passwordAuthInput.value = '';
        hideAuthCards();
        await enterRoom(code);

        // 如果本设备尚未绑定生物识别，友好引导
        const localCred = getLocalCredId(code);
        if (window.PublicKeyCredential && (!localCred || !state.security.credentials.some(c => c.id === localCred))) {
          setTimeout(() => {
            showToast('💡 提示：点击顶部【设备锁】可为当前设备绑定指纹/Face ID，下次免输密码', 4500);
          }, 1200);
        }
      } else {
        showToast((json && json.message) || '密码错误，请重新输入');
        if (dom.passwordAuthInput) {
          dom.passwordAuthInput.select();
          dom.passwordAuthInput.focus();
        }
      }
    } catch (err) {
      console.error('密码验证请求异常:', err);
      showToast(`网络请求错误: ${err.message || '请稍后重试'}`);
    } finally {
      if (dom.btnVerifyPassword) dom.btnVerifyPassword.disabled = false;
    }
  }

  /**
   * 核心：唤起系统原生的设备密码器 (Mac Touch ID / Windows Hello / 手机指纹 Face ID)
   */
  async function triggerBiometricUnlock(code) {
    // 检查环境是否支持 WebAuthn
    if (!window.PublicKeyCredential || !navigator.credentials) {
      showToast('当前浏览器环境不支持设备密码器，已切换至密码解锁');
      showPasswordUnlockCard(code);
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
          userVerification: 'required',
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
        // 验证通过！保存 Token 与本地凭据索引并进入房间
        setRoomToken(code, verifyJson.token);
        setLocalCredId(code, assertion.id);
        showToast('🎉 设备指纹验证通过！');
        hideAuthCards();
        enterRoom(code);
      } else {
        showToast(verifyJson.message || '设备密码器验证未通过');
        dom.bioTipText.textContent = verifyJson.message || '验证失败，可切换为密码解锁';
      }
    } catch (err) {
      console.warn('设备生物验证异常:', err);
      if (err.name === 'NotAllowedError') {
        showToast('已取消设备验证，可输入密码解锁');
        dom.bioTipText.textContent = '您取消了设备验证，可点击下方使用密码解锁';
      } else {
        showToast(err.message || '设备密码器验证失败');
        dom.bioTipText.textContent = err.message || '验证未通过，请使用密码解锁';
      }
    }
  }

  /* ==================== 视图切换与房间逻辑 ==================== */

  async function enterRoom(code) {
    state.roomCode = code;
    state.pendingCodeForAuth = null;
    saveRecentCode(code);
    try {
      localStorage.setItem(ACTIVE_ROOM_KEY, code);
    } catch (e) {}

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
      try {
        state.ws.send(JSON.stringify({ type: 'client_leave', clientId: state.clientId }));
      } catch (e) {}
      try {
        state.ws.close(1000, 'User exit room');
      } catch (e) {}
      state.ws = null;
    }
    clearTimeout(state.wsReconnectTimer);
    clearInterval(state.wsHeartbeatTimer);

    // 用户主动点击“切换口令”/“返回首页”：清空本地登录态
    if (state.roomCode) {
      clearRoomAuth(state.roomCode);
    }

    state.roomCode = null;
    state.items = [];
    state.security = { enabled: false, credentials: [] };

    // 清理 URL
    window.history.replaceState({}, '', window.location.pathname);

    dom.workspaceView.style.display = 'none';
    dom.passcodeView.style.display = 'block';
    hideAuthCards();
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
          hasPassword: !!data.hasPassword,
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

  function renderSecurityModalContent() {
    if (state.security.enabled) {
      dom.secViewDisabled.style.display = 'none';
      dom.secViewChangePwd.style.display = 'none';
      dom.secViewEnabled.style.display = 'flex';

      // 渲染当前设备绑定状态与绑定入口 (支持一个口令，多个设备锁)
      const localCredId = getLocalCredId(state.roomCode);
      const isCurDevBound = localCredId && state.security.credentials.some((c) => c.id === localCredId);

      if (isCurDevBound) {
        dom.secCurrentDevicePanel.innerHTML = `
          <div class="sec-cur-dev-bound">
            <span>✅ 当前设备已绑定指纹 / Face ID 快捷解锁</span>
          </div>
        `;
      } else {
        dom.secCurrentDevicePanel.innerHTML = `
          <div class="sec-cur-dev-unbound">
            <div class="sec-cur-dev-unbound-tip">📱 当前设备尚未绑定快捷解锁，绑定后下次进入可直接轻触指纹秒解：</div>
            <button type="button" class="btn btn-primary btn-sm btn-block" id="btn-bind-current-device">
              <span>👆 为当前设备开启指纹 / Face ID (推荐)</span>
            </button>
          </div>
        `;
        const btnBind = document.getElementById('btn-bind-current-device');
        if (btnBind) {
          btnBind.addEventListener('click', registerCurrentDeviceBio);
        }
      }

      // 渲染设备凭证列表
      if (state.security.credentials && state.security.credentials.length > 0) {
        dom.secDeviceItems.innerHTML = state.security.credentials.map((c) => {
          const isThis = c.id === localCredId;
          return `
            <div class="sec-device-item">
              <span class="dev-name">🔑 ${escapeHtml(c.deviceName || '已信任设备')} ${isThis ? '<span style="color:#16a34a;font-size:0.75rem;margin-left:4px;">(本设备)</span>' : ''}</span>
              <span class="dev-date">${formatTime(c.createdAt)}</span>
            </div>
          `;
        }).join('');
      } else {
        dom.secDeviceItems.innerHTML = '<div class="sec-device-item" style="color:#64748b;">尚未绑定硬件生物设备，仅通过空间密码保护</div>';
      }
    } else {
      dom.secViewDisabled.style.display = 'flex';
      dom.secViewEnabled.style.display = 'none';
      dom.secViewChangePwd.style.display = 'none';
      dom.secPasswordInput.value = '';
      dom.secPasswordConfirm.value = '';

      if (!window.PublicKeyCredential) {
        dom.secBioCheckboxRow.style.display = 'none';
      } else {
        dom.secBioCheckboxRow.style.display = 'flex';
      }
    }

    // 检查是否非 HTTPS 且非 localhost (局域网移动端提示)
    if (!window.isSecureContext && state.serverInfo && state.serverInfo.httpsPort) {
      dom.secHttpsWarning.style.display = 'flex';
      // 基于用户当前访问的主机名拼接，不依赖服务端返回的任何地址
      dom.linkSwitchHttps.href = `https://${window.location.hostname}:${state.serverInfo.httpsPort}/?code=${state.roomCode}`;
    } else {
      dom.secHttpsWarning.style.display = 'none';
    }
  }

  function openSecurityModal() {
    if (!state.roomCode) return;
    renderSecurityModalContent();
    dom.modalSecurity.style.display = 'flex';
  }

  function closeSecurityModal() {
    dom.modalSecurity.style.display = 'none';
  }

  /**
   * 首次开启保护：设置跨设备空间密码，可选附带本设备生物识别锁
   */
  async function handleSetupSecurity(e) {
    e.preventDefault();
    if (!state.roomCode) return;

    const pwd = dom.secPasswordInput.value.trim();
    const pwdConfirm = dom.secPasswordConfirm.value.trim();

    if (!pwd || pwd.length < 4) {
      showToast('访问密码长度不能少于 4 位');
      dom.secPasswordInput.focus();
      return;
    }
    if (pwd !== pwdConfirm) {
      showToast('两次输入的密码不一致，请重新核对');
      dom.secPasswordConfirm.focus();
      return;
    }

    const wantBio = dom.secBindBioCheckbox.checked && !!window.PublicKeyCredential;
    let credentialData = null;

    if (wantBio) {
      showToast('正在调起设备指纹/Face ID...');
      try {
        const chalRes = await fetch(`/api/rooms/${state.roomCode}/security/challenge`);
        const chalJson = await chalRes.json();
        if (chalJson.success) {
          const deviceName = detectDeviceName();
          const userId = new TextEncoder().encode(`wecopy-${state.roomCode}`);

          const createOptions = {
            publicKey: {
              challenge: base64UrlToBuffer(chalJson.challenge),
              rp: { name: '微传 (WeCopy)', id: window.location.hostname },
              user: {
                id: userId,
                name: `room-${state.roomCode.toLowerCase()}`,
                displayName: `WeCopy 空间 ${state.roomCode}`
              },
              pubKeyCredParams: [
                { alg: -7, type: 'public-key' },
                { alg: -257, type: 'public-key' }
              ],
              authenticatorSelection: {
                authenticatorAttachment: 'platform',
                userVerification: 'required'
              },
              timeout: 60000,
              attestation: 'none'
            }
          };

          const credential = await navigator.credentials.create(createOptions);
          if (credential) {
            credentialData = {
              id: credential.id,
              rawId: bufferToBase64Url(credential.rawId),
              type: credential.type,
              deviceName
            };
            setLocalCredId(state.roomCode, credential.id);
          }
        }
      } catch (bioErr) {
        console.warn('开启时生物识别取消或失败:', bioErr);
        showToast('未能调起设备硬件锁，将仅使用密码开启保护');
      }
    }

    dom.btnSubmitEnableSecurity.disabled = true;
    try {
      const enableRes = await fetch(`/api/rooms/${state.roomCode}/security/enable`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          password: pwd,
          credential: credentialData
        })
      });

      const enableJson = await enableRes.json();
      if (enableJson.success) {
        setRoomToken(state.roomCode, enableJson.token);
        state.security = enableJson.security;
        updateSecurityBadgeUI();
        closeSecurityModal();
        showToast('🔒 空间保护已成功开启！跨设备凭密码进入');
      } else {
        showToast(enableJson.message || '开启保护失败');
      }
    } catch (err) {
      showToast('网络请求错误，开启保护失败');
    } finally {
      dom.btnSubmitEnableSecurity.disabled = false;
    }
  }

  /**
   * 为已解锁的空间追加注册当前新设备的 WebAuthn 凭据 (多设备锁)
   */
  async function registerCurrentDeviceBio() {
    if (!state.roomCode) return;

    if (!window.PublicKeyCredential || !navigator.credentials) {
      showToast('当前浏览器环境不支持设备密码器 (WebAuthn)');
      return;
    }

    showToast('正在调起设备指纹器/Face ID，请轻触...');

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
            { alg: -7, type: 'public-key' },
            { alg: -257, type: 'public-key' }
          ],
          authenticatorSelection: {
            authenticatorAttachment: 'platform',
            userVerification: 'required'
          },
          timeout: 60000,
          attestation: 'none'
        }
      };

      // 3. 调起系统指纹/面容注册
      const credential = await navigator.credentials.create(createOptions);
      if (!credential) throw new Error('未创建有效凭据');

      // 4. 提交给服务端保存追加
      const payload = {
        credential: {
          id: credential.id,
          rawId: bufferToBase64Url(credential.rawId),
          type: credential.type,
          deviceName
        }
      };

      const regRes = await apiRequest(`/api/rooms/${state.roomCode}/security/register-device`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload)
      });

      const regJson = await regRes.json();
      if (regJson.success) {
        setLocalCredId(state.roomCode, credential.id);
        state.security = regJson.security;
        updateSecurityBadgeUI();
        renderSecurityModalContent();
        showToast('🎉 当前设备已成功绑定生物锁！下次进入可指纹秒解');
      } else {
        showToast(regJson.message || '绑定失败');
      }
    } catch (err) {
      console.warn('绑定当前设备异常:', err);
      if (err.name === 'NotAllowedError') {
        showToast('已取消绑定操作');
      } else {
        showToast(err.message || '绑定设备失败');
      }
    }
  }

  /**
   * 提交修改空间访问密码
   */
  async function handleChangePassword(e) {
    e.preventDefault();
    if (!state.roomCode) return;

    const oldPassword = dom.pwdOldInput.value.trim();
    const newPassword = dom.pwdNewInput.value.trim();

    if (!newPassword || newPassword.length < 4) {
      showToast('新密码长度不能少于 4 位');
      dom.pwdNewInput.focus();
      return;
    }

    try {
      const res = await apiRequest(`/api/rooms/${state.roomCode}/security/change-password`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ oldPassword, newPassword })
      });
      const json = await res.json();
      if (json.success) {
        showToast('🎉 空间访问密码已更新！');
        dom.pwdOldInput.value = '';
        dom.pwdNewInput.value = '';
        dom.secViewChangePwd.style.display = 'none';
        dom.secViewEnabled.style.display = 'flex';
      } else {
        showToast(json.message || '修改密码失败');
      }
    } catch (e) {
      showToast('网络请求错误，修改密码失败');
    }
  }

  /**
   * 关闭设备密码器与空间安全保护
   */
  async function disableDeviceSecurity() {
    if (!state.roomCode) return;
    if (!confirm('确定要关闭该口令的安全保护吗？关闭后密码将被清除，任何知道 6 位口令的人都可直接进入。')) {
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
        clearLocalCredId(state.roomCode);
        updateSecurityBadgeUI();
        closeSecurityModal();
        showToast('已解除该口令的安全保护');
      } else {
        showToast(json.message || '解除保护失败');
      }
    } catch (e) {
      showToast('网络请求错误，操作失败');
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

  /* ==================== 文件与图片上传 (支持异步与 WebRTC P2P 实时直传) ==================== */

  function saveBlobAsFile(blob, filename) {
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = filename || 'download';
    document.body.appendChild(a);
    a.click();
    setTimeout(() => {
      document.body.removeChild(a);
      URL.revokeObjectURL(url);
    }, 2000);
  }

  async function handleFilesInput(fileList) {
    if (!fileList || fileList.length === 0) return;
    if (!state.roomCode) return;

    if (state.transferMode === 'p2p') {
      // 移动端从系统文件选择器返回后实时连接可能已断开：先确保连接可用，
      // 否则发送请求会被静默丢弃，接收端永远收不到确认弹窗
      const link = await ensureWsOpen();
      if (!link.ok) {
        showToast('⚠️ 与服务的实时连接尚未恢复，请稍后重试', 4500);
        return;
      }
      if (link.reconnected) {
        // 等待服务端推送最新的在线设备列表
        await new Promise((r) => setTimeout(r, 600));
      }
      const otherClients = state.onlineClients.filter((c) => c.clientId !== state.clientId);
      if (otherClients.length === 0) {
        showToast('⚠️ 当前空间暂无其他在线设备！实时直传需双方同时在线，请先使用另一设备进入同一口令，或切换为【异步传输】', 4500);
        return;
      }
      p2pManager.startTransfer(fileList[0]);
    } else if (state.serverInfo && state.serverInfo.asyncDirect) {
      // 异步传输：部署方启用了云端直传通道时由浏览器直传，对用户完全无感
      uploadFilesDirect(fileList);
    } else {
      uploadFiles(fileList);
    }
  }

  // 通过 XHR PUT 把文件传到后端签发的预签名地址 (带真实上传进度)
  function putFileToStorage(uploadUrl, file, contentType) {
    return new Promise((resolve, reject) => {
      const xhr = new XMLHttpRequest();
      xhr.open('PUT', uploadUrl, true);
      // Content-Type 必须与后端签名时一致
      xhr.setRequestHeader('Content-Type', contentType);

      xhr.upload.onprogress = (e) => {
        if (!e.lengthComputable) return;
        const percent = Math.round((e.loaded / e.total) * 100);
        dom.progressBarFill.style.width = `${percent}%`;
        dom.uploadPercent.textContent = `${percent}%`;
      };
      xhr.onload = () => {
        if (xhr.status >= 200 && xhr.status < 300) {
          resolve();
        } else {
          reject(new Error(`存储端返回 ${xhr.status}，请部署人员检查存储桶权限与密钥配置`));
        }
      };
      xhr.onerror = () => reject(new Error('上传请求失败，请检查网络；部署人员请确认存储桶已配置跨域 (CORS)'));
      xhr.send(file);
    });
  }

  // 异步传输 (浏览器直传通道)：存储路径与文件名完全由后端决定，前端只负责上传
  async function uploadFilesDirect(fileList) {
    if (!fileList || fileList.length === 0) return;
    if (!state.roomCode) return;

    dom.uploadProgressBox.style.display = 'block';
    let successCount = 0;

    for (let idx = 0; idx < fileList.length; idx++) {
      const file = fileList[idx];
      const prefix = fileList.length > 1 ? `[${idx + 1}/${fileList.length}] ` : '';
      dom.uploadFilename.textContent = `${prefix}正在上传: ${file.name}`;
      dom.uploadPercent.textContent = '0%';
      dom.progressBarFill.style.width = '0%';

      try {
        // 1. 向后端申请上传地址 (后端生成随机文件名与存储路径)
        const mimeType = file.type || 'application/octet-stream';
        const prepRes = await apiRequest(`/api/rooms/${state.roomCode}/oss/prepare-upload`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ originalName: file.name, mimeType })
        });
        const prep = await prepRes.json();
        if (!prep.success || !prep.uploadUrl || !prep.ossKey) {
          throw new Error(prep.message || '获取上传地址失败');
        }

        // 2. 上传文件
        await putFileToStorage(prep.uploadUrl, file, prep.contentType || mimeType);

        // 3. 上传成功后登记文件记录 (保留原始文件名)，由后端广播给房间内其他设备
        const saveRes = await apiRequest(`/api/rooms/${state.roomCode}/oss-item`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            originalName: file.name,
            ossKey: prep.ossKey,
            size: file.size,
            mimeType
          })
        });
        const saved = await saveRes.json();
        if (!saved.success) {
          throw new Error(saved.message || '登记文件记录失败');
        }
        if (saved.item && !state.items.some((i) => i.id === saved.item.id)) {
          state.items.unshift(saved.item);
          renderItems();
        }
        successCount++;
      } catch (err) {
        // 详细原因写入控制台/系统日志供部署人员排查，界面只给用户简洁提示
        console.error('文件上传失败:', err);
        showToast(`文件「${file.name}」上传失败，请稍后重试`, 4500);
      }
    }

    dom.uploadProgressBox.style.display = 'none';
    dom.fileInput.value = '';
    if (successCount > 0) {
      showToast(`🎉 已上传 ${successCount} 个文件`);
    }
  }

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

  /* ==================== WebRTC P2P 实时直传与自动降级中继管理器 ==================== */

  const RTC_CONFIG = {
    iceServers: [
      { urls: 'stun:stun.l.google.com:19302' },
      { urls: 'stun:stun1.l.google.com:19302' },
      { urls: 'stun:stun.cloudflare.com:3478' }
    ]
  };
  const P2P_CHUNK_SIZE = 64 * 1024; // 64KB 切片

  const p2pManager = {
    pc: null,
    dataChannel: null,
    fallbackTimer: null,
    isCancelled: false,

    // 发送方：发起实时直传
    startTransfer(file) {
      if (!file) return;
      const fileId = `p2p_${Date.now()}_${Math.random().toString(36).substring(2, 6)}`;
      
      p2pManager.isCancelled = false;
      state.activeP2P = {
        role: 'sender',
        fileId,
        file,
        fileName: file.name,
        fileSize: file.size,
        fileType: file.type || 'application/octet-stream',
        sentBytes: 0,
        startTime: Date.now(),
        mode: 'p2p'
      };

      // 展现 P2P 进度条面板
      dom.p2pTransferPanel.style.display = 'block';
      dom.p2pPanelFilename.textContent = file.name;
      dom.p2pPanelChannel.textContent = '⏳ 等待接收方确认接收...';
      dom.p2pProgressFill.style.width = '0%';
      dom.p2pPanelPercent.textContent = '0%';
      dom.p2pPanelStats.textContent = `0 B / ${formatFileSize(file.size)}`;

      // 向房间在线设备广播发送请求 (发送失败必须明确告知，不能假装已发出)
      const sent = p2pManager.sendWs({
        type: 'p2p_request',
        fileId,
        fileName: file.name,
        fileSize: file.size,
        fileType: file.type || 'application/octet-stream',
        senderId: state.clientId,
        senderDevice: state.deviceName
      });

      if (!sent) {
        p2pManager.cleanup();
        showToast('⚠️ 发送请求失败：实时连接已断开，请稍后重试', 4500);
        return;
      }

      showToast(`已向房间在线设备发起直传请求: ${file.name}`);
    },

    // 发送方：处理接收方的答复
    async handleResponse(data) {
      if (!state.activeP2P || state.activeP2P.fileId !== data.fileId || state.activeP2P.role !== 'sender') {
        return;
      }

      if (!data.accepted) {
        showToast(`对方拒绝或取消了文件接收: ${data.reason || '已取消'}`);
        p2pManager.cleanup();
        return;
      }

      state.activeP2P.targetId = data.responderId;
      state.activeP2P.targetDevice = data.responderDevice;
      dom.p2pPanelChannel.textContent = `⚡ 对方已同意，正在建立 P2P 直连 (${data.responderDevice})...`;

      // 建立 WebRTC RTCPeerConnection
      try {
        p2pManager.pc = new RTCPeerConnection(RTC_CONFIG);

        p2pManager.pc.onicecandidate = (event) => {
          if (event.candidate) {
            p2pManager.sendWs({
              type: 'p2p_signal',
              targetId: state.activeP2P.targetId,
              fileId: state.activeP2P.fileId,
              signal: { type: 'candidate', data: event.candidate }
            });
          }
        };

        p2pManager.dataChannel = p2pManager.pc.createDataChannel('wecopy_p2p', { ordered: true });
        p2pManager.dataChannel.binaryType = 'arraybuffer';

        let channelOpened = false;

        p2pManager.dataChannel.onopen = () => {
          channelOpened = true;
          clearTimeout(p2pManager.fallbackTimer);
          dom.p2pPanelChannel.textContent = `⚡ P2P 直连传输中 (${state.activeP2P.targetDevice})`;
          p2pManager.sendChunksViaDataChannel();
        };

        p2pManager.dataChannel.onerror = (err) => {
          console.warn('DataChannel 出错:', err);
        };

        // 启动 5 秒降级检测：若由于 NAT 穿透受限导致 WebRTC 直连未在 5 秒内打开，自动切换为 WebSocket 流式中继
        p2pManager.fallbackTimer = setTimeout(() => {
          if (!channelOpened && state.activeP2P && !p2pManager.isCancelled) {
            console.log('WebRTC 握手超时，自动降级为 WebSocket 实时中继传输');
            state.activeP2P.mode = 'relay';
            dom.p2pPanelChannel.textContent = `🔄 直连受限，已自动切换为中继传输 (${state.activeP2P.targetDevice})`;
            p2pManager.sendChunksViaWebSocketRelay();
          }
        }, 5000);

        // 创建 Offer
        const offer = await p2pManager.pc.createOffer();
        await p2pManager.pc.setLocalDescription(offer);

        p2pManager.sendWs({
          type: 'p2p_signal',
          targetId: state.activeP2P.targetId,
          fileId: state.activeP2P.fileId,
          signal: { type: 'offer', data: offer }
        });
      } catch (err) {
        console.warn('WebRTC 初始化异常，降级 WebSocket 中继:', err);
        state.activeP2P.mode = 'relay';
        dom.p2pPanelChannel.textContent = `🔄 直连受限，已自动切换为中继传输 (${state.activeP2P.targetDevice})`;
        p2pManager.sendChunksViaWebSocketRelay();
      }
    },

    // 接收方：收到来自发送方的请求
    handleIncomingRequest(data) {
      state.pendingIncomingP2P = data;
      dom.p2pIncomingFilename.textContent = data.fileName;
      dom.p2pIncomingMeta.textContent = `大小: ${formatFileSize(data.fileSize)} · 发送端: ${data.senderDevice || '在线终端'}`;
      dom.modalP2pIncoming.style.display = 'flex';
    },

    // 接收方：点击确认接收
    acceptIncoming() {
      if (!state.pendingIncomingP2P) return;
      const req = state.pendingIncomingP2P;
      dom.modalP2pIncoming.style.display = 'none';

      p2pManager.isCancelled = false;
      state.activeP2P = {
        role: 'receiver',
        fileId: req.fileId,
        fileName: req.fileName,
        fileSize: req.fileSize,
        fileType: req.fileType,
        senderId: req.senderId,
        senderDevice: req.senderDevice,
        receivedChunks: [],
        receivedBytes: 0,
        startTime: Date.now(),
        mode: 'p2p'
      };

      // 展现 P2P 进度面板
      dom.p2pTransferPanel.style.display = 'block';
      dom.p2pPanelFilename.textContent = req.fileName;
      dom.p2pPanelChannel.textContent = `⚡ 正在与「${req.senderDevice}」建立直连接收...`;
      dom.p2pProgressFill.style.width = '0%';
      dom.p2pPanelPercent.textContent = '0%';
      dom.p2pPanelStats.textContent = `0 B / ${formatFileSize(req.fileSize)}`;

      // 发送确认答复
      p2pManager.sendWs({
        type: 'p2p_response',
        targetId: req.senderId,
        fileId: req.fileId,
        accepted: true,
        responderId: state.clientId,
        responderDevice: state.deviceName
      });
    },

    // 接收方：点击拒绝
    rejectIncoming() {
      if (!state.pendingIncomingP2P) return;
      const req = state.pendingIncomingP2P;
      dom.modalP2pIncoming.style.display = 'none';

      p2pManager.sendWs({
        type: 'p2p_response',
        targetId: req.senderId,
        fileId: req.fileId,
        accepted: false,
        reason: '接收端用户取消',
        responderId: state.clientId,
        responderDevice: state.deviceName
      });
      state.pendingIncomingP2P = null;
    },

    // 处理 P2P 握手信令 (Offer / Answer / Candidate)
    async handleSignal(data) {
      if (!state.activeP2P || state.activeP2P.fileId !== data.fileId) return;

      const { signal } = data;
      if (!signal) return;

      try {
        if (signal.type === 'offer' && state.activeP2P.role === 'receiver') {
          p2pManager.pc = new RTCPeerConnection(RTC_CONFIG);

          p2pManager.pc.onicecandidate = (event) => {
            if (event.candidate) {
              p2pManager.sendWs({
                type: 'p2p_signal',
                targetId: state.activeP2P.senderId,
                fileId: state.activeP2P.fileId,
                signal: { type: 'candidate', data: event.candidate }
              });
            }
          };

          p2pManager.pc.ondatachannel = (event) => {
            p2pManager.dataChannel = event.channel;
            p2pManager.dataChannel.binaryType = 'arraybuffer';
            dom.p2pPanelChannel.textContent = `⚡ P2P 直连接收中 (${state.activeP2P.senderDevice})`;

            p2pManager.dataChannel.onmessage = (e) => {
              p2pManager.receiveChunk(e.data);
            };
          };

          await p2pManager.pc.setRemoteDescription(new RTCSessionDescription(signal.data));
          const answer = await p2pManager.pc.createAnswer();
          await p2pManager.pc.setLocalDescription(answer);

          p2pManager.sendWs({
            type: 'p2p_signal',
            targetId: state.activeP2P.senderId,
            fileId: state.activeP2P.fileId,
            signal: { type: 'answer', data: answer }
          });

        } else if (signal.type === 'answer' && state.activeP2P.role === 'sender') {
          if (p2pManager.pc) {
            await p2pManager.pc.setRemoteDescription(new RTCSessionDescription(signal.data));
          }
        } else if (signal.type === 'candidate') {
          if (p2pManager.pc && signal.data) {
            await p2pManager.pc.addIceCandidate(new RTCIceCandidate(signal.data));
          }
        }
      } catch (sigErr) {
        console.warn('处理信令异常:', sigErr);
      }
    },

    // 发送方：通过 WebRTC DataChannel 流式分片发送（带背压控制）
    async sendChunksViaDataChannel() {
      if (!state.activeP2P || !p2pManager.dataChannel) return;
      const { file } = state.activeP2P;
      const totalBytes = file.size;
      let offset = 0;

      // 设置背压阈值 (256KB)
      p2pManager.dataChannel.bufferedAmountLowThreshold = 256 * 1024;

      while (offset < totalBytes && !p2pManager.isCancelled) {
        if (p2pManager.dataChannel.readyState !== 'open') {
          console.warn('DataChannel 意外断开，切换为 WebSocket 中继');
          state.activeP2P.mode = 'relay';
          p2pManager.sendChunksViaWebSocketRelay(offset);
          return;
        }

        // 背压等待
        if (p2pManager.dataChannel.bufferedAmount > 256 * 1024) {
          await new Promise((resolve) => {
            p2pManager.dataChannel.onbufferedamountlow = () => {
              p2pManager.dataChannel.onbufferedamountlow = null;
              resolve();
            };
          });
        }

        const slice = file.slice(offset, offset + P2P_CHUNK_SIZE);
        const buffer = await slice.arrayBuffer();
        p2pManager.dataChannel.send(buffer);

        offset += buffer.byteLength;
        state.activeP2P.sentBytes = offset;
        p2pManager.updateProgress(offset, totalBytes);
      }

      if (!p2pManager.isCancelled) {
        p2pManager.finishSender();
      }
    },

    // 发送方：通过 WebSocket 流式中继降级发送（内存直转，不写入服务器磁盘）
    async sendChunksViaWebSocketRelay(startOffset = 0) {
      if (!state.activeP2P) return;
      const { file } = state.activeP2P;
      const totalBytes = file.size;
      let offset = startOffset;
      const totalChunks = Math.ceil(totalBytes / P2P_CHUNK_SIZE) || 1;
      let chunkIndex = Math.floor(offset / P2P_CHUNK_SIZE);

      while (offset < totalBytes && !p2pManager.isCancelled) {
        const slice = file.slice(offset, offset + P2P_CHUNK_SIZE);
        const buffer = await slice.arrayBuffer();
        const chunkBase64 = p2pManager.arrayBufferToBase64(buffer);

        offset += buffer.byteLength;
        chunkIndex++;

        p2pManager.sendWs({
          type: 'p2p_relay_chunk',
          targetId: state.activeP2P.targetId,
          fileId: state.activeP2P.fileId,
          chunkIndex,
          totalChunks,
          chunkData: chunkBase64,
          isLast: offset >= totalBytes
        });

        state.activeP2P.sentBytes = offset;
        p2pManager.updateProgress(offset, totalBytes);

        // 避免单线程阻塞，交替休眠 8ms
        await new Promise((r) => setTimeout(r, 8));
      }

      if (!p2pManager.isCancelled) {
        p2pManager.finishSender();
      }
    },

    // 接收方：接收分片追加并更新进度
    receiveChunk(arrayBuffer) {
      if (!state.activeP2P || state.activeP2P.role !== 'receiver') return;
      state.activeP2P.receivedChunks.push(arrayBuffer);
      state.activeP2P.receivedBytes += arrayBuffer.byteLength;

      p2pManager.updateProgress(state.activeP2P.receivedBytes, state.activeP2P.fileSize);

      if (state.activeP2P.receivedBytes >= state.activeP2P.fileSize) {
        p2pManager.finishReceiver();
      }
    },

    // 接收方：接收降级 WebSocket 中继分片
    handleRelayChunk(data) {
      if (!state.activeP2P || state.activeP2P.fileId !== data.fileId || state.activeP2P.role !== 'receiver') {
        return;
      }
      state.activeP2P.mode = 'relay';
      dom.p2pPanelChannel.textContent = `🔄 正在通过中继接收 (${state.activeP2P.senderDevice})`;

      const arrayBuffer = p2pManager.base64ToArrayBuffer(data.chunkData);
      p2pManager.receiveChunk(arrayBuffer);
    },

    // 发送完成收尾
    finishSender() {
      const duration = Date.now() - state.activeP2P.startTime;
      showToast(`🎉 实时直传已发送完成！耗时 ${(duration / 1000).toFixed(1)}s`);
      
      // 上报传输审计日志至服务器
      p2pManager.sendWs({
        type: 'p2p_log',
        fileName: state.activeP2P.fileName,
        fileSize: state.activeP2P.fileSize,
        fileType: state.activeP2P.fileType,
        senderDevice: state.deviceName,
        receiverDevice: state.activeP2P.targetDevice || '远程设备',
        transferMode: state.activeP2P.mode,
        durationMs: duration
      });

      setTimeout(() => {
        p2pManager.cleanup();
      }, 1500);
    },

    // 接收完成收尾与保存下载
    finishReceiver() {
      const { receivedChunks, fileName, fileType, startTime, mode } = state.activeP2P;
      const duration = Date.now() - startTime;

      const blob = new Blob(receivedChunks, { type: fileType || 'application/octet-stream' });
      saveBlobAsFile(blob, fileName);

      showToast(`🎉 文件直传接收完成，已自动保存！耗时 ${(duration / 1000).toFixed(1)}s`);

      setTimeout(() => {
        p2pManager.cleanup();
      }, 1500);
    },

    // 实时更新传输进度与速度面板
    updateProgress(current, total) {
      const percent = Math.min(100, Math.round((current / (total || 1)) * 100));
      dom.p2pProgressFill.style.width = `${percent}%`;
      dom.p2pPanelPercent.textContent = `${percent}%`;

      const elapsedSec = Math.max(0.1, (Date.now() - state.activeP2P.startTime) / 1000);
      const speed = current / elapsedSec;
      dom.p2pPanelStats.textContent = `${formatFileSize(current)} / ${formatFileSize(total)} (${formatFileSize(speed)}/s)`;
    },

    // 取消传输
    cancel() {
      p2pManager.isCancelled = true;
      showToast('已取消实时直传');
      p2pManager.cleanup();
    },

    // 资源清理
    cleanup() {
      clearTimeout(p2pManager.fallbackTimer);
      if (p2pManager.dataChannel) {
        try { p2pManager.dataChannel.close(); } catch (e) {}
        p2pManager.dataChannel = null;
      }
      if (p2pManager.pc) {
        try { p2pManager.pc.close(); } catch (e) {}
        p2pManager.pc = null;
      }
      state.activeP2P = null;
      state.pendingIncomingP2P = null;
      dom.p2pTransferPanel.style.display = 'none';
      dom.fileInput.value = '';
    },

    // 发送 WebSocket 消息包装
    sendWs(payload) {
      if (state.ws && state.ws.readyState === WebSocket.OPEN) {
        try {
          state.ws.send(JSON.stringify(payload));
          return true;
        } catch (e) {
          console.warn('WebSocket 发送失败:', e);
        }
      }
      return false;
    },

    // 二进制与 Base64 互转辅助
    arrayBufferToBase64(buffer) {
      let binary = '';
      const bytes = new Uint8Array(buffer);
      for (let i = 0; i < bytes.byteLength; i++) {
        binary += String.fromCharCode(bytes[i]);
      }
      return btoa(binary);
    },

    base64ToArrayBuffer(base64) {
      const binaryString = atob(base64);
      const bytes = new Uint8Array(binaryString.length);
      for (let i = 0; i < binaryString.length; i++) {
        bytes[i] = binaryString.charCodeAt(i);
      }
      return bytes.buffer;
    }
  };

  /* ==================== WebSocket 实时同步与信令通道 ==================== */

  /**
   * 建立 WebSocket 连接
   * - 已有同一口令的连接且处于 连接中/已连接 时直接复用，不重复建立
   * - 每个 socket 的回调只处理「自己」的事件，替换下来的旧连接不会再触发重连
   *   (否则旧连接 onclose 会再次触发重连，形成每 3 秒断开重连的死循环，
   *    导致在线设备状态不停地闪烁，信令也可能恰好丢在断线空档里)
   */
  function connectWebSocket(force = false) {
    if (!state.roomCode) return;

    const cur = state.ws;
    if (
      cur && !force && state.wsRoom === state.roomCode &&
      (cur.readyState === WebSocket.OPEN || cur.readyState === WebSocket.CONNECTING)
    ) {
      return;
    }

    clearTimeout(state.wsReconnectTimer);
    clearInterval(state.wsHeartbeatTimer);
    if (cur) {
      cur.onopen = cur.onmessage = cur.onclose = cur.onerror = null;
      try { cur.close(); } catch (e) {}
    }

    const protocol = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
    const wsUrl = `${protocol}//${window.location.host}?code=${state.roomCode}&clientId=${encodeURIComponent(state.clientId)}&deviceName=${encodeURIComponent(state.deviceName)}`;

    const ws = new WebSocket(wsUrl);
    state.ws = ws;
    state.wsRoom = state.roomCode;

    ws.onopen = () => {
      if (state.ws !== ws) return;
      dom.statusIndicator.classList.remove('offline');
      dom.statusText.textContent = '实时在线';

      // 向服务端上报本机客户端标识与设备名
      p2pManager.sendWs({
        type: 'client_init',
        clientId: state.clientId,
        deviceName: state.deviceName
      });

      // 启动应用层保活心跳 (每 12 秒)，防止 NAT 超时或断线假死
      clearInterval(state.wsHeartbeatTimer);
      state.wsHeartbeatTimer = setInterval(() => {
        if (state.ws === ws && ws.readyState === WebSocket.OPEN) {
          try {
            ws.send(JSON.stringify({ type: 'ping' }));
          } catch (e) {}
        }
      }, 12000);
    };

    ws.onmessage = (event) => {
      if (state.ws !== ws) return;
      try {
        const msg = JSON.parse(event.data);
        handleWsMessage(msg);
      } catch (err) {
        console.warn('WS message parse error:', err);
      }
    };

    ws.onclose = () => {
      if (state.ws !== ws) return;
      clearInterval(state.wsHeartbeatTimer);
      dom.statusIndicator.classList.add('offline');
      dom.statusText.textContent = '重连中...';
      clearTimeout(state.wsReconnectTimer);
      state.wsReconnectTimer = setTimeout(() => {
        if (state.roomCode) {
          connectWebSocket();
        }
      }, 3000);
    };

    ws.onerror = () => {
      if (state.ws !== ws) return;
      dom.statusIndicator.classList.add('offline');
      dom.statusText.textContent = '连接异常';
    };
  }

  /**
   * 确保 WebSocket 处于已连接状态 (移动端从系统文件选择器返回后，连接可能已被系统回收)
   * @returns {Promise<{ok: boolean, reconnected: boolean}>}
   */
  function ensureWsOpen(timeoutMs = 6000) {
    return new Promise((resolve) => {
      if (state.ws && state.ws.readyState === WebSocket.OPEN) {
        return resolve({ ok: true, reconnected: false });
      }
      connectWebSocket();
      const start = Date.now();
      const timer = setInterval(() => {
        if (state.ws && state.ws.readyState === WebSocket.OPEN) {
          clearInterval(timer);
          resolve({ ok: true, reconnected: true });
        } else if (Date.now() - start > timeoutMs) {
          clearInterval(timer);
          resolve({ ok: false, reconnected: true });
        }
      }, 100);
    });
  }

  // 页面关闭或切走时，主动告知服务端设备离线并断开
  function notifyDeviceLeave() {
    if (state.ws && state.ws.readyState === WebSocket.OPEN) {
      try {
        state.ws.send(JSON.stringify({
          type: 'client_leave',
          clientId: state.clientId
        }));
        state.ws.close(1000, 'Page leave');
      } catch (e) {}
    }
  }

  window.addEventListener('beforeunload', notifyDeviceLeave);
  window.addEventListener('pagehide', (e) => {
    // 进入 bfcache (persisted) 的页面之后还会被恢复，此时不主动下线，由 pageshow 恢复连接
    if (!e.persisted) notifyDeviceLeave();
  });
  window.addEventListener('pageshow', (e) => {
    if (e.persisted && state.roomCode) connectWebSocket(true);
  });

  // 移动端前后台切换 / 锁屏唤醒快速保活
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible' && state.roomCode) {
      if (!state.ws || state.ws.readyState > WebSocket.OPEN) {
        console.log('[设备唤醒] 页面切回前台，正在恢复实时连接...');
        connectWebSocket();
      } else if (state.ws.readyState === WebSocket.OPEN) {
        try {
          state.ws.send(JSON.stringify({ type: 'ping' }));
        } catch (e) {}
      }
    }
  });

  window.addEventListener('online', () => {
    if (state.roomCode && (!state.ws || state.ws.readyState > WebSocket.OPEN)) {
      console.log('[网络恢复] 检测到网络已连接，正在重建实时连接...');
      connectWebSocket();
    }
  });

  function handleWsMessage(msg) {
    if (!msg || typeof msg !== 'object') return;
    const type = msg.type;
    const data = msg.data || msg;

    // 1. 内容变动广播
    if (type === 'item_created' || type === 'item:created') {
      const item = msg.data?.item || msg.item || msg.data || msg;
      if (item && item.id && !state.items.some((i) => i.id === item.id)) {
        state.items.unshift(item);
        renderItems();
        if (item.type === 'p2p_log') {
          showToast(`⚡ 实时直传完成记录已同步: ${item.file?.originalName || '文件'}`);
        } else {
          showToast(`收到新的${item.type === 'text' ? '文字' : item.type === 'image' ? '图片' : '文件'}`);
        }
      }
    } else if (type === 'item_updated' || type === 'item:updated') {
      const item = msg.data?.item || msg.item || msg.data || msg;
      if (item && item.id) {
        const idx = state.items.findIndex((i) => i.id === item.id);
        if (idx !== -1) {
          state.items[idx] = item;
          renderItems();
        }
      }
    } else if (type === 'item_deleted' || type === 'item:deleted') {
      const itemId = msg.data?.id || msg.id;
      if (itemId) {
        state.items = state.items.filter((i) => i.id !== itemId);
        renderItems();
      }
    } else if (type === 'items_cleared' || type === 'items:cleared') {
      state.items = [];
      renderItems();
      showToast('房间内容已被清空');
    } 
    // 2. 在线终端统计与感知
    else if (type === 'online_count') {
      const count = Number(msg.count ?? data?.count) || 1;
      const clients = msg.clients || data?.clients || [];
      const changed = JSON.stringify(clients.map((c) => c.clientId).sort()) !==
        JSON.stringify((state.onlineClients || []).map((c) => c.clientId).sort());
      state.onlineCount = count;
      state.onlineClients = clients;
      dom.statusText.textContent = `${state.onlineCount} 台设备在线`;
      updateP2POnlineUI();
      if (changed) console.log(`[在线感知] 空间设备变化: 共 ${count} 台在线`, clients);
    } 
    // 3. 安全策略同步
    else if (type === 'security_updated') {
      refreshRoomSecurityStatus();
    }
    // 4. P2P 实时传输信令分发
    else if (type === 'p2p_request') {
      const payload = { ...msg, ...(msg.data && typeof msg.data === 'object' ? msg.data : {}) };
      p2pManager.handleIncomingRequest(payload);
    } else if (type === 'p2p_response') {
      const payload = { ...msg, ...(msg.data && typeof msg.data === 'object' ? msg.data : {}) };
      p2pManager.handleResponse(payload);
    } else if (type === 'p2p_signal') {
      const payload = { ...msg, ...(msg.data && typeof msg.data === 'object' ? msg.data : {}) };
      p2pManager.handleSignal(payload);
    } else if (type === 'p2p_relay_chunk') {
      const payload = { ...msg, ...(msg.data && typeof msg.data === 'object' ? msg.data : {}) };
      p2pManager.handleRelayChunk(payload);
    }
  }

  function updateP2POnlineUI() {
    if (!dom.p2pOnlineStatusBar) return;
    if (state.transferMode !== 'p2p') {
      dom.p2pOnlineStatusBar.style.display = 'none';
      return;
    }

    dom.p2pOnlineStatusBar.style.display = 'flex';
    const otherClients = state.onlineClients.filter((c) => c.clientId !== state.clientId);

    if (otherClients.length > 0) {
      dom.p2pOnlineStatusBar.classList.remove('warning');
      const names = otherClients.map((c) => c.deviceName || '终端').join('、');
      dom.p2pStatusText.textContent = `🟢 当前 ${otherClients.length} 台其他设备就绪 (${names})`;
    } else {
      dom.p2pOnlineStatusBar.classList.add('warning');
      dom.p2pStatusText.textContent = '⚠️ 当前仅本设备在线，实时直传需双方在线，建议使用【异步传输】或让另一端进入该口令';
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
      if (state.filter !== 'all') {
        if (state.filter === 'file') {
          if (item.type !== 'file' && item.type !== 'p2p_log') return false;
        } else if (item.type !== state.filter) {
          return false;
        }
      }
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

    if (item.type === 'p2p_log') {
      const fileName = item.file?.originalName || '直传文件';
      const fileSize = formatFileSize(item.file?.size || 0);
      const sender = item.file?.senderDevice || '发送端';
      const receiver = item.file?.receiverDevice || '接收端';
      const isRelay = item.file?.transferMode === 'relay';
      const modeText = isRelay ? '中继传输' : 'P2P 直连';
      const icon = getFileIcon(fileName);

      return `
        <div class="item-card p2p-log-card" data-id="${item.id}" data-type="p2p_log">
          <div class="card-header">
            <span class="p2p-log-badge">⚡ 实时直传已完成 (${modeText})</span>
            <div class="card-actions">
              <span class="card-time">${timeText}</span>
              <button class="btn btn-danger-ghost btn-xs btn-delete-item" title="删除记录">🗑️</button>
            </div>
          </div>
          <div class="p2p-log-body">
            <div class="file-icon-box">${icon}</div>
            <div class="p2p-log-details">
              <div class="p2p-log-filename" title="${escapeHtml(fileName)}">${escapeHtml(fileName)}</div>
              <div class="p2p-log-desc">大小: ${fileSize} · 由「${escapeHtml(sender)}」直传至「${escapeHtml(receiver)}」· 零服务端存储</div>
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
    
    // 默认使用用户当前访问的地址 (公网域名、反向代理等均适用)；
    // 仅当在本机用 localhost 打开时，服务端才会返回局域网地址，用于生成手机可扫的二维码
    let baseUrl = window.location.origin;
    const info = state.serverInfo || {};
    if (window.location.protocol === 'https:' && info.lanHttpsOrigin) {
      baseUrl = info.lanHttpsOrigin;
    } else if (info.lanOrigin) {
      baseUrl = info.lanOrigin;
    }
    const fullRoomUrl = `${baseUrl}/?code=${state.roomCode}`;

    dom.qrUrlText.textContent = fullRoomUrl;
    dom.qrImage.src = `/api/qrcode?text=${encodeURIComponent(fullRoomUrl)}`;
    dom.modalQr.style.display = 'flex';
  }

  function closeQrModal() {
    dom.modalQr.style.display = 'none';
  }

  /* ==================== 获取服务公开信息 ==================== */

  async function fetchServerInfo() {
    try {
      const res = await fetch('/api/info');
      const data = await res.json();
      if (data.success) {
        state.serverInfo = data;
      }
    } catch (e) {
      console.warn('获取服务信息失败:', e);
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
        handleFilesInput(files);
        showToast('检测到截图/文件，准备传输...');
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
        handleFilesInput(files);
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

    // 指纹卡片与密码卡片按钮事件
    if (dom.btnTriggerBio) {
      dom.btnTriggerBio.addEventListener('click', () => {
        if (state.pendingCodeForAuth) {
          triggerBiometricUnlock(state.pendingCodeForAuth);
        }
      });
    }

    if (dom.btnCancelBio) {
      dom.btnCancelBio.addEventListener('click', () => {
        state.pendingCodeForAuth = null;
        hideAuthCards();
      });
    }

    if (dom.btnSwitchToPassword) {
      dom.btnSwitchToPassword.addEventListener('click', () => {
        if (state.pendingCodeForAuth) {
          showPasswordUnlockCard(state.pendingCodeForAuth);
        }
      });
    }

    if (dom.passwordAuthForm) {
      dom.passwordAuthForm.addEventListener('submit', submitPasswordUnlock);
    }

    if (dom.btnSwitchToBio) {
      dom.btnSwitchToBio.addEventListener('click', () => {
        if (state.pendingCodeForAuth) {
          showBiometricUnlockCard(state.pendingCodeForAuth);
        }
      });
    }

    if (dom.btnCancelPwdAuth) {
      dom.btnCancelPwdAuth.addEventListener('click', () => {
        state.pendingCodeForAuth = null;
        hideAuthCards();
      });
    }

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

    // 空间安全弹窗与操作
    dom.btnSecurityToggle.addEventListener('click', openSecurityModal);
    dom.btnCloseSecurity.addEventListener('click', closeSecurityModal);

    if (dom.formSetupSecurity) {
      dom.formSetupSecurity.addEventListener('submit', handleSetupSecurity);
    }

    if (dom.btnDisableSecurity) {
      dom.btnDisableSecurity.addEventListener('click', disableDeviceSecurity);
    }

    if (dom.btnOpenChangePwd) {
      dom.btnOpenChangePwd.addEventListener('click', () => {
        dom.secViewEnabled.style.display = 'none';
        dom.secViewChangePwd.style.display = 'flex';
        dom.pwdOldInput.value = '';
        dom.pwdNewInput.value = '';
        dom.pwdOldInput.focus();
      });
    }

    if (dom.btnCancelChangePwd) {
      dom.btnCancelChangePwd.addEventListener('click', () => {
        dom.secViewChangePwd.style.display = 'none';
        dom.secViewEnabled.style.display = 'flex';
      });
    }

    if (dom.formChangePassword) {
      dom.formChangePassword.addEventListener('submit', handleChangePassword);
    }

    // 扫码弹窗
    if (dom.btnShowQr) dom.btnShowQr.addEventListener('click', openQrModal);
    if (dom.btnCloseQr) dom.btnCloseQr.addEventListener('click', closeQrModal);
    if (dom.btnCopyUrl) {
      dom.btnCopyUrl.addEventListener('click', () => {
        copyToClipboard(dom.qrUrlText?.textContent || '', '完整房间链接已复制');
      });
    }

    // 标签切换 (发文字 / 传文件)
    if (dom.tabBtnText) {
      dom.tabBtnText.addEventListener('click', () => {
        dom.tabBtnText.classList.add('active');
        if (dom.tabBtnUpload) dom.tabBtnUpload.classList.remove('active');
        if (dom.paneText) dom.paneText.classList.add('active');
        if (dom.paneUpload) dom.paneUpload.classList.remove('active');
      });
    }

    if (dom.tabBtnUpload) {
      dom.tabBtnUpload.addEventListener('click', () => {
        dom.tabBtnUpload.classList.add('active');
        if (dom.tabBtnText) dom.tabBtnText.classList.remove('active');
        if (dom.paneUpload) dom.paneUpload.classList.add('active');
        if (dom.paneText) dom.paneText.classList.remove('active');
      });
    }

    // 文字输入监听
    if (dom.textInput) {
      dom.textInput.addEventListener('input', () => {
        if (dom.charCount) dom.charCount.textContent = `${dom.textInput.value.length} 字`;
      });

      dom.textInput.addEventListener('keydown', (e) => {
        if ((e.ctrlKey || e.metaKey) && e.key === 'Enter') {
          e.preventDefault();
          sendText();
        }
      });
    }

    if (dom.btnClearText) {
      dom.btnClearText.addEventListener('click', () => {
        if (dom.textInput) dom.textInput.value = '';
        if (dom.charCount) dom.charCount.textContent = '0 字';
      });
    }

    if (dom.btnSendText) dom.btnSendText.addEventListener('click', sendText);

    // 文件选择
    if (dom.btnSelectImages) {
      dom.btnSelectImages.addEventListener('click', () => {
        if (dom.fileInput) {
          dom.fileInput.accept = 'image/*';
          dom.fileInput.click();
        }
      });
    }

    if (dom.btnSelectFiles) {
      dom.btnSelectFiles.addEventListener('click', () => {
        if (dom.fileInput) {
          // 明确声明接受任意类型，避免部分移动端浏览器只弹出相机/相册选择器
          dom.fileInput.accept = '*/*';
          dom.fileInput.click();
        }
      });
    }

    if (dom.fileInput) {
      dom.fileInput.addEventListener('change', (e) => {
        if (e.target.files && e.target.files.length > 0) {
          handleFilesInput(e.target.files);
        }
      });
    }

    // 传输模式切换 (异步传输 / 实时直传)
    if (dom.labelModeAsync) {
      dom.labelModeAsync.addEventListener('click', () => {
        state.transferMode = 'async';
        dom.labelModeAsync.classList.add('active');
        if (dom.labelModeP2p) dom.labelModeP2p.classList.remove('active');
        if (dom.p2pOnlineStatusBar) dom.p2pOnlineStatusBar.style.display = 'none';
        if (dom.dropzoneTitle) dom.dropzoneTitle.textContent = '点击或拖拽图片、文件到这里上传';
        if (dom.dropzoneTip) dom.dropzoneTip.textContent = '支持各类照片、视频、PDF、文档等任意文件；也可在屏幕直接按 Ctrl+V 粘贴截图发送';
      });
    }

    if (dom.labelModeP2p) {
      dom.labelModeP2p.addEventListener('click', () => {
        state.transferMode = 'p2p';
        dom.labelModeP2p.classList.add('active');
        if (dom.labelModeAsync) dom.labelModeAsync.classList.remove('active');
        updateP2POnlineUI();
        if (dom.dropzoneTitle) dom.dropzoneTitle.textContent = '选择或拖拽文件发起实时直传';
        if (dom.dropzoneTip) dom.dropzoneTip.textContent = '设备间点对点传输，需接收端在线并确认接收；接收端未确认前不会开始传输';
      });
    }

    // P2P 直传进度面板取消
    if (dom.btnCancelP2p) {
      dom.btnCancelP2p.addEventListener('click', () => {
        p2pManager.cancel();
      });
    }

    // P2P 接收确认弹窗按钮
    if (dom.btnAcceptP2p) {
      dom.btnAcceptP2p.addEventListener('click', () => {
        p2pManager.acceptIncoming();
      });
    }

    if (dom.btnRejectP2p) {
      dom.btnRejectP2p.addEventListener('click', () => {
        p2pManager.rejectIncoming();
      });
    }

    // 调试日志查看弹窗
    if (dom.btnOpenDebugLog) {
      dom.btnOpenDebugLog.addEventListener('click', () => debugLogger.open());
    }
    if (dom.linkLandingDebugLog) {
      dom.linkLandingDebugLog.addEventListener('click', (e) => {
        e.preventDefault();
        debugLogger.open();
      });
    }
    if (dom.btnCloseDebugLog) {
      dom.btnCloseDebugLog.addEventListener('click', () => debugLogger.close());
    }
    if (dom.btnCopyDebugLogs) {
      dom.btnCopyDebugLogs.addEventListener('click', () => debugLogger.copy());
    }
    if (dom.btnClearDebugLogs) {
      dom.btnClearDebugLogs.addEventListener('click', () => debugLogger.clear());
    }

    // 过滤与搜索
    if (dom.filterTabs) {
      dom.filterTabs.addEventListener('click', (e) => {
        const chip = e.target.closest('.filter-chip');
        if (!chip) return;
        dom.filterTabs.querySelectorAll('.filter-chip').forEach((c) => c.classList.remove('active'));
        chip.classList.add('active');
        state.filter = chip.getAttribute('data-filter');
        renderItems();
      });
    }

    if (dom.searchInput) {
      dom.searchInput.addEventListener('input', (e) => {
        state.searchQuery = e.target.value;
        renderItems();
      });
    }

    if (dom.btnClearRoom) dom.btnClearRoom.addEventListener('click', clearRoom);

    // 模态弹窗关闭事件
    if (dom.btnCloseEdit) dom.btnCloseEdit.addEventListener('click', closeEditModal);
    if (dom.btnCancelEdit) dom.btnCancelEdit.addEventListener('click', closeEditModal);
    if (dom.btnSaveEdit) dom.btnSaveEdit.addEventListener('click', saveEditedText);

    if (dom.btnCloseLightbox) dom.btnCloseLightbox.addEventListener('click', closeLightbox);
    if (dom.modalLightbox) {
      dom.modalLightbox.addEventListener('click', (e) => {
        if (e.target === dom.modalLightbox || e.target.classList.contains('lightbox-content')) {
          closeLightbox();
        }
      });
    }

    [dom.modalQr, dom.modalEdit, dom.modalSecurity, dom.modalDebugLog].forEach((modal) => {
      if (!modal) return;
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
        debugLogger.close();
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
      // 检查本地是否存在活跃口令记录 (页面刷新但未携带 query 参数的情形)
      const activeCode = localStorage.getItem(ACTIVE_ROOM_KEY);
      if (activeCode && /^[a-zA-Z0-9]{6}$/.test(activeCode.trim())) {
        handleEnterAttempt(activeCode.trim());
      } else {
        dom.passcodeInput.focus();
      }
    }
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init);
  } else {
    init();
  }
})();
