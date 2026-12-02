// chat for world · 无痕临时云 App (Web) 纯 JS 字符串模块
// 严禁任何 Node.js 内置模块导入，严禁持久化存储或浏览器 Cookie API；私钥/令牌等秘密仅留 RAM，
// sessionStorage 只允许保存非敏感 UI 偏好（关窗即毁）。

export const WEB_APP_HTML = `<!doctype html>
<html lang="zh-CN">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1, maximum-scale=1, viewport-fit=cover">
<title>chat for world · 无痕临时云 App</title>
<style>
  :root {
    --bg: #f1f5f9;
    --surface: #ffffff;
    --subtle: #f8fafc;
    --ink: #0f172a;
    --ink-2: #334155;
    --muted: #64748b;
    --line: #e2e8f0;
    --line-strong: #cbd5e1;
    --accent: #0ea5e9;
    --accent-dark: #0284c7;
    --accent-soft: #f0f9ff;
    --ok: #10b981;
    --ok-dark: #059669;
    --ok-soft: #ecfdf5;
    --warn: #f59e0b;
    --warn-dark: #b45309;
    --warn-soft: #fffbeb;
    --danger: #dc2626;
    --danger-dark: #b91c1c;
    --danger-soft: #fef2f2;
    --me-bubble: #0ea5e9;
    --them-bubble: #ffffff;
    --bot-bubble: #fffbeb;
    --font: -apple-system, BlinkMacSystemFont, "Segoe UI", "PingFang SC", "Hiragino Sans GB", "Microsoft YaHei", sans-serif;
    --mono: "JetBrains Mono", ui-monospace, SFMono-Regular, Menlo, Consolas, monospace;
    --radius: 14px;
    --shadow-sm: 0 1px 3px rgba(15, 23, 42, .06);
    --shadow-md: 0 10px 30px rgba(15, 23, 42, .09);
  }
  * { box-sizing: border-box; }
  html, body {
    margin: 0; padding: 0; height: 100%;
    font-family: var(--font); background: var(--bg); color: var(--ink);
    -webkit-font-smoothing: antialiased;
  }
  body { display: flex; flex-direction: column; overflow: hidden; }
  button, input, select, textarea { font-family: inherit; }
  code { font-family: var(--mono); font-size: .88em; background: #e2e8f0; padding: 1px 5px; border-radius: 5px; }

  /* ── Honest Top Ephemeral Banner ──────────────────────── */
  .top-banner {
    background: linear-gradient(90deg, #0f172a, #1e293b);
    color: #f8fafc;
    padding: 8px 14px;
    display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: 8px 12px;
    font-size: 12.5px; line-height: 1.4;
    border-bottom: 1px solid #334155;
    flex-shrink: 0;
  }
  .banner-left { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; }
  .banner-tag {
    display: inline-flex; align-items: center; gap: 5px;
    font-weight: 700; color: #38bdf8;
  }
  .banner-desc { color: #cbd5e1; font-size: 12px; }
  .banner-actions { display: flex; align-items: center; gap: 6px; flex-wrap: wrap; }

  .server-strip {
    background: var(--surface);
    border-bottom: 1px solid var(--line);
    padding: 6px 14px;
    display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: 6px 10px;
    font-size: 11.5px; color: var(--ink-2);
    flex-shrink: 0;
  }
  .strip-group { display: flex; flex-wrap: wrap; align-items: center; gap: 6px; }

  /* ── Pills & Buttons ──────────────────────────────────── */
  .pill {
    display: inline-flex; align-items: center; gap: 4px;
    font-size: 11px; font-weight: 700; padding: 2px 8px; border-radius: 999px;
    white-space: nowrap; line-height: 1.4;
  }
  .pill.ok { background: var(--ok-soft); color: var(--ok-dark); border: 1px solid #a7f3d0; }
  .pill.sky { background: var(--accent-soft); color: var(--accent-dark); border: 1px solid #bae6fd; }
  .pill.warn { background: var(--warn-soft); color: var(--warn-dark); border: 1px solid #fde68a; }
  .pill.danger { background: var(--danger-soft); color: var(--danger); border: 1px solid #fecaca; }
  .pill.muted { background: #f1f5f9; color: #475569; border: 1px solid #e2e8f0; }

  .btn {
    border: 1px solid var(--line-strong); background: var(--surface); color: var(--ink);
    border-radius: 9px; padding: 7px 12px; font-size: 12.5px; font-weight: 600;
    cursor: pointer; transition: all .14s;
    display: inline-flex; align-items: center; justify-content: center; gap: 5px;
    white-space: nowrap;
  }
  .btn:hover:not(:disabled) { border-color: var(--accent); color: var(--accent-dark); background: var(--accent-soft); }
  .btn:disabled { opacity: .55; cursor: not-allowed; }
  .btn.primary { background: var(--accent); color: #fff; border-color: var(--accent); }
  .btn.primary:hover:not(:disabled) { background: var(--accent-dark); border-color: var(--accent-dark); color: #fff; }
  .btn.ok { background: var(--ok); color: #fff; border-color: var(--ok); }
  .btn.ok:hover:not(:disabled) { background: var(--ok-dark); border-color: var(--ok-dark); color: #fff; }
  .btn.danger { background: var(--danger); color: #fff; border-color: var(--danger); }
  .btn.danger:hover:not(:disabled) { background: var(--danger-dark); border-color: var(--danger-dark); color: #fff; }
  .btn.ghost-dark { background: rgba(255,255,255,.1); color: #f8fafc; border-color: rgba(255,255,255,.22); }
  .btn.ghost-dark:hover:not(:disabled) { background: rgba(255,255,255,.2); border-color: rgba(255,255,255,.4); color: #fff; }
  .btn.sm { padding: 4px 9px; font-size: 11.5px; border-radius: 7px; }

  input[type="text"], input[type="email"], input[type="url"], input[type="password"], select, textarea {
    border: 1px solid var(--line-strong); background: #fff; color: var(--ink);
    border-radius: 10px; padding: 8px 11px; font-size: 13px; outline: none; width: 100%;
    transition: border-color .14s, box-shadow .14s;
  }
  input:focus, select:focus, textarea:focus {
    border-color: var(--accent);
    box-shadow: 0 0 0 3px rgba(14, 165, 233, .14);
  }
  .mono { font-family: var(--mono); }

  /* ── Main Views ───────────────────────────────────────── */
  .main-stage { flex: 1; min-height: 0; display: flex; flex-direction: column; overflow: hidden; }

  /* Setup / Onboarding Card */
  .setup-wrap {
    flex: 1; overflow-y: auto; padding: 20px 14px 40px;
    display: flex; align-items: flex-start; justify-content: center;
  }
  .setup-card {
    width: 100%; max-width: 520px; background: var(--surface);
    border: 1px solid var(--line); border-radius: 18px;
    padding: 22px 20px; box-shadow: var(--shadow-md);
    display: flex; flex-direction: column; gap: 14px;
  }
  .setup-head h1 { margin: 0; font-size: 19px; font-weight: 800; display: flex; align-items: center; gap: 8px; }
  .setup-head p { margin: 5px 0 0; font-size: 12.5px; color: var(--muted); line-height: 1.5; }
  .notice-box {
    border-radius: 12px; padding: 10px 12px; font-size: 12px; line-height: 1.5;
    border: 1px solid var(--line); background: var(--subtle); color: var(--ink-2);
  }
  .notice-box.warn { background: var(--warn-soft); border-color: #fde68a; color: #92400e; }
  .notice-box.sky { background: var(--accent-soft); border-color: #bae6fd; color: #0c4a6e; }
  .notice-box.ok { background: var(--ok-soft); border-color: #a7f3d0; color: #065f46; }
  .notice-box.danger { background: var(--danger-soft); border-color: #fecaca; color: #991b1b; }
  .field { display: flex; flex-direction: column; gap: 5px; }
  .field label { font-size: 12px; font-weight: 700; color: var(--ink-2); display: flex; justify-content: space-between; align-items: center; }
  .field-row { display: grid; grid-template-columns: 1fr 1fr; gap: 10px; }
  @media (max-width: 520px) { .field-row { grid-template-columns: 1fr; } }
  .inline-row { display: flex; gap: 8px; align-items: center; }
  .gate-box {
    border: 1.5px solid #fde68a; background: #fffdf5; border-radius: 12px;
    padding: 12px; display: flex; flex-direction: column; gap: 10px;
  }
  .gate-title { font-size: 12.5px; font-weight: 700; color: var(--warn-dark); display: flex; align-items: center; gap: 6px; }

  /* Messenger Shell */
  .chat-shell {
    flex: 1; min-height: 0; display: grid; grid-template-columns: 300px 1fr;
    background: var(--surface); overflow: hidden;
  }
  .sidebar {
    border-right: 1px solid var(--line); background: var(--subtle);
    display: flex; flex-direction: column; min-height: 0; overflow: hidden;
  }
  .me-box {
    padding: 12px 13px; border-bottom: 1px solid var(--line); background: var(--surface);
    display: flex; flex-direction: column; gap: 6px;
  }
  .me-row { display: flex; align-items: center; justify-content: space-between; gap: 6px; }
  .me-nick { font-weight: 800; font-size: 14.5px; display: flex; align-items: center; gap: 6px; }
  .me-meta { font-size: 11px; color: var(--muted); font-family: var(--mono); display: flex; flex-wrap: wrap; gap: 6px 10px; }
  .dot { width: 8px; height: 8px; border-radius: 50%; background: #94a3b8; display: inline-block; flex-shrink: 0; }
  .dot.on { background: var(--ok); box-shadow: 0 0 0 2px rgba(16, 185, 129, .22); }
  .dot.warn { background: var(--warn); }

  .add-friend-box {
    padding: 10px 12px; border-bottom: 1px solid var(--line);
    display: flex; flex-direction: column; gap: 7px; background: #f8fafc;
  }
  .add-friend-box summary {
    cursor: pointer; font-size: 12px; font-weight: 700; color: var(--accent-dark);
    user-select: none; list-style: none; display: flex; align-items: center; justify-content: space-between;
  }
  .add-friend-box summary::-webkit-details-marker { display: none; }

  .pending-reqs {
    padding: 8px 10px; border-bottom: 1px solid #fde68a; background: var(--warn-soft);
    display: none; flex-direction: column; gap: 6px;
  }
  .pending-reqs.show { display: flex; }
  .req-item {
    background: #fff; border: 1px solid #fde68a; border-radius: 10px; padding: 7px 9px;
    display: flex; align-items: center; justify-content: space-between; gap: 6px; font-size: 12px;
  }

  .friend-list { flex: 1; overflow-y: auto; padding: 8px; display: flex; flex-direction: column; gap: 4px; }
  .friend-item {
    border: 1px solid transparent; border-radius: 11px; padding: 9px 10px;
    display: flex; align-items: center; justify-content: space-between; gap: 8px;
    cursor: pointer; transition: all .12s; background: transparent;
  }
  .friend-item:hover { background: #fff; border-color: var(--line); }
  .friend-item.active { background: var(--accent-soft); border-color: #7dd3fc; }
  .friend-main { min-width: 0; flex: 1; }
  .friend-name { font-size: 13.5px; font-weight: 700; display: flex; align-items: center; gap: 6px; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
  .friend-sub { font-size: 11px; color: var(--muted); white-space: nowrap; overflow: hidden; text-overflow: ellipsis; margin-top: 2px; }
  .unread-badge {
    min-width: 18px; height: 18px; border-radius: 999px; background: var(--danger); color: #fff;
    font-size: 11px; font-weight: 700; display: inline-flex; align-items: center; justify-content: center; padding: 0 5px;
  }

  /* Chat Pane */
  .chat-pane {
    display: flex; flex-direction: column; min-height: 0; min-width: 0; background: #f8fafc;
  }
  .chat-head {
    background: var(--surface); border-bottom: 1px solid var(--line);
    padding: 10px 14px; display: flex; align-items: center; justify-content: space-between; gap: 10px;
    flex-shrink: 0;
  }
  .chat-head-left { display: flex; align-items: center; gap: 8px; min-width: 0; }
  .mobile-menu-btn { display: none; }
  .chat-title { font-weight: 800; font-size: 14.5px; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
  .chat-sub { font-size: 11px; color: var(--muted); font-family: var(--mono); }

  .bot-warn-bar {
    background: var(--warn-soft); border-bottom: 1px solid #fde68a; color: #92400e;
    padding: 7px 14px; font-size: 12px; display: none; align-items: center; gap: 6px; flex-shrink: 0;
  }
  .bot-warn-bar.show { display: flex; }

  .msg-list {
    flex: 1; min-height: 0; overflow-y: auto; padding: 14px;
    display: flex; flex-direction: column; gap: 10px;
  }
  .empty-chat {
    margin: auto; text-align: center; max-width: 340px; color: var(--muted); font-size: 13px;
    display: flex; flex-direction: column; gap: 8px; align-items: center; padding: 24px;
  }
  .msg-row { display: flex; flex-direction: column; max-width: 80%; gap: 3px; }
  .msg-row.me { align-self: flex-end; align-items: flex-end; }
  .msg-row.them, .msg-row.bot { align-self: flex-start; align-items: flex-start; }
  .msg-row.sys { align-self: center; align-items: center; max-width: 92%; }
  .msg-bubble {
    padding: 9px 13px; border-radius: 14px; font-size: 13.5px; line-height: 1.5;
    word-break: break-word; white-space: pre-wrap; box-shadow: var(--shadow-sm);
  }
  .msg-row.me .msg-bubble { background: var(--me-bubble); color: #fff; border-bottom-right-radius: 4px; }
  .msg-row.them .msg-bubble { background: var(--them-bubble); color: var(--ink); border: 1px solid var(--line); border-bottom-left-radius: 4px; }
  .msg-row.bot .msg-bubble { background: var(--bot-bubble); color: #78350f; border: 1px solid #fde68a; border-bottom-left-radius: 4px; }
  .msg-row.sys .msg-bubble { background: #e2e8f0; color: #475569; font-size: 11.5px; padding: 4px 10px; box-shadow: none; border-radius: 999px; }
  .msg-bubble.burned { font-style: italic; opacity: .72; background: #e2e8f0 !important; color: #64748b !important; border-color: #cbd5e1 !important; }
  .msg-meta { font-size: 10.5px; color: var(--muted); display: flex; align-items: center; gap: 6px; padding: 0 3px; }
  .burn-pill {
    display: inline-flex; align-items: center; gap: 3px;
    font-size: 10.5px; font-weight: 700; color: #ea580c;
    background: #ffedd5; border: 1px solid #fed7aa; border-radius: 999px; padding: 0 6px;
  }

  .composer {
    background: var(--surface); border-top: 1px solid var(--line);
    padding: 9px 12px calc(9px + env(safe-area-inset-bottom, 0px));
    display: flex; flex-direction: column; gap: 7px; flex-shrink: 0;
  }
  .composer-tools {
    display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: 8px;
    font-size: 11.5px; color: var(--muted);
  }
  .burn-select-wrap { display: inline-flex; align-items: center; gap: 6px; }
  .burn-select-wrap select { width: auto; padding: 3px 8px; font-size: 11.5px; border-radius: 7px; }
  .composer-row { display: flex; gap: 8px; align-items: flex-end; }
  .composer-row textarea {
    flex: 1; min-height: 40px; max-height: 120px; resize: none;
    padding: 9px 12px; line-height: 1.4;
  }

  /* Toast */
  .toast {
    position: fixed; bottom: 18px; left: 50%; transform: translateX(-50%);
    background: #0f172a; color: #fff; padding: 9px 15px; border-radius: 999px;
    font-size: 12.5px; font-weight: 600; box-shadow: var(--shadow-md);
    z-index: 90; display: none; max-width: 92vw; text-align: center;
  }
  .toast.show { display: block; }
  .toast.ok { background: #065f46; }
  .toast.err { background: #991b1b; }

  @media (max-width: 760px) {
    .chat-shell { grid-template-columns: 1fr; position: relative; }
    .sidebar {
      position: absolute; inset: 0; z-index: 40;
      transform: translateX(-100%); transition: transform .18s ease;
      box-shadow: var(--shadow-md);
    }
    .sidebar.open { transform: translateX(0); }
    .mobile-menu-btn { display: inline-flex; }
    .msg-row { max-width: 88%; }
  }
</style>
</head>
<body>

<header class="top-banner">
  <div class="banner-left">
    <span class="banner-tag" id="bnTitle">🫧 无痕临时云 App</span>
    <span class="banner-desc" id="bnDesc">仅本标签页内存缓存 · 关窗即毁（无 Cookie / 无硬盘留存）</span>
  </div>
  <div class="banner-actions">
    <button class="btn sm ghost-dark" id="btnLang">EN / 中文</button>
    <button class="btn sm danger" id="btnPanicWipe">🔥 立即清除会话</button>
  </div>
</header>

<div class="server-strip">
  <div class="strip-group">
    <span id="lblNode">节点:</span> <strong class="mono" id="srvNodeId">—</strong>
    <span class="pill sky" id="srvPlatform">检测中...</span>
    <span class="pill warn" id="srvTrustBadge" style="display:none"></span>
  </div>
  <div class="strip-group" id="srvModPills">
    <span class="pill muted">E2E X25519 + AES-256-GCM</span>
  </div>
</div>

<main class="main-stage">
  <!-- Setup Screen -->
  <section class="setup-wrap" id="viewSetup">
    <div class="setup-card">
      <div class="setup-head">
        <h1 id="setupTitle">🫧 开启无痕临时云会话</h1>
        <p id="setupSub">密钥仅在当前浏览器标签页内存中临时生成（通过 X25519 协商 + AES-256-GCM 端到端加密），关闭标签页或点击右上角「立即清除会话」即彻底销毁，不在硬盘留存任何记录。</p>
      </div>

      <div class="notice-box warn" id="setupTrustNotice">
        🟡 诚实安全提示：网页版代码由当前服务器实时下发，适合临时便捷沟通；长期高隐私通信建议使用本地桌面端或手机端客户端。
      </div>

      <div class="notice-box sky" id="deepLinkNotice" style="display:none"></div>

      <div class="field">
        <label><span id="lblServerUrl">当前服务器地址</span><span class="mono" style="font-weight:500;color:var(--muted)" id="lblHealthState"></span></label>
        <div class="inline-row">
          <input type="url" id="inServerUrl" class="mono" placeholder="https://example.com">
          <button class="btn sm" id="btnReloadServer" type="button">刷新状态</button>
        </div>
      </div>

      <div class="field-row">
        <div class="field">
          <label id="lblNick">临时昵称 (2-16 字符)</label>
          <input type="text" id="inNick" maxlength="16" placeholder="例如: Guest_42">
        </div>
        <div class="field">
          <label id="lblVc">加好友验证码 (4 位数字)</label>
          <input type="text" id="inVc" class="mono" maxlength="8" placeholder="4 位数字">
        </div>
      </div>

      <!-- Dynamic Registration Gate: quota-guard inviteOnly -->
      <div class="gate-box" id="gateInviteBox" style="display:none">
        <div class="gate-title" id="gateInviteTitle">🔑 当前服务器已开启邀请码准入 (quota-guard)</div>
        <div class="field">
          <input type="text" id="inInviteCode" class="mono" placeholder="请输入服务器邀请码">
        </div>
      </div>

      <!-- Dynamic Registration Gate: email-gate allowlist / OTP -->
      <div class="gate-box" id="gateEmailBox" style="display:none">
        <div class="gate-title" id="gateEmailTitle">📧 当前服务器已开启邮箱准入门控 (email-gate)</div>
        <div id="gateEmailDesc" style="font-size:12px;color:#92400e"></div>
        <div class="inline-row">
          <input type="email" id="inEmail" placeholder="name@example.com">
          <button class="btn sm primary" id="btnEmailStep" type="button">验证邮箱</button>
        </div>
        <div class="inline-row" id="gateOtpRow" style="display:none">
          <input type="text" id="inEmailOtp" class="mono" maxlength="6" placeholder="6 位邮箱验证码">
          <button class="btn sm ok" id="btnVerifyOtp" type="button">核验 OTP</button>
        </div>
        <div id="gateEmailStatus" style="font-size:12px;color:#065f46;display:none"></div>
      </div>

      <div id="setupErr" class="notice-box danger" style="display:none"></div>

      <button class="btn primary" id="btnStartSession" style="padding:10px 16px;font-size:14px">
        🚀 生成无痕密钥并连接服务器
      </button>
    </div>
  </section>

  <!-- Active Messenger Screen -->
  <section class="chat-shell" id="viewChat" style="display:none">
    <aside class="sidebar open" id="sidebar">
      <div class="me-box">
        <div class="me-row">
          <div class="me-nick"><span class="dot" id="wsDot"></span><span id="meNick">—</span></div>
          <button class="btn sm" id="btnCopyInvite" type="button">📋 分享链接</button>
        </div>
        <div class="me-meta">
          <span>Route: <strong id="meCode">—</strong></span>
          <span>VC: <strong id="meVc">—</strong></span>
        </div>
        <div class="me-meta">
          <span>FP: <span id="meFp">—</span></span>
        </div>
      </div>

      <details class="add-friend-box" id="addFriendDetails" open>
        <summary>
          <span id="lblAddFriendTitle">＋ 添加好友 / 粘贴 cfw:// 链接</span>
          <span style="font-size:11px;color:var(--muted)">▾</span>
        </summary>
        <input type="text" id="inFriendNick" placeholder="好友昵称 或 cfw://friend?...">
        <div class="inline-row">
          <input type="text" id="inFriendVc" class="mono" placeholder="4 位验证码 (选填)">
          <button class="btn sm primary" id="btnAddFriend" type="button">添加</button>
        </div>
      </details>

      <div class="pending-reqs" id="pendingReqs"></div>

      <div class="friend-list" id="friendList"></div>
    </aside>

    <section class="chat-pane">
      <div class="chat-head">
        <div class="chat-head-left">
          <button class="btn sm mobile-menu-btn" id="btnToggleSidebar" type="button">☰</button>
          <div style="min-width:0">
            <div class="chat-title" id="chatTitle">选择一个会话</div>
            <div class="chat-sub" id="chatSub">端到端加密 · 内存临时会话</div>
          </div>
        </div>
        <div style="display:flex;align-items:center;gap:6px">
          <span class="pill ok" id="chatEncBadge">🔒 E2E</span>
        </div>
      </div>

      <div class="bot-warn-bar" id="botWarnBar">
        ⚠️ <span id="botWarnText">隐私边界提示：显式发给 Bot 或 @Bot 的消息将离开端到端加密域交由服务器模型处理（严禁全群旁听）。</span>
      </div>

      <div class="msg-list" id="msgList"></div>

      <div class="composer">
        <div class="composer-tools">
          <div class="burn-select-wrap">
            <span id="lblBurn">🔥 阅后即焚:</span>
            <select id="selBurn">
              <option value="0">关闭 / Off</option>
              <option value="10">10s</option>
              <option value="30">30s</option>
              <option value="300">5m</option>
            </select>
          </div>
          <span id="composerHint" style="font-size:11px"></span>
        </div>
        <div class="composer-row">
          <textarea id="inMsg" rows="1" placeholder="输入端到端加密消息… (Enter 发送)"></textarea>
          <button class="btn primary" id="btnSend" type="button">发送</button>
        </div>
      </div>
    </section>
  </section>
</main>

<div class="toast" id="toast"></div>

<script>
(function () {
  'use strict';

  const SESSION_KEY = 'cfw_ephemeral_web_v1';
  const AI_BOT_ID = '__ai_bot__';

  const I18N = {
    zh: {
      bnTitle: '🫧 无痕临时云 App',
      bnDesc: '仅本标签页内存缓存 · 关窗即毁（无 Cookie / 无硬盘留存）',
      btnPanicWipe: '🔥 立即清除会话',
      lblNode: '节点:',
      setupTitle: '🫧 开启无痕临时云会话',
      setupSub: '密钥仅在当前浏览器标签页内存中临时生成（通过 X25519 协商 + AES-256-GCM 端到端加密），关闭标签页或点击右上角「立即清除会话」即彻底销毁，不在硬盘留存任何记录。',
      setupTrustNotice: '🟡 诚实安全提示：网页版代码由当前服务器实时下发，适合临时便捷沟通；长期高隐私通信建议使用本地桌面端或手机端客户端。',
      lblServerUrl: '当前服务器地址',
      btnReloadServer: '刷新状态',
      lblNick: '临时昵称 (2-16 字符)',
      lblVc: '加好友验证码 (4 位数字)',
      gateInviteTitle: '🔑 当前服务器已开启邀请码准入 (quota-guard)',
      gateEmailTitle: '📧 当前服务器已开启邮箱准入门控 (email-gate)',
      btnStartSession: '🚀 生成无痕密钥并连接服务器',
      btnCopyInvite: '📋 分享链接',
      lblAddFriendTitle: '＋ 添加好友 / 粘贴 cfw:// 链接',
      btnAddFriend: '添加',
      lblBurn: '🔥 阅后即焚:',
      btnSend: '发送',
      msgPlaceholder: '输入端到端加密消息… (Enter 发送)',
      botPlaceholder: '输入提问发送给 AI Bot（将离开 E2E 域）…',
      botWarnText: '隐私边界提示：显式发给 Bot 或 @Bot 的消息将离开端到端加密域交由服务器模型处理（严禁旁听普通 E2E 聊天）。',
      emptySelect: '从左侧添加好友或选择会话开始无痕加密聊天。',
      emptyMsgs: '暂无消息。发送的第一条消息将使用 X25519 + AES-256-GCM 端到端加密。',
      burnedText: '💨 [消息已阅后即焚]',
      wipedToast: '已彻底清除所有内存密钥、聊天缓存与 sessionStorage',
      copiedToast: '已复制无痕好友分享链接',
      wsConnected: '在线 · WS 已连接',
      wsConnecting: '重连中...',
      aiBotName: 'AI 助手 (显式触发)',
      aiBotSub: '仅显式提问触发 · 离开 E2E 域',
      acceptBtn: '接受',
      ignoreBtn: '忽略',
      incomingReq: '好友通知',
      botTip: '支持输入 @bot + 问题 显式调用 AI 助手'
    },
    en: {
      bnTitle: '🫧 Ephemeral Cloud Web App',
      bnDesc: 'RAM & sessionStorage only · Wiped on tab close (Zero Cookies / Zero Disk)',
      btnPanicWipe: '🔥 Panic Wipe',
      lblNode: 'Node:',
      setupTitle: '🫧 Start Ephemeral Cloud Session',
      setupSub: 'X25519 keys are generated strictly in this tab memory (AES-256-GCM E2E). Closing this tab or clicking Panic Wipe immediately destroys keys and chat cache.',
      setupTrustNotice: '🟡 Honest Trust Notice: Web client code is served live by this server. Great for quick ephemeral chats; use the native local app for long-term high-privacy messaging.',
      lblServerUrl: 'Server URL',
      btnReloadServer: 'Refresh',
      lblNick: 'Ephemeral Nickname (2-16 chars)',
      lblVc: 'Friend Verify Code (4 digits)',
      gateInviteTitle: '🔑 Invite Code Required by Server (quota-guard)',
      gateEmailTitle: '📧 Email Admission Gate Active (email-gate)',
      btnStartSession: '🚀 Generate Ephemeral Keys & Connect',
      btnCopyInvite: '📋 Share Link',
      lblAddFriendTitle: '＋ Add Friend / Paste cfw:// Link',
      btnAddFriend: 'Add',
      lblBurn: '🔥 Burn-After-Read:',
      btnSend: 'Send',
      msgPlaceholder: 'Type E2E encrypted message… (Enter to send)',
      botPlaceholder: 'Ask AI Bot explicitly (leaves E2E boundary)…',
      botWarnText: 'Privacy Boundary: Messages sent to AI Bot or starting with @bot leave the E2E domain for server model inference (never passive listening).',
      emptySelect: 'Add a friend on the left or pick a conversation to begin ephemeral E2E chat.',
      emptyMsgs: 'No messages yet. Messages are end-to-end encrypted with X25519 + AES-256-GCM.',
      burnedText: '💨 [Message burned after reading]',
      wipedToast: 'All RAM keys, chat cache, and sessionStorage wiped',
      copiedToast: 'Copied ephemeral friend invite link',
      wsConnected: 'Online · WS Connected',
      wsConnecting: 'Reconnecting...',
      aiBotName: 'AI Bot (Explicit Trigger)',
      aiBotSub: 'Explicit prompt only · Leaves E2E domain',
      acceptBtn: 'Accept',
      ignoreBtn: 'Dismiss',
      incomingReq: 'Friend Request',
      botTip: 'Prefix with @bot to explicitly ask AI Bot'
    }
  };

  const $ = id => document.getElementById(id);

  function esc(s) {
    return String(s == null ? '' : s)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  let toastTimer = null;
  function showToast(msg, kind = '') {
    const el = $('toast');
    el.textContent = String(msg || '');
    el.className = 'toast show' + (kind ? ' ' + kind : '');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => { el.className = 'toast'; }, 3200);
  }

  function randomDigits(len = 4) {
    const buf = new Uint8Array(len);
    crypto.getRandomValues(buf);
    return Array.from(buf, b => String(b % 10)).join('');
  }

  function randomId(prefix = 'm') {
    const buf = new Uint8Array(8);
    crypto.getRandomValues(buf);
    return prefix + '_' + Date.now().toString(36) + '_' + Array.from(buf, b => b.toString(16).padStart(2, '0')).join('');
  }

  /* ── Base64 & Pure-JS X25519 Fallback + Web Crypto ────── */
  function b64ToBuf(value) {
    const norm = String(value || '').replace(/-/g, '+').replace(/_/g, '/');
    const padded = norm + '='.repeat((4 - (norm.length % 4)) % 4);
    const bin = atob(padded);
    const out = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
    return out;
  }
  function bufToB64(value) {
    const bytes = new Uint8Array(value);
    let bin = '';
    for (let i = 0; i < bytes.length; i++) bin += String.fromCharCode(bytes[i]);
    return btoa(bin);
  }
  function bufToB64url(value) {
    return bufToB64(value).replace(/\\+/g, '-').replace(/\\//g, '_').replace(/=+$/, '');
  }
  function bytesToHex(bytes) {
    return Array.from(new Uint8Array(bytes), b => b.toString(16).padStart(2, '0')).join('');
  }

  const XJS_P = (1n << 255n) - 19n;
  function xjsDecodeU(bytes) {
    let v = 0n;
    for (let i = 31; i >= 0; i--) v = (v << 8n) | BigInt(bytes[i] & 255);
    return v & ((1n << 255n) - 1n);
  }
  function xjsClamp(bytes) {
    const k = new Uint8Array(bytes.slice(0, 32));
    k[0] &= 248; k[31] &= 127; k[31] |= 64;
    let v = 0n;
    for (let i = 31; i >= 0; i--) v = (v << 8n) | BigInt(k[i]);
    return v;
  }
  function xjsEncodeLE(value) {
    const out = new Uint8Array(32);
    let v = ((value % XJS_P) + XJS_P) % XJS_P;
    for (let i = 0; i < 32; i++) { out[i] = Number(v & 255n); v >>= 8n; }
    return out;
  }
  function xjsMul(a, b) { return (a * b) % XJS_P; }
  function xjsSub(a, b) { return (a - b + XJS_P) % XJS_P; }
  function xjsInv(v) {
    let r = 1n, b = v % XJS_P, e = XJS_P - 2n;
    while (e > 0n) { if (e & 1n) r = (r * b) % XJS_P; b = (b * b) % XJS_P; e >>= 1n; }
    return r;
  }
  function xjsCswap(swap, a, b) { const d = (0n - swap) & (a - b); return [a - d, b + d]; }
  function xjsScalarMult(scalarBytes, uBytes) {
    const k = xjsClamp(scalarBytes);
    const x1 = xjsDecodeU(uBytes) % XJS_P;
    let x2 = 1n, z2 = 0n, x3 = x1, z3 = 1n, swap = 0n;
    for (let t = 254; t >= 0; t--) {
      const kt = (k >> BigInt(t)) & 1n;
      swap ^= kt;
      [x2, x3] = xjsCswap(swap, x2, x3);
      [z2, z3] = xjsCswap(swap, z2, z3);
      swap = kt;
      const A = (x2 + z2) % XJS_P, AA = xjsMul(A, A);
      const B = xjsSub(x2, z2), BB = xjsMul(B, B);
      const E = xjsSub(AA, BB);
      const C = (x3 + z3) % XJS_P, D = xjsSub(x3, z3);
      const DA = xjsMul(D, A), CB = xjsMul(C, B);
      const sum = (DA + CB) % XJS_P, diff = xjsSub(DA, CB);
      x3 = xjsMul(sum, sum);
      z3 = xjsMul(xjsMul(diff, diff), x1);
      x2 = xjsMul(AA, BB);
      z2 = xjsMul(E, (AA + 121665n * E) % XJS_P);
    }
    [x2, x3] = xjsCswap(swap, x2, x3);
    [z2, z3] = xjsCswap(swap, z2, z3);
    return xjsEncodeLE(xjsMul(x2, xjsInv(z2)));
  }

  let _x25519SubtleOk = null;
  async function supportsWebCryptoX25519() {
    if (_x25519SubtleOk !== null) return _x25519SubtleOk;
    try {
      const probe = new Uint8Array(32); probe[0] = 9;
      await crypto.subtle.importKey('jwk', { kty: 'OKP', crv: 'X25519', x: bufToB64url(probe) }, { name: 'X25519' }, false, []);
      await crypto.subtle.generateKey({ name: 'X25519' }, true, ['deriveBits']);
      _x25519SubtleOk = true;
    } catch {
      _x25519SubtleOk = false;
    }
    return _x25519SubtleOk;
  }

  async function computeFp(pubX) {
    const digest = await crypto.subtle.digest('SHA-256', b64ToBuf(pubX));
    return Array.from(new Uint8Array(digest).slice(0, 8), b => b.toString(16).padStart(2, '0').toUpperCase()).join(':');
  }

  async function generateEphemeralIdentity() {
    let publicJwk, privateJwk;
    if (await supportsWebCryptoX25519()) {
      const pair = await crypto.subtle.generateKey({ name: 'X25519' }, true, ['deriveBits']);
      publicJwk = await crypto.subtle.exportKey('jwk', pair.publicKey);
      privateJwk = await crypto.subtle.exportKey('jwk', pair.privateKey);
    } else {
      const priv = crypto.getRandomValues(new Uint8Array(32));
      priv[0] &= 248; priv[31] &= 127; priv[31] |= 64;
      const base = new Uint8Array(32); base[0] = 9;
      const pub = xjsScalarMult(priv, base);
      publicJwk = { kty: 'OKP', crv: 'X25519', x: bufToB64url(pub) };
      privateJwk = { kty: 'OKP', crv: 'X25519', x: bufToB64url(pub), d: bufToB64url(priv) };
    }
    const fp = await computeFp(publicJwk.x);
    return { privateJwk, publicJwk, pub: { x25519: publicJwk.x }, fp };
  }

  async function deriveSharedKeyBytes(myPrivJwk, peerPubX) {
    let sharedBuf;
    if (await supportsWebCryptoX25519()) {
      const priv = await crypto.subtle.importKey('jwk', myPrivJwk, { name: 'X25519' }, false, ['deriveBits']);
      const pub = await crypto.subtle.importKey('jwk', { kty: 'OKP', crv: 'X25519', x: String(peerPubX) }, { name: 'X25519' }, false, []);
      sharedBuf = await crypto.subtle.deriveBits({ name: 'X25519', public: pub }, priv, 256);
    } else {
      sharedBuf = xjsScalarMult(b64ToBuf(myPrivJwk.d), b64ToBuf(peerPubX)).buffer;
    }
    const check = new Uint8Array(sharedBuf);
    let nonZero = 0;
    for (let i = 0; i < check.length; i++) nonZero |= check[i];
    if (nonZero === 0) throw new Error('Invalid low-order X25519 peer public key');
    return new Uint8Array(await crypto.subtle.digest('SHA-256', sharedBuf));
  }

  async function computeAuthProof(sharedKeyBytes, { challengeId, code, deviceId = '', nonce }) {
    const key = await crypto.subtle.importKey('raw', sharedKeyBytes, { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
    const msg = 'cfw-auth-v1:' + String(challengeId) + ':' + String(code) + ':' + String(deviceId || '') + ':' + String(nonce);
    const sig = await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(msg));
    return bytesToHex(sig);
  }

  const aesKeyCache = new Map();
  async function getAesKeyForPeer(fp, peerPubX) {
    if (!state.identity || !state.identity.privateJwk) throw new Error('No ephemeral identity');
    const cacheKey = fp + '|' + peerPubX;
    if (aesKeyCache.has(cacheKey)) return aesKeyCache.get(cacheKey);
    const raw = await deriveSharedKeyBytes(state.identity.privateJwk, peerPubX);
    const key = await crypto.subtle.importKey('raw', raw, 'AES-GCM', false, ['encrypt', 'decrypt']);
    aesKeyCache.set(cacheKey, key);
    return key;
  }

  async function encryptPayload(fp, peerPubX, obj) {
    const key = await getAesKeyForPeer(fp, peerPubX);
    const iv = crypto.getRandomValues(new Uint8Array(12));
    const plain = new TextEncoder().encode(JSON.stringify(obj));
    const ct = await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, key, plain);
    return { iv: bufToB64(iv), ct: bufToB64(ct) };
  }

  async function decryptPayload(fp, peerPubX, env) {
    const key = await getAesKeyForPeer(fp, peerPubX);
    const plain = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: b64ToBuf(env.iv) }, key, b64ToBuf(env.ct));
    return JSON.parse(new TextDecoder().decode(plain));
  }

  /* ── Ephemeral RAM + sessionStorage State ─────────────── */
  function freshState() {
    return {
      lang: (navigator.language || '').toLowerCase().startsWith('zh') ? 'zh' : 'en',
      apiBase: window.location.origin.replace(/\\/+$/, ''),
      identity: null,
      sessionToken: null,
      sessionExpiresAt: 0,
      friends: [],
      pendingReqs: [],
      messages: {},
      activeChatId: null,
      burnSec: 0
    };
  }

  let state = freshState();
  let serverInfo = {
    health: null,
    manifest: null,
    inviteOnly: false,
    emailPolicy: null,
    aiBotEnabled: false,
    aiBotName: 'AI Bot'
  };
  let emailTicket = '';
  let verifiedEmail = '';
  let pendingDeepLinkFriend = null;

  let signalWs = null;
  let relayWs = null;
  let wsPingTimer = null;
  let heartbeatTimer = null;
  let reconnectTimer = null;
  let burnTickTimer = null;
  let wsConnected = false;

  // 隐私硬化：sessionStorage 仅保留非敏感 UI 偏好。
  // privateJwk / sessionToken / 好友与消息缓存一律只存内存（刷新即失），杜绝 XSS/取证读取会话秘密。
  const EPHEMERAL_UI_KEYS = ['lang', 'apiBase', 'activeChatId', 'burnSec'];
  function persistablePrefs() {
    const prefs = {};
    for (const key of EPHEMERAL_UI_KEYS) prefs[key] = state[key];
    return prefs;
  }

  function saveEphemeral() {
    try {
      sessionStorage.setItem(SESSION_KEY, JSON.stringify(persistablePrefs()));
    } catch { /* RAM-only fallback */ }
  }

  function loadEphemeral() {
    try {
      const raw = sessionStorage.getItem(SESSION_KEY);
      if (!raw) return false;
      const parsed = JSON.parse(raw);
      if (parsed && typeof parsed === 'object') {
        // 白名单回填：历史版本残留的 identity / sessionToken 等敏感字段一律丢弃
        for (const key of EPHEMERAL_UI_KEYS) {
          if (parsed[key] !== undefined) state[key] = parsed[key];
        }
        state.identity = null;
        state.sessionToken = null;
        state.sessionExpiresAt = 0;
        return true;
      }
    } catch { /* ignore */ }
    return false;
  }

  function t(key) {
    const pack = I18N[state.lang] || I18N.zh;
    return pack[key] || I18N.zh[key] || key;
  }

  function applyLang() {
    document.documentElement.lang = state.lang === 'zh' ? 'zh-CN' : 'en';
    const textIds = [
      'bnTitle', 'bnDesc', 'btnPanicWipe', 'lblNode', 'setupTitle', 'setupSub',
      'setupTrustNotice', 'lblServerUrl', 'btnReloadServer', 'lblNick', 'lblVc',
      'gateInviteTitle', 'gateEmailTitle', 'btnStartSession', 'btnCopyInvite',
      'lblAddFriendTitle', 'btnAddFriend', 'lblBurn', 'btnSend', 'botWarnText'
    ];
    for (const id of textIds) {
      const el = $(id);
      if (el) el.textContent = t(id);
    }
    $('inMsg').placeholder = state.activeChatId === AI_BOT_ID ? t('botPlaceholder') : t('msgPlaceholder');
    if (state.identity && state.identity.code) {
      renderFriends();
      renderChatPane();
    }
  }

  function normApi(url) {
    return String(url || '').trim().replace(/\\/+$/, '') || window.location.origin.replace(/\\/+$/, '');
  }

  function authHeaders() {
    const h = { 'content-type': 'application/json' };
    if (state.sessionToken) h.authorization = 'Bearer ' + state.sessionToken;
    return h;
  }

  async function apiJson(path, opts = {}) {
    const base = normApi(state.apiBase);
    const res = await fetch(base + path, opts);
    const data = await res.json().catch(() => null);
    return { ok: res.ok, status: res.status, data };
  }

  /* ── Deep Link #cfw=... Parser ────────────────────────── */
  function parseCfwLink(raw) {
    const s = String(raw || '').trim();
    if (!s) return null;
    try {
      const m = s.match(/cfw:\\/\\/(join|friend)(\\?[^\\s]*)?/i);
      if (!m) return null;
      const action = m[1].toLowerCase();
      const params = new URLSearchParams((m[2] || '').replace(/^\\?/, ''));
      return {
        action,
        api: params.get('api') || params.get('server') || '',
        invite: params.get('invite') || params.get('inviteCode') || '',
        nick: params.get('nick') || '',
        vc: params.get('vc') || ''
      };
    } catch {
      return null;
    }
  }

  function applyHashPrefill() {
    const hash = String(window.location.hash || '');
    const m = hash.match(/[#&]cfw=([^&]+)/i);
    if (!m) return;
    let decoded = '';
    try { decoded = decodeURIComponent(m[1]); } catch { decoded = m[1]; }
    const link = parseCfwLink(decoded);
    if (!link) return;
    if (link.api && /^https?:\\/\\//i.test(link.api)) {
      state.apiBase = normApi(link.api);
      $('inServerUrl').value = state.apiBase;
    }
    if (link.invite) $('inInviteCode').value = link.invite;
    if (link.action === 'join') {
      if (link.nick && !$('inNick').value) $('inNick').value = link.nick.slice(0, 16);
      $('deepLinkNotice').style.display = '';
      $('deepLinkNotice').textContent = (state.lang === 'zh' ? '🔗 已从 cfw://join 链接自动预填服务器与邀请参数' : '🔗 Prefilled server/invite parameters from cfw://join link');
    } else if (link.action === 'friend' && link.nick) {
      pendingDeepLinkFriend = { nick: link.nick, vc: link.vc || '' };
      $('inFriendNick').value = link.nick;
      $('inFriendVc').value = link.vc || '';
      $('deepLinkNotice').style.display = '';
      $('deepLinkNotice').textContent = (state.lang === 'zh'
        ? '🔗 已识别好友链接：' + link.nick + (link.vc ? ' (验证码 ' + link.vc + ')' : '') + '，连接后可直接添加'
        : '🔗 Detected friend link: ' + link.nick + (link.vc ? ' (VC ' + link.vc + ')' : ''));
    }
  }

  /* ── Server Inspection (/health, /plugins/manifest, gates) ─ */
  async function inspectServer() {
    state.apiBase = normApi($('inServerUrl').value || state.apiBase);
    $('inServerUrl').value = state.apiBase;
    $('lblHealthState').textContent = '...';
    serverInfo = { health: null, manifest: null, inviteOnly: false, emailPolicy: null, aiBotEnabled: false, aiBotName: 'AI Bot' };
    $('gateInviteBox').style.display = 'none';
    $('gateEmailBox').style.display = 'none';

    try {
      const [hRes, mRes] = await Promise.all([
        apiJson('/health'),
        apiJson('/plugins/manifest')
      ]);
      if (!hRes.ok || !hRes.data || !hRes.data.ok) {
        throw new Error('HTTP ' + hRes.status);
      }
      serverInfo.health = hRes.data;
      serverInfo.manifest = mRes.ok ? mRes.data : null;

      $('srvNodeId').textContent = hRes.data.nodeId || 'center';
      $('srvPlatform').textContent = (hRes.data.platform || (mRes.data && mRes.data.platform) || 'cfw-node');
      $('lblHealthState').textContent = '✓ OK';

      const half = hRes.data.halfTierNotice || (mRes.data && mRes.data.halfTierNotice);
      if (half && half.active) {
        $('srvTrustBadge').style.display = '';
        $('srvTrustBadge').textContent = '🟡 ' + (state.lang === 'zh' ? '降半档提醒' : 'Half-Tier Caution') + ' (' + (half.plugins || []).join(', ') + ')';
      } else {
        $('srvTrustBadge').style.display = 'none';
      }

      const enabledIds = (mRes.data && Array.isArray(mRes.data.enabledIds))
        ? mRes.data.enabledIds
        : (Array.isArray(hRes.data.plugins) ? hRes.data.plugins : []);

      const pills = ['<span class="pill ok">🔒 E2E X25519</span>'];
      for (const pid of enabledIds) {
        const isYellow = (mRes.data && Array.isArray(mRes.data.yellowPlugins) && mRes.data.yellowPlugins.includes(pid));
        pills.push('<span class="pill ' + (isYellow ? 'warn' : 'muted') + '">' + esc(pid) + '</span>');
      }
      $('srvModPills').innerHTML = pills.join('');

      // Check quota-guard inviteOnly
      if (enabledIds.includes('quota-guard')) {
        const qRes = await apiJson('/plugins/quota-guard/status').catch(() => null);
        if (qRes && qRes.ok && qRes.data && qRes.data.inviteOnly) {
          serverInfo.inviteOnly = true;
          $('gateInviteBox').style.display = '';
        }
      }

      // Check email-gate policy
      if (enabledIds.includes('email-gate')) {
        const eRes = await apiJson('/plugins/email-gate/policy').catch(() => null);
        if (eRes && eRes.ok && eRes.data && eRes.data.enabled) {
          serverInfo.emailPolicy = eRes.data;
          $('gateEmailBox').style.display = '';
          const p = eRes.data;
          const doms = Array.isArray(p.allowedDomains) && p.allowedDomains.length ? (' · Domains: ' + p.allowedDomains.join(', ')) : '';
          $('gateEmailDesc').textContent = (state.lang === 'zh'
            ? '模式: ' + p.mode + (p.requiresOtp ? '（需 6 位邮箱 OTP）' : '（白名单核验）') + doms
            : 'Mode: ' + p.mode + (p.requiresOtp ? ' (6-digit OTP required)' : ' (Allowlist check)') + doms);
          $('btnEmailStep').textContent = p.requiresOtp
            ? (state.lang === 'zh' ? '发送 OTP' : 'Send OTP')
            : (state.lang === 'zh' ? '核验白名单' : 'Verify Email');
          $('gateOtpRow').style.display = p.requiresOtp ? '' : 'none';
        }
      }

      // Check ai-bot
      if (enabledIds.includes('ai-bot')) {
        serverInfo.aiBotEnabled = true;
        const bRes = await apiJson('/plugins/ai-bot/info').catch(() => null);
        if (bRes && bRes.ok && bRes.data && bRes.data.botName) {
          serverInfo.aiBotName = bRes.data.botName;
        }
      }

      if (state.identity && state.identity.code) {
        renderFriends();
        renderChatPane();
      }
    } catch (err) {
      $('lblHealthState').textContent = '✗ ' + (err && err.message ? err.message : 'offline');
      $('srvPlatform').textContent = 'offline';
    }
  }

  /* ── Email Gate Step Handlers ─────────────────────────── */
  async function handleEmailStep() {
    const email = $('inEmail').value.trim();
    if (!email) return showToast(state.lang === 'zh' ? '请输入邮箱地址' : 'Please enter your email', 'err');
    const policy = serverInfo.emailPolicy;
    if (!policy) return;
    $('btnEmailStep').disabled = true;
    try {
      if (policy.requiresOtp) {
        const res = await apiJson('/plugins/email-gate/request-otp', {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ email })
        });
        if (!res.ok || !res.data || !res.data.ok) {
          throw new Error((res.data && res.data.error) || ('HTTP ' + res.status));
        }
        $('gateEmailStatus').style.display = '';
        $('gateEmailStatus').textContent = (state.lang === 'zh' ? '✅ 验证码已发送至 ' : '✅ OTP sent to ') + (res.data.maskedEmail || email);
        $('gateOtpRow').style.display = '';
        showToast(state.lang === 'zh' ? 'OTP 已发送' : 'OTP sent', 'ok');
      } else {
        const res = await apiJson('/plugins/email-gate/check-allowlist', {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ email })
        });
        if (!res.ok || !res.data || !res.data.ok || !res.data.regTicket) {
          throw new Error((res.data && res.data.error) || ('HTTP ' + res.status));
        }
        emailTicket = res.data.regTicket;
        verifiedEmail = email;
        $('gateEmailStatus').style.display = '';
        $('gateEmailStatus').textContent = (state.lang === 'zh' ? '✅ 邮箱白名单已通过：' : '✅ Email verified: ') + (res.data.maskedEmail || email);
        showToast(state.lang === 'zh' ? '邮箱核验通过' : 'Email verified', 'ok');
      }
    } catch (err) {
      showToast(String(err.message || err), 'err');
    } finally {
      $('btnEmailStep').disabled = false;
    }
  }

  async function handleVerifyOtp() {
    const email = $('inEmail').value.trim();
    const otp = $('inEmailOtp').value.trim();
    if (!email || !otp) return showToast(state.lang === 'zh' ? '请输入邮箱和 6 位 OTP' : 'Enter email and 6-digit OTP', 'err');
    $('btnVerifyOtp').disabled = true;
    try {
      const res = await apiJson('/plugins/email-gate/verify-otp', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ email, otp })
      });
      if (!res.ok || !res.data || !res.data.ok || !res.data.regTicket) {
        throw new Error((res.data && res.data.error) || ('HTTP ' + res.status));
      }
      emailTicket = res.data.regTicket;
      verifiedEmail = email;
      $('gateEmailStatus').style.display = '';
      $('gateEmailStatus').textContent = (state.lang === 'zh' ? '✅ OTP 核验通过，已签发注册票据：' : '✅ OTP verified: ') + (res.data.maskedEmail || email);
      showToast(state.lang === 'zh' ? 'OTP 核验成功' : 'OTP verified', 'ok');
    } catch (err) {
      showToast(String(err.message || err), 'err');
    } finally {
      $('btnVerifyOtp').disabled = false;
    }
  }

  /* ── Real E2E Identity & Auth Flow ────────────────────── */
  async function authenticateSession() {
    const id = state.identity;
    if (!id || !id.code || !id.privateJwk) throw new Error('Identity not initialized');
    const chRes = await apiJson('/registry/auth/challenge', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ code: id.code })
    });
    if (!chRes.ok || !chRes.data || !chRes.data.ok) {
      throw new Error((chRes.data && chRes.data.error) || ('auth challenge failed: HTTP ' + chRes.status));
    }
    const { challengeId, serverEphemPub, nonce } = chRes.data;
    const shared = await deriveSharedKeyBytes(id.privateJwk, serverEphemPub);
    const proof = await computeAuthProof(shared, { challengeId, code: id.code, deviceId: '', nonce });
    const vRes = await apiJson('/registry/auth/verify', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ code: id.code, challengeId, proof })
    });
    if (vRes.status === 503 && vRes.data && String(vRes.data.error || '').includes('secret is not configured')) {
      // Dev server without SESSION_SECRET
      state.sessionToken = null;
      state.sessionExpiresAt = 0;
      return null;
    }
    if (!vRes.ok || !vRes.data || !vRes.data.ok || !vRes.data.token) {
      throw new Error((vRes.data && vRes.data.error) || ('auth verify failed: HTTP ' + vRes.status));
    }
    state.sessionToken = vRes.data.token;
    state.sessionExpiresAt = Number(vRes.data.expiresAt) || (Date.now() + 10 * 3600 * 1000);
    saveEphemeral();
    return state.sessionToken;
  }

  async function startEphemeralSession() {
    const errEl = $('setupErr');
    errEl.style.display = 'none';
    const nick = $('inNick').value.trim();
    const vc = $('inVc').value.trim() || randomDigits(4);
    const inviteCode = $('inInviteCode').value.trim();
    state.apiBase = normApi($('inServerUrl').value || state.apiBase);

    if (nick.length < 2 || nick.length > 16) {
      errEl.textContent = state.lang === 'zh' ? '昵称长度须为 2-16 个字符' : 'Nickname must be 2-16 characters';
      errEl.style.display = '';
      return;
    }
    if (serverInfo.inviteOnly && !inviteCode) {
      errEl.textContent = state.lang === 'zh' ? '请填写服务器邀请码' : 'Server invite code is required';
      errEl.style.display = '';
      return;
    }
    if (serverInfo.emailPolicy && !emailTicket && !(serverInfo.emailPolicy.mode === 'allowlist' && $('inEmail').value.trim())) {
      errEl.textContent = state.lang === 'zh' ? '请先完成邮箱准入验证' : 'Please complete email verification first';
      errEl.style.display = '';
      return;
    }

    $('btnStartSession').disabled = true;
    try {
      // 1. Generate ephemeral X25519 keypair in RAM
      const kp = await generateEphemeralIdentity();

      // 2. Mint route ID via POST /registry/identity
      const regBody = { fp: kp.fp, pub: kp.pub };
      const regHeaders = { 'content-type': 'application/json' };
      if (inviteCode) {
        regBody.inviteCode = inviteCode;
        regHeaders['x-cfw-invite-code'] = inviteCode;
      }
      if (emailTicket) {
        regBody.emailTicket = emailTicket;
        regHeaders['x-cfw-email-ticket'] = emailTicket;
      } else if (serverInfo.emailPolicy && serverInfo.emailPolicy.mode === 'allowlist' && $('inEmail').value.trim()) {
        regBody.email = $('inEmail').value.trim();
      }

      const idRes = await apiJson('/registry/identity', {
        method: 'POST',
        headers: regHeaders,
        body: JSON.stringify(regBody)
      });
      if (!idRes.ok || !idRes.data || !idRes.data.ok || !idRes.data.code) {
        throw new Error((idRes.data && idRes.data.error) || ('POST /registry/identity HTTP ' + idRes.status));
      }

      state.identity = {
        ...kp,
        code: idRes.data.code,
        credentialCode: idRes.data.credentialCode || null,
        nick,
        vc
      };

      // 3. X25519 Challenge -> Verify -> Real Bearer Session Token
      await authenticateSession();

      // 4. Bootstrap nick + 4-digit verify code
      const bsRes = await apiJson('/registry/bootstrap', {
        method: 'POST',
        headers: authHeaders(),
        body: JSON.stringify({ code: state.identity.code, nick, vc })
      });
      if (!bsRes.ok || !bsRes.data || !bsRes.data.ok) {
        throw new Error((bsRes.data && bsRes.data.error) || ('POST /registry/bootstrap HTTP ' + bsRes.status));
      }

      saveEphemeral();
      enterMessengerView();
      if (pendingDeepLinkFriend) {
        $('inFriendNick').value = pendingDeepLinkFriend.nick;
        $('inFriendVc').value = pendingDeepLinkFriend.vc || '';
      }
      showToast(state.lang === 'zh' ? '无痕会话已建立 (' + state.identity.code + ')' : 'Ephemeral session ready (' + state.identity.code + ')', 'ok');
    } catch (err) {
      state.identity = null;
      state.sessionToken = null;
      errEl.textContent = String((err && err.message) || err);
      errEl.style.display = '';
    } finally {
      $('btnStartSession').disabled = false;
    }
  }

  /* ── WebSockets (/signal/ws & /relay/ws) ──────────────── */
  function closeSockets() {
    clearInterval(wsPingTimer); wsPingTimer = null;
    clearInterval(heartbeatTimer); heartbeatTimer = null;
    clearTimeout(reconnectTimer); reconnectTimer = null;
    if (signalWs) { try { signalWs.onclose = null; signalWs.close(); } catch {} signalWs = null; }
    if (relayWs) { try { relayWs.onclose = null; relayWs.close(); } catch {} relayWs = null; }
    wsConnected = false;
    updateWsStatusDot();
  }

  function updateWsStatusDot() {
    const dot = $('wsDot');
    if (!dot) return;
    dot.className = wsConnected ? 'dot on' : 'dot warn';
    dot.title = wsConnected ? t('wsConnected') : t('wsConnecting');
  }

  function watchFriendsPresence() {
    if (!relayWs || relayWs.readyState !== 1) return;
    const codes = state.friends.map(f => f.code).filter(Boolean);
    if (!codes.length) return;
    try { relayWs.send(JSON.stringify({ t: 'watch', codes })); } catch {}
  }

  function connectSockets() {
    if (!state.identity || !state.identity.code) return;
    closeSockets();
    const wsBase = normApi(state.apiBase).replace(/^http/i, 'ws');
    const qs = '?code=' + encodeURIComponent(state.identity.code)
      + (state.sessionToken ? '&token=' + encodeURIComponent(state.sessionToken) : '');

    const onDrop = () => {
      wsConnected = false;
      updateWsStatusDot();
      if (!state.identity || !state.identity.code) return;
      clearTimeout(reconnectTimer);
      reconnectTimer = setTimeout(async () => {
        if (!state.identity || !state.identity.code) return;
        if (state.sessionExpiresAt && Date.now() > state.sessionExpiresAt - 60000) {
          await authenticateSession().catch(() => {});
        }
        connectSockets();
      }, 3000);
    };

    try {
      signalWs = new WebSocket(wsBase + '/signal/ws' + qs);
      signalWs.onopen = () => {
        if (relayWs && relayWs.readyState === 1) { wsConnected = true; updateWsStatusDot(); }
      };
      signalWs.onmessage = ev => handleSignalMessage(ev.data);
      signalWs.onclose = onDrop;
      signalWs.onerror = () => {};

      relayWs = new WebSocket(wsBase + '/relay/ws' + qs);
      relayWs.onopen = () => {
        wsConnected = true;
        updateWsStatusDot();
        watchFriendsPresence();
      };
      relayWs.onmessage = ev => handleRelayMessage(ev.data);
      relayWs.onclose = onDrop;
      relayWs.onerror = () => {};
    } catch {
      onDrop();
    }

    wsPingTimer = setInterval(() => {
      const p = JSON.stringify({ t: 'ping', ts: Date.now() });
      try { if (signalWs && signalWs.readyState === 1) signalWs.send(p); } catch {}
      try { if (relayWs && relayWs.readyState === 1) relayWs.send(p); } catch {}
    }, 25000);

    heartbeatTimer = setInterval(() => {
      if (!state.identity || !state.identity.code) return;
      apiJson('/registry/heartbeat', {
        method: 'POST',
        headers: authHeaders(),
        body: JSON.stringify({ code: state.identity.code })
      }).catch(() => {});
    }, 30000);
  }

  function handleSignalMessage(raw) {
    let msg;
    try { msg = JSON.parse(raw); } catch { return; }
    if (!msg || typeof msg !== 'object') return;
    if (msg._sigId && signalWs && signalWs.readyState === 1) {
      try { signalWs.send(JSON.stringify({ t: 'signal-ack', ids: [msg._sigId], singleDevice: true })); } catch {}
    }
    const data = msg.data || {};
    if (data.t === 'friend-add' && data.from && data.from.fp) {
      const peer = data.from;
      const existing = state.friends.find(f => f.fp === peer.fp);
      if (existing) {
        if (peer.code) existing.code = peer.code;
        if (peer.nick) existing.nick = peer.nick;
        if (peer.pub && peer.pub.x25519) existing.pub = peer.pub;
        saveEphemeral();
        renderFriends();
        watchFriendsPresence();
        return;
      }
      if (!state.pendingReqs.some(r => r.fp === peer.fp)) {
        state.pendingReqs.push({
          fp: peer.fp,
          code: peer.code || '',
          nick: peer.nick || peer.fp.slice(0, 8),
          pub: peer.pub || null
        });
        saveEphemeral();
        renderPendingReqs();
        showToast((state.lang === 'zh' ? '收到好友通知：' : 'Incoming friend request: ') + (peer.nick || peer.fp), 'ok');
      }
    }
  }

  async function handleRelayMessage(raw) {
    let msg;
    try { msg = JSON.parse(raw); } catch { return; }
    if (!msg || typeof msg !== 'object') return;
    const data = msg.data || {};

    if (msg.from === '__server__') {
      if (data.t === 'presence' && data.code) {
        const f = state.friends.find(x => x.code === data.code);
        if (f) { f.online = !!data.online; renderFriends(); if (state.activeChatId === f.fp) renderChatPane(); }
      } else if (data.t === 'presence-batch' && data.online) {
        for (const f of state.friends) {
          if (f.code && Object.prototype.hasOwnProperty.call(data.online, f.code)) {
            f.online = !!data.online[f.code];
          }
        }
        renderFriends();
      }
      return;
    }

    if (data.t === 'relay' && data.env && msg.from) {
      let friend = state.friends.find(f => f.fp === msg.from);
      if (!friend) {
        const req = state.pendingReqs.find(r => r.fp === msg.from);
        if (req && req.pub && req.pub.x25519) {
          acceptFriendReq(req.fp, true);
          friend = state.friends.find(f => f.fp === msg.from);
        }
      }
      if (!friend || !friend.pub || !friend.pub.x25519) return;
      try {
        const obj = await decryptPayload(friend.fp, friend.pub.x25519, data.env);
        if (!obj || typeof obj !== 'object') return;
        if (obj.t === 'msg') {
          const list = state.messages[friend.fp] || (state.messages[friend.fp] = []);
          if (obj.id && list.some(m => m.id === obj.id)) return;
          const burnSec = Math.max(0, Number(obj.burnSec) || 0);
          const now = Date.now();
          list.push({
            id: obj.id || randomId('rx'),
            who: 'them',
            text: String(obj.text || ''),
            ts: Number(obj.ts) || now,
            burnSec,
            expiresAt: burnSec > 0 ? (now + burnSec * 1000) : 0,
            burned: false,
            via: 'relay'
          });
          if (state.activeChatId !== friend.fp) {
            friend.unread = (friend.unread || 0) + 1;
          }
          saveEphemeral();
          renderFriends();
          if (state.activeChatId === friend.fp) renderMessages();
          // Send delivered receipt (best-effort)
          if (obj.id && friend.code) {
            encryptPayload(friend.fp, friend.pub.x25519, { t: 'delivered', mids: [obj.id] })
              .then(env => apiJson('/relay/send', {
                method: 'POST',
                headers: authHeaders(),
                body: JSON.stringify({ to: friend.code, from: state.identity.fp, data: { t: 'relay', env } })
              }))
              .catch(() => {});
          }
        }
      } catch { /* ignore undecryptable envelope */ }
    }
  }

  /* ── Friends & Chat Operations ────────────────────────── */
  function acceptFriendReq(fp, silent = false) {
    const idx = state.pendingReqs.findIndex(r => r.fp === fp);
    if (idx < 0) return;
    const req = state.pendingReqs.splice(idx, 1)[0];
    if (!state.friends.some(f => f.fp === req.fp)) {
      state.friends.push({
        fp: req.fp,
        code: req.code,
        nick: req.nick || req.fp.slice(0, 8),
        pub: req.pub,
        online: true,
        unread: 0,
        addedAt: Date.now()
      });
    }
    if (!state.activeChatId) state.activeChatId = req.fp;
    saveEphemeral();
    renderPendingReqs();
    renderFriends();
    renderChatPane();
    watchFriendsPresence();
    if (!silent) showToast((state.lang === 'zh' ? '已接受好友：' : 'Accepted friend: ') + req.nick, 'ok');
  }

  function dismissFriendReq(fp) {
    state.pendingReqs = state.pendingReqs.filter(r => r.fp !== fp);
    saveEphemeral();
    renderPendingReqs();
  }

  async function addFriend() {
    let rawNick = $('inFriendNick').value.trim();
    let vc = $('inFriendVc').value.trim();
    if (rawNick.startsWith('cfw://')) {
      const parsed = parseCfwLink(rawNick);
      if (parsed && parsed.nick) {
        rawNick = parsed.nick;
        if (parsed.vc && !vc) vc = parsed.vc;
        $('inFriendNick').value = rawNick;
        $('inFriendVc').value = vc;
      }
    }
    if (!rawNick) return showToast(state.lang === 'zh' ? '请输入对方昵称' : 'Enter peer nickname', 'err');
    $('btnAddFriend').disabled = true;
    try {
      const vRes = await apiJson('/registry/verify', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ nick: rawNick, vc })
      });
      if (!vRes.ok || !vRes.data || !vRes.data.ok) {
        throw new Error((vRes.data && vRes.data.error) || ('HTTP ' + vRes.status));
      }
      const peer = vRes.data;
      if (peer.fp === state.identity.fp) {
        throw new Error(state.lang === 'zh' ? '不能添加自己为好友' : 'Cannot add yourself');
      }
      if (!peer.pub || !peer.pub.x25519) {
        throw new Error(state.lang === 'zh' ? '对方缺少 X25519 公钥' : 'Peer has no X25519 public key');
      }

      // Notify peer via POST /signal/notify-add
      await apiJson('/signal/notify-add', {
        method: 'POST',
        headers: authHeaders(),
        body: JSON.stringify({
          fromFp: state.identity.fp,
          fromCode: state.identity.code,
          fromNick: state.identity.nick,
          fromPub: state.identity.pub,
          toNick: peer.nick || rawNick,
          vc
        })
      }).catch(() => {});

      let existing = state.friends.find(f => f.fp === peer.fp);
      if (existing) {
        existing.code = peer.code;
        existing.nick = peer.nick || rawNick;
        existing.pub = peer.pub;
      } else {
        state.friends.push({
          fp: peer.fp,
          code: peer.code,
          nick: peer.nick || rawNick,
          pub: peer.pub,
          online: false,
          unread: 0,
          addedAt: Date.now()
        });
      }
      state.activeChatId = peer.fp;
      $('inFriendNick').value = '';
      $('inFriendVc').value = '';
      saveEphemeral();
      renderFriends();
      renderChatPane();
      watchFriendsPresence();
      $('sidebar').classList.remove('open');
      showToast((state.lang === 'zh' ? '已添加好友：' : 'Added friend: ') + (peer.nick || rawNick), 'ok');
    } catch (err) {
      showToast(String((err && err.message) || err), 'err');
    } finally {
      $('btnAddFriend').disabled = false;
    }
  }

  async function askAiBot(prompt, mode, targetChatId) {
    const list = state.messages[targetChatId] || (state.messages[targetChatId] = []);
    const res = await apiJson('/plugins/ai-bot/ask', {
      method: 'POST',
      headers: authHeaders(),
      body: JSON.stringify({
        mode,
        explicitTrigger: true,
        prompt,
        senderNick: (state.identity && state.identity.nick) || ''
      })
    });
    if (!res.ok || !res.data || !res.data.ok) {
      throw new Error((res.data && (res.data.reason || res.data.error)) || ('AI Bot HTTP ' + res.status));
    }
    list.push({
      id: randomId('bot'),
      who: 'bot',
      senderNick: res.data.botName || serverInfo.aiBotName || 'AI Bot',
      text: String(res.data.reply || ''),
      ts: Date.now(),
      burnSec: 0,
      expiresAt: 0,
      burned: false,
      via: (res.data.provider || 'ai') + (res.data.model ? ' · ' + res.data.model : '')
    });
    saveEphemeral();
    if (state.activeChatId === targetChatId) renderMessages({ forceBottom: true });
  }

  async function sendMessage() {
    const chatId = state.activeChatId;
    if (!chatId) return showToast(t('emptySelect'), 'err');
    const text = $('inMsg').value.trim();
    if (!text) return;

    $('inMsg').value = '';
    $('inMsg').style.height = 'auto';

    // Direct AI Bot Room
    if (chatId === AI_BOT_ID) {
      if (!serverInfo.aiBotEnabled) return showToast('ai-bot is not enabled on this server', 'err');
      const list = state.messages[AI_BOT_ID] || (state.messages[AI_BOT_ID] = []);
      list.push({ id: randomId('me'), who: 'me', text, ts: Date.now(), burnSec: 0, expiresAt: 0, burned: false, via: 'ai-bot' });
      saveEphemeral();
      renderMessages({ forceBottom: true });
      try {
        await askAiBot(text, 'dm-bot', AI_BOT_ID);
      } catch (err) {
        list.push({ id: randomId('sys'), who: 'sys', text: '⚠️ ' + String(err.message || err), ts: Date.now() });
        saveEphemeral();
        renderMessages({ forceBottom: true });
      }
      return;
    }

    const friend = state.friends.find(f => f.fp === chatId);
    if (!friend) return;

    // Explicit @bot trigger inside a chat when ai-bot is enabled
    const isExplicitBot = serverInfo.aiBotEnabled && /^@(?:bot|ai|助手)\\b/i.test(text);
    const burnSec = Number($('selBurn').value) || 0;
    const msgId = randomId('msg');
    const now = Date.now();
    const list = state.messages[friend.fp] || (state.messages[friend.fp] = []);

    const localEntry = {
      id: msgId,
      who: 'me',
      text,
      ts: now,
      burnSec,
      expiresAt: burnSec > 0 ? (now + burnSec * 1000) : 0,
      burned: false,
      via: 'sending'
    };
    list.push(localEntry);
    saveEphemeral();
    renderMessages({ forceBottom: true });

    try {
      const payload = { t: 'msg', id: msgId, text, ts: now };
      if (burnSec > 0) payload.burnSec = burnSec;
      const env = await encryptPayload(friend.fp, friend.pub.x25519, payload);
      const res = await apiJson('/relay/send', {
        method: 'POST',
        headers: authHeaders(),
        body: JSON.stringify({
          to: friend.code,
          from: state.identity.fp,
          data: { t: 'relay', env }
        })
      });
      if (!res.ok || !res.data || !res.data.ok) {
        throw new Error((res.data && res.data.error) || ('HTTP ' + res.status));
      }
      localEntry.via = res.data.delivered ? 'E2E · delivered' : 'E2E · sent (peer offline)';
      saveEphemeral();
      renderMessages();

      if (isExplicitBot) {
        await askAiBot(text, 'group', friend.fp);
      }
    } catch (err) {
      localEntry.via = 'error: ' + String((err && err.message) || err);
      saveEphemeral();
      renderMessages();
      showToast(String((err && err.message) || err), 'err');
    }
  }

  /* ── Burn-After-Read Timer Loop ───────────────────────── */
  function startBurnLoop() {
    clearInterval(burnTickTimer);
    burnTickTimer = setInterval(() => {
      const now = Date.now();
      let mutated = false;
      let activeExpired = false;
      for (const [cid, list] of Object.entries(state.messages || {})) {
        if (!Array.isArray(list)) continue;
        for (const m of list) {
          if (m && !m.burned && m.expiresAt > 0 && now >= m.expiresAt) {
            m.text = '';
            m.burned = true;
            mutated = true;
            if (cid === state.activeChatId) activeExpired = true;
          }
        }
      }
      if (mutated) saveEphemeral();
      if (!state.activeChatId) return;
      // 只有消息真正到期被删除时才重绘；倒计时仅原地更新 data-exp 节点文本
      if (activeExpired) { renderMessages(); return; }
      const pills = document.querySelectorAll('#msgList .burn-pill[data-exp]');
      for (const el of pills) {
        const exp = Number(el.getAttribute('data-exp')) || 0;
        const rem = Math.max(0, Math.ceil((exp - now) / 1000));
        el.textContent = '🔥 ' + rem + 's';
      }
    }, 1000);
  }

  /* ── Rendering ────────────────────────────────────────── */
  function enterMessengerView() {
    $('viewSetup').style.display = 'none';
    $('viewChat').style.display = '';
    $('meNick').textContent = state.identity.nick || '—';
    $('meCode').textContent = state.identity.code || '—';
    $('meVc').textContent = state.identity.vc || '—';
    $('meFp').textContent = state.identity.fp || '—';
    $('selBurn').value = String(state.burnSec || 0);
    renderPendingReqs();
    renderFriends();
    renderChatPane();
    connectSockets();
    startBurnLoop();
  }

  function renderPendingReqs() {
    const box = $('pendingReqs');
    if (!state.pendingReqs.length) {
      box.className = 'pending-reqs';
      box.innerHTML = '';
      return;
    }
    box.className = 'pending-reqs show';
    box.innerHTML = state.pendingReqs.map(r => (
      '<div class="req-item">'
      + '<div><strong>' + esc(r.nick) + '</strong> <span class="muted">(' + esc(t('incomingReq')) + ')</span></div>'
      + '<div style="display:flex;gap:4px">'
      + '<button class="btn sm ok" data-accept-fp="' + esc(r.fp) + '">' + esc(t('acceptBtn')) + '</button>'
      + '<button class="btn sm" data-dismiss-fp="' + esc(r.fp) + '">' + esc(t('ignoreBtn')) + '</button>'
      + '</div></div>'
    )).join('');
  }

  function renderFriends() {
    const list = $('friendList');
    const rows = [];
    if (serverInfo.aiBotEnabled) {
      const active = state.activeChatId === AI_BOT_ID ? ' active' : '';
      rows.push(
        '<div class="friend-item' + active + '" data-chat-id="' + AI_BOT_ID + '">'
        + '<div class="friend-main">'
        + '<div class="friend-name">🤖 ' + esc(serverInfo.aiBotName || t('aiBotName')) + ' <span class="pill warn">AI</span></div>'
        + '<div class="friend-sub">' + esc(t('aiBotSub')) + '</div>'
        + '</div></div>'
      );
    }
    for (const f of state.friends) {
      const active = state.activeChatId === f.fp ? ' active' : '';
      const msgs = state.messages[f.fp] || [];
      const last = msgs.length ? msgs[msgs.length - 1] : null;
      const preview = last ? (last.burned ? t('burnedText') : last.text) : (f.code || f.fp);
      rows.push(
        '<div class="friend-item' + active + '" data-chat-id="' + esc(f.fp) + '">'
        + '<div class="friend-main">'
        + '<div class="friend-name"><span class="dot ' + (f.online ? 'on' : '') + '"></span>' + esc(f.nick) + '</div>'
        + '<div class="friend-sub">' + esc(preview) + '</div>'
        + '</div>'
        + (f.unread > 0 ? '<span class="unread-badge">' + esc(f.unread) + '</span>' : '')
        + '</div>'
      );
    }
    if (!rows.length) {
      rows.push('<div style="padding:18px 10px;text-align:center;color:var(--muted);font-size:12px">' + esc(t('emptySelect')) + '</div>');
    }
    list.innerHTML = rows.join('');
  }

  function renderChatPane() {
    const cid = state.activeChatId;
    if (!cid) {
      $('chatTitle').textContent = state.lang === 'zh' ? '无痕临时云 App' : 'Ephemeral Cloud App';
      $('chatSub').textContent = 'X25519 + AES-256-GCM';
      $('chatEncBadge').textContent = '🔒 E2E';
      $('chatEncBadge').className = 'pill ok';
      $('botWarnBar').className = 'bot-warn-bar';
      $('composerHint').textContent = serverInfo.aiBotEnabled ? t('botTip') : '';
      $('inMsg').placeholder = t('msgPlaceholder');
      renderMessages({ forceBottom: true });
      return;
    }
    if (cid === AI_BOT_ID) {
      $('chatTitle').textContent = '🤖 ' + (serverInfo.aiBotName || t('aiBotName'));
      $('chatSub').textContent = t('aiBotSub');
      $('chatEncBadge').textContent = '⚠️ Non-E2E AI';
      $('chatEncBadge').className = 'pill warn';
      $('botWarnBar').className = 'bot-warn-bar show';
      $('composerHint').textContent = 'explicitTrigger: true';
      $('inMsg').placeholder = t('botPlaceholder');
      renderMessages({ forceBottom: true });
      return;
    }
    const f = state.friends.find(x => x.fp === cid);
    if (!f) { state.activeChatId = null; return renderChatPane(); }
    f.unread = 0;
    $('chatTitle').textContent = f.nick;
    $('chatSub').textContent = (f.online ? '● Online · ' : '○ Offline · ') + (f.code || '') + ' · ' + f.fp;
    $('chatEncBadge').textContent = '🔒 E2E';
    $('chatEncBadge').className = 'pill ok';
    $('botWarnBar').className = serverInfo.aiBotEnabled ? 'bot-warn-bar show' : 'bot-warn-bar';
    $('composerHint').textContent = serverInfo.aiBotEnabled ? t('botTip') : 'X25519 + AES-256-GCM';
    $('inMsg').placeholder = t('msgPlaceholder');
    renderMessages({ forceBottom: true });
  }

  function fmtTime(ts) {
    try {
      const d = new Date(Number(ts) || Date.now());
      return String(d.getHours()).padStart(2, '0') + ':' + String(d.getMinutes()).padStart(2, '0');
    } catch { return ''; }
  }

  function renderMessages(opts) {
    const forceBottom = !!(opts && opts.forceBottom);
    const box = $('msgList');
    const wasAtBottom = !!box && (box.scrollHeight - box.scrollTop - box.clientHeight < 48);
    const cid = state.activeChatId;
    if (!cid) {
      box.innerHTML = '<div class="empty-chat"><div style="font-size:32px">🫧</div><div>' + esc(t('emptySelect')) + '</div></div>';
      return;
    }
    const msgs = state.messages[cid] || [];
    if (!msgs.length) {
      box.innerHTML = '<div class="empty-chat"><div style="font-size:28px">' + (cid === AI_BOT_ID ? '🤖' : '🔒') + '</div><div>' + esc(t('emptyMsgs')) + '</div></div>';
      return;
    }
    const now = Date.now();
    box.innerHTML = msgs.map(m => {
      const cls = m.who || 'them';
      const bodyText = m.burned ? t('burnedText') : m.text;
      let burnHtml = '';
      if (!m.burned && m.expiresAt > 0) {
        const rem = Math.max(0, Math.ceil((m.expiresAt - now) / 1000));
        burnHtml = '<span class="burn-pill" data-exp="' + Number(m.expiresAt) + '">🔥 ' + rem + 's</span>';
      }
      const senderTag = (cls === 'bot' && m.senderNick) ? '<strong>' + esc(m.senderNick) + '</strong> ' : '';
      return '<div class="msg-row ' + esc(cls) + '">'
        + '<div class="msg-bubble' + (m.burned ? ' burned' : '') + '">' + esc(bodyText) + '</div>'
        + (cls !== 'sys'
          ? '<div class="msg-meta">' + senderTag + '<span>' + esc(fmtTime(m.ts)) + '</span>'
            + (m.via ? '<span>· ' + esc(m.via) + '</span>' : '')
            + burnHtml + '</div>'
          : '')
        + '</div>';
    }).join('');
    // 仅在用户原本贴底或发送新消息时自动滚底，允许稳定向上翻看历史
    if (forceBottom || wasAtBottom) box.scrollTop = box.scrollHeight;
  }

  /* ── Panic Wipe ───────────────────────────────────────── */
  function panicWipe() {
    closeSockets();
    clearInterval(burnTickTimer); burnTickTimer = null;
    aesKeyCache.clear();
    emailTicket = '';
    verifiedEmail = '';
    pendingDeepLinkFriend = null;
    const prevLang = state.lang;
    try { sessionStorage.removeItem(SESSION_KEY); sessionStorage.clear(); } catch {}
    state = freshState();
    state.lang = prevLang;
    $('viewChat').style.display = 'none';
    $('viewSetup').style.display = '';
    $('inServerUrl').value = state.apiBase;
    $('inNick').value = '';
    $('inVc').value = randomDigits(4);
    $('inInviteCode').value = '';
    $('inEmail').value = '';
    $('inEmailOtp').value = '';
    $('gateEmailStatus').style.display = 'none';
    $('setupErr').style.display = 'none';
    $('msgList').innerHTML = '';
    $('friendList').innerHTML = '';
    $('pendingReqs').innerHTML = '';
    showToast(t('wipedToast'), 'ok');
    inspectServer();
  }

  /* ── Event Wiring ─────────────────────────────────────── */
  $('btnLang').addEventListener('click', () => {
    state.lang = state.lang === 'zh' ? 'en' : 'zh';
    saveEphemeral();
    applyLang();
  });
  $('btnPanicWipe').addEventListener('click', panicWipe);
  $('btnReloadServer').addEventListener('click', inspectServer);
  $('btnEmailStep').addEventListener('click', handleEmailStep);
  $('btnVerifyOtp').addEventListener('click', handleVerifyOtp);
  $('btnStartSession').addEventListener('click', startEphemeralSession);
  $('btnAddFriend').addEventListener('click', addFriend);
  $('btnSend').addEventListener('click', sendMessage);
  $('selBurn').addEventListener('change', () => {
    state.burnSec = Number($('selBurn').value) || 0;
    saveEphemeral();
  });
  $('btnToggleSidebar').addEventListener('click', () => {
    $('sidebar').classList.toggle('open');
  });
  $('btnCopyInvite').addEventListener('click', async () => {
    if (!state.identity) return;
    const cfw = 'cfw://friend?nick=' + encodeURIComponent(state.identity.nick || '')
      + '&vc=' + encodeURIComponent(state.identity.vc || '')
      + '&api=' + encodeURIComponent(state.apiBase);
    const shareUrl = normApi(state.apiBase) + '/app#cfw=' + encodeURIComponent(cfw);
    try {
      await navigator.clipboard.writeText(shareUrl);
      showToast(t('copiedToast'), 'ok');
    } catch {
      prompt('Copy share link:', shareUrl);
    }
  });
  $('inMsg').addEventListener('keydown', ev => {
    if (ev.key === 'Enter' && !ev.shiftKey) {
      ev.preventDefault();
      sendMessage();
    }
  });
  $('friendList').addEventListener('click', ev => {
    const item = ev.target.closest('[data-chat-id]');
    if (!item) return;
    state.activeChatId = item.getAttribute('data-chat-id');
    saveEphemeral();
    renderFriends();
    renderChatPane();
    $('sidebar').classList.remove('open');
  });
  $('pendingReqs').addEventListener('click', ev => {
    const acc = ev.target.closest('[data-accept-fp]');
    if (acc) return acceptFriendReq(acc.getAttribute('data-accept-fp'));
    const dis = ev.target.closest('[data-dismiss-fp]');
    if (dis) return dismissFriendReq(dis.getAttribute('data-dismiss-fp'));
  });

  /* ── Boot ─────────────────────────────────────────────── */
  const restored = loadEphemeral();
  $('inServerUrl').value = state.apiBase;
  $('inVc').value = randomDigits(4);
  applyLang();
  applyHashPrefill();
  inspectServer();
  if (restored && state.identity && state.identity.code && state.identity.privateJwk) {
    enterMessengerView();
  }
})();
</script>
</body>
</html>
`;

export default WEB_APP_HTML;
