// Chat for World · 内置产品官网与实时节点名片页（GET /，仅 center 节点提供）
// 严守双底座零 node:* 铁律 & 零 Cookie / 零 localStorage / 零外部 CDN 依赖。

function escHtml(v) {
  return String(v ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

export function renderLandingHtml(opts = {}) {
  const nodeId = escHtml(opts.nodeId || 'cfw-node');
  const nodeName = escHtml(opts.nodeName || 'Chat for World');
  const serverVersion = escHtml(opts.serverVersion || '0.36');
  const protocolVersion = escHtml(opts.protocolVersion || 2);
  const repo = escHtml(opts.repo || 'leleou209/chat-for-world');
  const coreMode = opts.coreMode === 'shell' ? 'shell' : 'full';
  const encryptedGate = Boolean(opts.encryptedGate);
  const repoUrl = `https://github.com/${repo}`;
  const releasesUrl = `${repoUrl}/releases/latest`;
  const deployDocUrl = `${repoUrl}/blob/master/docs/DEPLOYMENT.md`;
  const releaseOpsUrl = `${repoUrl}/blob/master/docs/release-ops.md`;

  const initialBadgeZh = coreMode === 'shell'
    ? '📌 当前节点：空核挂件 · 官方评分板'
    : (encryptedGate ? '🔒 当前节点：加密聊天核 · 纯绿零留存' : '🌐 当前节点：开放聊天核 · 纯绿零留存');

  return `<!DOCTYPE html>
<html lang="zh-CN">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover" />
<title>Chat for World — 端到端加密 · 零明文留存的开源即时通讯</title>
<meta name="description" content="Chat for World：极轻服务器、本地优先、端到端加密、零明文留存、可热插拔 Mod 的开源即时通讯与联邦微服务器体系。" />
<link rel="icon" href="data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 64 64'%3E%3Cdefs%3E%3ClinearGradient id='g' x1='0' y1='0' x2='1' y2='1'%3E%3Cstop offset='0%25' stop-color='%230ea5e9'/%3E%3Cstop offset='100%25' stop-color='%232563eb'/%3E%3C/linearGradient%3E%3C/defs%3E%3Crect width='64' height='64' rx='18' fill='url(%23g)'/%3E%3Cpath d='M16 36c0-9 8-15 18-15 8 0 14 4 15 11 3-1 5-4 6-7 1 5-1 10-5 13-3 5-10 8-17 8-10 0-17-4-17-10z' fill='%23fff'/%3E%3Ccircle cx='28' cy='32' r='2.4' fill='%230f172a'/%3E%3C/svg%3E" />
<style>
  :root {
    --bg: #f6f9fe;
    --bg-accent: radial-gradient(1100px 540px at 15% -10%, rgba(14,165,233,.16), transparent 60%),
                 radial-gradient(900px 480px at 88% 0%, rgba(37,99,235,.13), transparent 58%);
    --surface: rgba(255, 255, 255, .86);
    --surface-solid: #ffffff;
    --border: rgba(15, 23, 42, .09);
    --border-strong: rgba(37, 99, 235, .24);
    --text: #0f172a;
    --muted: #475569;
    --subtle: #64748b;
    --primary: #2563eb;
    --primary-2: #0ea5e9;
    --primary-soft: rgba(37, 99, 235, .09);
    --green: #059669;
    --green-soft: rgba(5, 150, 105, .10);
    --amber: #d97706;
    --amber-soft: rgba(217, 119, 6, .11);
    --shadow-sm: 0 2px 10px rgba(15, 23, 42, .05);
    --shadow-md: 0 14px 36px rgba(15, 23, 42, .08);
    --radius: 18px;
    --radius-sm: 12px;
  }
  @media (prefers-color-scheme: dark) {
    :root {
      --bg: #08101e;
      --bg-accent: radial-gradient(1000px 520px at 15% -10%, rgba(14,165,233,.18), transparent 60%),
                   radial-gradient(860px 460px at 88% 0%, rgba(59,130,246,.16), transparent 58%);
      --surface: rgba(15, 23, 42, .78);
      --surface-solid: #0f172a;
      --border: rgba(148, 163, 184, .15);
      --border-strong: rgba(56, 189, 248, .35);
      --text: #f1f5f9;
      --muted: #cbd5e1;
      --subtle: #94a3b8;
      --primary: #38bdf8;
      --primary-2: #3b82f6;
      --primary-soft: rgba(56, 189, 248, .12);
      --green: #34d399;
      --green-soft: rgba(52, 211, 153, .12);
      --amber: #fbbf24;
      --amber-soft: rgba(251, 191, 36, .14);
      --shadow-sm: 0 2px 12px rgba(0, 0, 0, .28);
      --shadow-md: 0 16px 40px rgba(0, 0, 0, .42);
    }
  }
  * { box-sizing: border-box; }
  html { scroll-behavior: smooth; }
  body {
    margin: 0;
    min-height: 100vh;
    font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", "PingFang SC", "Hiragino Sans GB", "Microsoft YaHei", Roboto, sans-serif;
    color: var(--text);
    background-color: var(--bg);
    background-image: var(--bg-accent);
    background-attachment: fixed;
    line-height: 1.6;
    -webkit-font-smoothing: antialiased;
  }
  a { color: var(--primary); text-decoration: none; }
  a:hover { text-decoration: underline; }
  .wrap { max-width: 1080px; margin: 0 auto; padding: 0 20px; }

  /* Sticky Top Nav */
  .nav {
    position: sticky; top: 0; z-index: 30;
    backdrop-filter: blur(16px); -webkit-backdrop-filter: blur(16px);
    background: var(--surface);
    border-bottom: 1px solid var(--border);
  }
  .nav-inner {
    display: flex; align-items: center; justify-content: space-between;
    gap: 14px; height: 64px;
  }
  .brand {
    display: inline-flex; align-items: center; gap: 10px;
    font-weight: 800; font-size: 17px; letter-spacing: -.01em; color: var(--text);
  }
  .brand:hover { text-decoration: none; }
  .brand svg { width: 32px; height: 32px; flex: none; border-radius: 9px; box-shadow: var(--shadow-sm); }
  .ver-pill {
    font-size: 12px; font-weight: 700; padding: 2px 8px; border-radius: 999px;
    background: var(--primary-soft); color: var(--primary);
  }
  .nav-links { display: flex; align-items: center; gap: 18px; font-size: 14px; font-weight: 500; }
  .nav-links a { color: var(--muted); }
  .nav-links a:hover { color: var(--text); text-decoration: none; }
  .nav-actions { display: flex; align-items: center; gap: 8px; }
  .btn-ghost {
    border: 1px solid var(--border); background: transparent; color: var(--text);
    border-radius: 10px; padding: 6px 12px; font-size: 13px; font-weight: 600;
    cursor: pointer; transition: .15s ease;
  }
  .btn-ghost:hover { border-color: var(--border-strong); background: var(--primary-soft); text-decoration: none; }

  /* Hero */
  .hero { padding: 62px 0 38px; text-align: center; }
  .hero-badge {
    display: inline-flex; align-items: center; gap: 8px;
    padding: 6px 14px; border-radius: 999px; font-size: 13px; font-weight: 600;
    background: var(--surface); border: 1px solid var(--border);
    box-shadow: var(--shadow-sm); color: var(--text); margin-bottom: 20px;
  }
  .dot {
    width: 8px; height: 8px; border-radius: 50%; background: var(--green);
    box-shadow: 0 0 0 4px var(--green-soft); display: inline-block;
  }
  .hero h1 {
    margin: 0 auto 16px; max-width: 820px;
    font-size: clamp(30px, 5vw, 48px); line-height: 1.16; letter-spacing: -.025em; font-weight: 850;
  }
  .grad-text {
    background: linear-gradient(125deg, var(--primary-2), var(--primary));
    -webkit-background-clip: text; background-clip: text; color: transparent;
  }
  .hero-sub {
    margin: 0 auto 28px; max-width: 680px; font-size: 16px; color: var(--muted);
  }
  .hero-cta { display: flex; flex-wrap: wrap; justify-content: center; gap: 12px; }
  .btn {
    display: inline-flex; align-items: center; justify-content: center; gap: 8px;
    padding: 12px 22px; border-radius: 13px; font-size: 15px; font-weight: 700;
    border: 1px solid transparent; cursor: pointer; transition: transform .14s ease, box-shadow .14s ease, background .14s ease;
  }
  .btn:hover { transform: translateY(-1px); text-decoration: none; }
  .btn-primary {
    background: linear-gradient(135deg, var(--primary-2), var(--primary));
    color: #fff; box-shadow: 0 10px 24px rgba(37, 99, 235, .28);
  }
  .btn-primary:hover { box-shadow: 0 14px 28px rgba(37, 99, 235, .36); }
  .btn-secondary {
    background: var(--surface-solid); color: var(--text);
    border-color: var(--border); box-shadow: var(--shadow-sm);
  }
  .btn-secondary:hover { border-color: var(--border-strong); }

  /* Sections & Cards */
  section { padding: 28px 0; }
  .sec-head {
    display: flex; flex-wrap: wrap; align-items: baseline; justify-content: space-between;
    gap: 10px; margin-bottom: 18px;
  }
  .sec-head h2 { margin: 0; font-size: 23px; font-weight: 800; letter-spacing: -.015em; }
  .sec-head p { margin: 0; font-size: 14px; color: var(--subtle); }
  .card {
    background: var(--surface);
    backdrop-filter: blur(14px); -webkit-backdrop-filter: blur(14px);
    border: 1px solid var(--border);
    border-radius: var(--radius);
    padding: 22px;
    box-shadow: var(--shadow-sm);
  }
  .grid-2 { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 16px; }
  .grid-3 { display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: 16px; }
  .grid-4 { display: grid; grid-template-columns: repeat(4, minmax(0, 1fr)); gap: 16px; }

  /* Live Node Card */
  .endpoint-box {
    display: flex; align-items: center; justify-content: space-between; gap: 10px;
    padding: 12px 14px; border-radius: var(--radius-sm);
    background: var(--surface-solid); border: 1px solid var(--border);
    margin: 12px 0 16px;
  }
  .endpoint-url {
    font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace;
    font-size: 14px; font-weight: 700; word-break: break-all; color: var(--primary);
  }
  .kv-grid { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 10px; }
  .kv {
    padding: 10px 12px; border-radius: 12px; background: var(--surface-solid);
    border: 1px solid var(--border);
  }
  .kv-k { font-size: 12px; color: var(--subtle); margin-bottom: 2px; }
  .kv-v { font-size: 14px; font-weight: 700; }
  .pill {
    display: inline-flex; align-items: center; gap: 5px;
    padding: 3px 9px; border-radius: 999px; font-size: 12px; font-weight: 700;
  }
  .pill-green { background: var(--green-soft); color: var(--green); }
  .pill-amber { background: var(--amber-soft); color: var(--amber); }
  .pill-blue { background: var(--primary-soft); color: var(--primary); }

  /* Steps */
  .step-list { list-style: none; padding: 0; margin: 14px 0 0; display: grid; gap: 12px; }
  .step-list li {
    display: flex; gap: 12px; align-items: flex-start;
    padding: 11px 13px; border-radius: 12px; background: var(--surface-solid);
    border: 1px solid var(--border); font-size: 14px;
  }
  .step-num {
    width: 24px; height: 24px; flex: none; border-radius: 8px;
    display: inline-flex; align-items: center; justify-content: center;
    background: var(--primary-soft); color: var(--primary); font-weight: 800; font-size: 13px;
  }

  /* Downloads */
  .dl-card { display: flex; flex-direction: column; justify-content: space-between; gap: 14px; }
  .dl-head { display: flex; align-items: center; justify-content: space-between; gap: 8px; }
  .dl-title { font-size: 17px; font-weight: 800; margin: 0; }
  .dl-desc { font-size: 13px; color: var(--muted); margin: 6px 0 0; }
  .dl-links { display: flex; flex-direction: column; gap: 8px; }
  .dl-btn {
    display: flex; align-items: center; justify-content: space-between; gap: 8px;
    padding: 10px 13px; border-radius: 11px; font-size: 13px; font-weight: 700;
    background: var(--surface-solid); border: 1px solid var(--border); color: var(--text);
    transition: .14s ease;
  }
  .dl-btn:hover { border-color: var(--border-strong); background: var(--primary-soft); text-decoration: none; }
  .dl-btn.primary { background: linear-gradient(135deg, var(--primary-2), var(--primary)); color: #fff; border-color: transparent; }
  .dl-btn.primary:hover { filter: brightness(1.06); }
  .dl-meta { font-size: 11px; opacity: .78; font-weight: 600; font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace; }
  .notice-box {
    margin-top: 14px; padding: 13px 16px; border-radius: 13px;
    background: var(--amber-soft); border: 1px solid rgba(217, 119, 6, .24);
    font-size: 13px; color: var(--text);
  }
  .notes-box {
    margin-top: 14px; padding: 14px 16px; border-radius: 13px;
    background: var(--surface-solid); border: 1px solid var(--border);
    font-size: 13px; color: var(--muted);
  }

  /* Features */
  .feat-icon {
    width: 38px; height: 38px; border-radius: 11px;
    display: inline-flex; align-items: center; justify-content: center;
    background: var(--primary-soft); font-size: 19px; margin-bottom: 10px;
  }
  .feat h3 { margin: 0 0 6px; font-size: 16px; font-weight: 800; }
  .feat p { margin: 0; font-size: 13.5px; color: var(--muted); }

  /* Scoreboard list */
  .sb-list { display: grid; gap: 10px; margin-top: 12px; }
  .sb-item {
    display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: 12px;
    padding: 14px 16px; border-radius: 14px; background: var(--surface-solid);
    border: 1px solid var(--border);
  }
  .sb-name { font-weight: 800; font-size: 15px; }
  .sb-url { font-size: 13px; color: var(--primary); font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace; }

  /* Footer */
  footer {
    margin-top: 34px; padding: 28px 0 46px;
    border-top: 1px solid var(--border);
    font-size: 13px; color: var(--subtle);
  }
  .foot-inner { display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: 14px; }
  .foot-links { display: flex; flex-wrap: wrap; gap: 16px; }

  /* Toast */
  .toast {
    position: fixed; left: 50%; bottom: 26px; transform: translate(-50%, 16px);
    background: #0f172a; color: #f8fafc; padding: 10px 18px; border-radius: 999px;
    font-size: 13px; font-weight: 600; opacity: 0; pointer-events: none;
    transition: .2s ease; box-shadow: var(--shadow-md); z-index: 60;
  }
  .toast.show { opacity: 1; transform: translate(-50%, 0); }

  @media (max-width: 900px) {
    .grid-3, .grid-4 { grid-template-columns: repeat(2, minmax(0, 1fr)); }
    .nav-links { display: none; }
  }
  @media (max-width: 640px) {
    .grid-2, .grid-3, .grid-4, .kv-grid { grid-template-columns: 1fr; }
    .hero { padding: 40px 0 24px; }
    .card { padding: 18px; }
  }
</style>
</head>
<body>
  <header class="nav">
    <div class="wrap nav-inner">
      <a class="brand" href="#top">
        <svg viewBox="0 0 64 64" aria-hidden="true">
          <defs>
            <linearGradient id="cfwGrad" x1="0" y1="0" x2="1" y2="1">
              <stop offset="0%" stop-color="#0ea5e9" />
              <stop offset="100%" stop-color="#2563eb" />
            </linearGradient>
          </defs>
          <rect width="64" height="64" rx="18" fill="url(#cfwGrad)" />
          <path d="M15 37c0-9.5 8.2-15.5 18.5-15.5 8 0 14 4.2 15.2 11 3-1 5.2-3.8 6.3-7.2 1 5.2-1.2 10.6-5.2 13.6-3.2 5-10.2 8.1-17.8 8.1-10 0-17-4.2-17-10z" fill="#ffffff" />
          <circle cx="27.5" cy="32.5" r="2.5" fill="#0f172a" />
          <circle cx="28.3" cy="31.7" r="0.8" fill="#ffffff" />
        </svg>
        <span>Chat for World</span>
        <span class="ver-pill" id="navVer">v${serverVersion}</span>
      </a>
      <nav class="nav-links" aria-label="Navigation">
        <a href="#download" data-i18n="navDownload">下载客户端</a>
        <a href="#node" data-i18n="navNode">当前服务器</a>
        <a href="#principles" data-i18n="navPrinciples">核心架构</a>
        <a href="${deployDocUrl}" target="_blank" rel="noopener noreferrer" data-i18n="navSelfHost">自建指南</a>
      </nav>
      <div class="nav-actions">
        <button class="btn-ghost" id="langBtn" type="button">EN</button>
        <a class="btn-ghost" href="${repoUrl}" target="_blank" rel="noopener noreferrer">GitHub</a>
      </div>
    </div>
  </header>

  <main id="top" class="wrap">
    <section class="hero">
      <div class="hero-badge">
        <span class="dot"></span>
        <span id="heroBadgeText">${initialBadgeZh}</span>
      </div>
      <h1 data-i18n-html="heroTitle">极轻服务器，无限身份，<br /><span class="grad-text">真正零明文留存</span>的加密通讯。</h1>
      <p class="hero-sub" data-i18n="heroSub">
        Chat for World 是一款本地优先、端到端加密（X25519 + AES-256-GCM）、开源可自建的即时通讯与联邦微服务器体系。无需手机号与邮箱，本地身份与多个云端服务器马甲物理隔离。
      </p>
      <div class="hero-cta">
        <a class="btn btn-primary" href="#download" data-i18n="ctaDownload">立即下载客户端</a>
        <button class="btn btn-secondary" id="copyOriginHero" type="button" data-i18n="ctaCopyNode">复制本服地址接入</button>
        <a class="btn btn-secondary" href="${repoUrl}" target="_blank" rel="noopener noreferrer" data-i18n="ctaGithub">查看开源代码</a>
      </div>
    </section>

    <section id="node">
      <div class="sec-head">
        <h2 data-i18n="nodeSectionTitle">当前在线节点名片</h2>
        <p id="nodeSubtitle" data-i18n="nodeSectionSub">实时读取本节点 /health 状态 · 零 Cookie 零追踪</p>
      </div>
      <div class="grid-2">
        <div class="card">
          <div style="display:flex;align-items:center;justify-content:space-between;gap:10px;flex-wrap:wrap;">
            <strong id="nodeTitle" style="font-size:17px;">${nodeName}</strong>
            <span class="pill pill-green" id="privacyPill" data-i18n="badgeClean">纯绿零留存核心</span>
          </div>
          <div class="endpoint-box">
            <span class="endpoint-url" id="originText"></span>
            <button class="btn-ghost" id="copyOriginCard" type="button" data-i18n="btnCopy">复制地址</button>
          </div>
          <div class="kv-grid">
            <div class="kv">
              <div class="kv-k" data-i18n="kvCoreMode">核心模式</div>
              <div class="kv-v" id="kvCoreModeVal">${coreMode === 'shell' ? '空核挂件（无会话）' : '完整 IM 聊天核'}</div>
            </div>
            <div class="kv">
              <div class="kv-k" data-i18n="kvAccessMode">准入策略</div>
              <div class="kv-v" id="kvAccessVal">${encryptedGate ? '🔒 加密核（需入服密钥）' : '🌐 开放接入'}</div>
            </div>
            <div class="kv">
              <div class="kv-k" data-i18n="kvVersion">服务版本 / 协议</div>
              <div class="kv-v" id="kvVersionVal">v${serverVersion} · Protocol v${protocolVersion}</div>
            </div>
            <div class="kv">
              <div class="kv-k" data-i18n="kvRuntime">节点标识 / 运行时</div>
              <div class="kv-v" id="kvRuntimeVal">${nodeId}</div>
            </div>
          </div>
        </div>

        <div class="card">
          <strong style="font-size:17px;" data-i18n="guideTitle">3 步接入本服务器</strong>
          <p style="margin:4px 0 0;font-size:13px;color:var(--subtle);" id="guideHint" data-i18n="guideSub">
            本服与你的本地工作区完全隔离，可随时新建独立马甲或退出。
          </p>
          <ol class="step-list" id="guideSteps">
            <li>
              <span class="step-num">1</span>
              <span data-i18n="step1">在下方下载 Windows / Android / Linux 客户端并打开，先拥有一个纯本地隐私工作区。</span>
            </li>
            <li>
              <span class="step-num">2</span>
              <span data-i18n="step2">点击客户端「＋ 加入云端服务器」，粘贴左侧的本服 HTTPS 地址。</span>
            </li>
            <li>
              <span class="step-num">3</span>
              <span id="step3Text" data-i18n="step3">若节点为加密核，填入管理员分发的入服密钥（客户端仅提交零明文 HMAC-SHA256 挑战证明），立即分配路由号开聊。</span>
            </li>
          </ol>
        </div>
      </div>

      <div class="card" id="scoreboardCard" style="margin-top:16px;display:none;">
        <div style="display:flex;align-items:center;justify-content:space-between;gap:10px;flex-wrap:wrap;">
          <div>
            <strong style="font-size:17px;" data-i18n="sbTitle">官方评分板 · 已接入服务器</strong>
            <div style="font-size:13px;color:var(--subtle);" data-i18n="sbSub">实时读取 /scoreboard · 清晰标注是否加密核与信任评分</div>
          </div>
          <span class="pill pill-blue" id="sbCount">0</span>
        </div>
        <div class="sb-list" id="sbList"></div>
      </div>
    </section>

    <section id="download">
      <div class="sec-head">
        <h2 data-i18n="dlSectionTitle">下载客户端与安全校验</h2>
        <p id="dlVersionMeta" data-i18n="dlSectionSub">官方 Ed25519 签名清单 + SHA-256 逐字节校验</p>
      </div>
      <div class="grid-3">
        <div class="card dl-card">
          <div>
            <div class="dl-head">
              <h3 class="dl-title">Windows</h3>
              <span class="pill pill-blue">Electron</span>
            </div>
            <p class="dl-desc" data-i18n="dlWinDesc">提供 NSIS 一键安装版、免安装便携版与压缩包，支持多本地账号启动切换。</p>
          </div>
          <div class="dl-links" id="dlWinLinks">
            <a class="dl-btn primary" href="${releasesUrl}" target="_blank" rel="noopener noreferrer">
              <span data-i18n="dlLatest">前往 GitHub Releases 下载</span>
              <span class="dl-meta">v${serverVersion}</span>
            </a>
          </div>
        </div>

        <div class="card dl-card">
          <div>
            <div class="dl-head">
              <h3 class="dl-title">Android</h3>
              <span class="pill pill-green">Release APK</span>
            </div>
            <p class="dl-desc" data-i18n="dlAndDesc">原生 WebSocket/HTTP 桥接与 Keystore 密钥保护，支持覆盖升级保留全部本地密钥与聊天记录。</p>
          </div>
          <div class="dl-links" id="dlAndLinks">
            <a class="dl-btn primary" href="${releasesUrl}" target="_blank" rel="noopener noreferrer">
              <span>app-release.apk</span>
              <span class="dl-meta">v${serverVersion}</span>
            </a>
          </div>
        </div>

        <div class="card dl-card">
          <div>
            <div class="dl-head">
              <h3 class="dl-title">Linux</h3>
              <span class="pill pill-blue">x86_64</span>
            </div>
            <p class="dl-desc" data-i18n="dlLinDesc">提供通用 AppImage 与 Debian / Ubuntu .deb 安装包，开箱即用。</p>
          </div>
          <div class="dl-links" id="dlLinLinks">
            <a class="dl-btn primary" href="${releasesUrl}" target="_blank" rel="noopener noreferrer">
              <span data-i18n="dlLatest">前往 GitHub Releases 下载</span>
              <span class="dl-meta">v${serverVersion}</span>
            </a>
          </div>
        </div>
      </div>

      <div class="notice-box" data-i18n-html="androidWarn">
        <strong>Android 安装提示：</strong>请仅安装正式签名包 <code>app-release.apk</code>（包名 <code>com.chatforworld.mobile</code>），不要与旧测试版 debug 包混装。应用内「关于与更新」内置离线 <strong>Ed25519 签名 + SHA-256</strong> 双重校验，国内网络也可通过双源验签安全检查更新。
      </div>
      <div class="notes-box" id="releaseNotesBox" style="display:none;"></div>
    </section>

    <section id="principles">
      <div class="sec-head">
        <h2 data-i18n="featSectionTitle">为什么选择 Chat for World？</h2>
        <p data-i18n="featSectionSub">从第一性原理重构隐私即时通讯与微服务器网络</p>
      </div>
      <div class="grid-4">
        <div class="card feat">
          <div class="feat-icon">🔐</div>
          <h3 data-i18n="f1Title">端到端加密 · 零留存</h3>
          <p data-i18n="f1Desc">采用 X25519 + Ed25519 + AES-256-GCM，服务端只处理路由与过路密文，不留存聊天记录、文件明文与私钥。</p>
        </div>
        <div class="card feat">
          <div class="feat-icon">🏝️</div>
          <h3 data-i18n="f2Title">本地优先 · 马甲隔离</h3>
          <p data-i18n="f2Desc">1 个纯本地身份 + N 个独立云端工作区，跨服务器身份互不串联，本地资料绝不自动上传。</p>
        </div>
        <div class="card feat">
          <div class="feat-icon">⚡</div>
          <h3 data-i18n="f3Title">双底座 · 3 分钟自建</h3>
          <p data-i18n="f3Desc">一份零第三方依赖开源代码，同时跑在 Cloudflare Workers 免费额度与 Linux Node 22+ VPS。</p>
        </div>
        <div class="card feat">
          <div class="feat-icon">🧩</div>
          <h3 data-i18n="f4Title">空核 · 加密核 · 热 Mod</h3>
          <p data-i18n="f4Desc">支持纯外挂空核评分板、零明文挑战的私有加密核，以及诚实降半档披露的三级热插拔 Mod 体系。</p>
        </div>
      </div>
    </section>
  </main>

  <footer>
    <div class="wrap foot-inner">
      <div>
        <strong>Chat for World</strong> · <span data-i18n="footLicense">AGPL-3.0 开源协议 · 零 Cookie · 零追踪 · 零明文留存</span>
      </div>
      <div class="foot-links">
        <a href="${repoUrl}" target="_blank" rel="noopener noreferrer">GitHub</a>
        <a href="${releasesUrl}" target="_blank" rel="noopener noreferrer">Releases</a>
        <a href="${deployDocUrl}" target="_blank" rel="noopener noreferrer" data-i18n="footDeploy">自建文档</a>
        <a href="${releaseOpsUrl}" target="_blank" rel="noopener noreferrer" data-i18n="footOps">校验手册</a>
        <a href="/health" target="_blank" rel="noopener noreferrer">/health</a>
        <a href="/version" target="_blank" rel="noopener noreferrer">/version</a>
        <a href="/scoreboard" target="_blank" rel="noopener noreferrer">/scoreboard</a>
        <a href="/console" data-i18n="footConsole">管理台 /console</a>
      </div>
    </div>
  </footer>

  <div class="toast" id="toast" role="status" aria-live="polite"></div>

<script>
(function () {
  var origin = window.location.origin;
  var repoReleases = ${JSON.stringify(releasesUrl)};
  var lang = 'zh';
  var latestManifest = null;
  var healthData = null;
  var scoreboardData = null;

  var I18N = {
    zh: {
      langToggle: 'EN',
      navDownload: '下载客户端',
      navNode: '当前服务器',
      navPrinciples: '核心架构',
      navSelfHost: '自建指南',
      heroTitle: '极轻服务器，无限身份，<br /><span class="grad-text">真正零明文留存</span>的加密通讯。',
      heroSub: 'Chat for World 是一款本地优先、端到端加密（X25519 + AES-256-GCM）、开源可自建的即时通讯与联邦微服务器体系。无需手机号与邮箱，本地身份与多个云端服务器马甲物理隔离。',
      ctaDownload: '立即下载客户端',
      ctaCopyNode: '复制本服地址接入',
      ctaGithub: '查看开源代码',
      nodeSectionTitle: '当前在线节点名片',
      nodeSectionSub: '实时读取本节点 /health 状态 · 零 Cookie 零追踪',
      badgeClean: '纯绿零留存核心',
      btnCopy: '复制地址',
      kvCoreMode: '核心模式',
      kvAccessMode: '准入策略',
      kvVersion: '服务版本 / 协议',
      kvRuntime: '节点标识 / 运行时',
      guideTitle: '3 步接入本服务器',
      guideSub: '本服与你的本地工作区完全隔离，可随时新建独立马甲或退出。',
      step1: '在下方下载 Windows / Android / Linux 客户端并打开，先拥有一个纯本地隐私工作区。',
      step2: '点击客户端「＋ 加入云端服务器」，粘贴左侧的本服 HTTPS 地址。',
      step3: '若节点为加密核，填入管理员分发的入服密钥（客户端仅提交零明文 HMAC-SHA256 挑战证明），立即分配路由号开聊。',
      step3Shell: '本节点为空核挂件（不提供聊天会话），请从下方官方评分板挑选一台已认证聊天核，复制其地址在客户端加入。',
      sbTitle: '官方评分板 · 已接入服务器',
      sbSub: '实时读取 /scoreboard · 清晰标注是否加密核与信任评分',
      dlSectionTitle: '下载客户端与安全校验',
      dlSectionSub: '官方 Ed25519 签名清单 + SHA-256 逐字节校验',
      dlWinDesc: '提供 NSIS 一键安装版、免安装便携版与压缩包，支持多本地账号启动切换。',
      dlAndDesc: '原生 WebSocket/HTTP 桥接与 Keystore 密钥保护，支持覆盖升级保留全部本地密钥与聊天记录。',
      dlLinDesc: '提供通用 AppImage 与 Debian / Ubuntu .deb 安装包，开箱即用。',
      dlLatest: '前往 GitHub Releases 下载',
      androidWarn: '<strong>Android 安装提示：</strong>请仅安装正式签名包 <code>app-release.apk</code>（包名 <code>com.chatforworld.mobile</code>），不要与旧测试版 debug 包混装。应用内「关于与更新」内置离线 <strong>Ed25519 签名 + SHA-256</strong> 双重校验，国内网络也可通过双源验签安全检查更新。',
      featSectionTitle: '为什么选择 Chat for World？',
      featSectionSub: '从第一性原理重构隐私即时通讯与微服务器网络',
      f1Title: '端到端加密 · 零留存',
      f1Desc: '采用 X25519 + Ed25519 + AES-256-GCM，服务端只处理路由与过路密文，不留存聊天记录、文件明文与私钥。',
      f2Title: '本地优先 · 马甲隔离',
      f2Desc: '1 个纯本地身份 + N 个独立云端工作区，跨服务器身份互不串联，本地资料绝不自动上传。',
      f3Title: '双底座 · 3 分钟自建',
      f3Desc: '一份零第三方依赖开源代码，同时跑在 Cloudflare Workers 免费额度与 Linux Node 22+ VPS。',
      f4Title: '空核 · 加密核 · 热 Mod',
      f4Desc: '支持纯外挂空核评分板、零明文挑战的私有加密核，以及诚实降半档披露的三级热插拔 Mod 体系。',
      footLicense: 'AGPL-3.0 开源协议 · 零 Cookie · 零追踪 · 零明文留存',
      footDeploy: '自建文档',
      footOps: '校验手册',
      footConsole: '管理台 /console',
      copied: '已复制服务器地址：',
      coreShell: '空核挂件（无会话）',
      coreFull: '完整 IM 聊天核',
      accessEnc: '🔒 加密核（需入服密钥）',
      accessOpen: '🌐 开放接入',
      winSetup: 'Windows 安装版 (.exe)',
      winPortable: 'Windows 便携版 (.exe)',
      winZip: 'Windows 绿色压缩包 (.zip)',
      andApk: 'Android 正式版 (.apk)',
      linApp: 'Linux AppImage',
      linDeb: 'Linux Debian/Ubuntu (.deb)',
      notesPrefix: '最新正式版更新说明：'
    },
    en: {
      langToggle: '中文',
      navDownload: 'Download',
      navNode: 'Live Node',
      navPrinciples: 'Architecture',
      navSelfHost: 'Self-Host',
      heroTitle: 'Ultra-light servers, unlimited identities,<br /><span class="grad-text">zero-plaintext</span> encrypted chat.',
      heroSub: 'Chat for World is a local-first, end-to-end encrypted (X25519 + AES-256-GCM) open-source messenger and federated micro-server stack. No phone number or email required; local identity and cloud server workspaces stay strictly isolated.',
      ctaDownload: 'Download Client',
      ctaCopyNode: 'Copy This Server URL',
      ctaGithub: 'View on GitHub',
      nodeSectionTitle: 'Live Node Identity Card',
      nodeSectionSub: 'Hydrated live from /health · Zero cookies, zero tracking',
      badgeClean: 'Clean Zero-Retention Core',
      btnCopy: 'Copy URL',
      kvCoreMode: 'Core Mode',
      kvAccessMode: 'Access Policy',
      kvVersion: 'Version / Protocol',
      kvRuntime: 'Node ID / Runtime',
      guideTitle: 'Connect in 3 Steps',
      guideSub: 'This server stays strictly isolated from your local workspace and other servers.',
      step1: 'Download and open the Windows, Android, or Linux client below to create your local-first identity.',
      step2: 'Click "+ Join Cloud Server" in the client and paste this server HTTPS URL.',
      step3: 'If encrypted-core mode is enabled, enter the access key from the admin (verified via zero-plaintext HMAC-SHA256 challenge) to get your routing number.',
      step3Shell: 'This node runs in Shell/Widget mode (no IM sessions). Pick a verified chat core from the Official Scoreboard below and copy its URL into your client.',
      sbTitle: 'Official Scoreboard · Verified Servers',
      sbSub: 'Live feed from /scoreboard · Shows trust score & encrypted-core badge',
      dlSectionTitle: 'Downloads & Verification',
      dlSectionSub: 'Offline Ed25519 signed manifest + byte-level SHA-256 checks',
      dlWinDesc: 'NSIS installer, portable executable, and ZIP archive with multi-profile local workspace support.',
      dlAndDesc: 'Native WebSocket/HTTP bridge with Android Keystore protection and seamless release-signed upgrades.',
      dlLinDesc: 'Universal x86_64 AppImage and Debian / Ubuntu .deb packages ready out of the box.',
      dlLatest: 'Open GitHub Releases',
      androidWarn: '<strong>Android Note:</strong> Always install the official release APK <code>app-release.apk</code> (package <code>com.chatforworld.mobile</code>), never legacy debug builds. In-app updates automatically verify both the offline <strong>Ed25519 signature and SHA-256</strong>.',
      featSectionTitle: 'Why Chat for World?',
      featSectionSub: 'Built from first principles for sovereign, ultra-lightweight communication',
      f1Title: 'E2EE · Zero Retention',
      f1Desc: 'X25519 + Ed25519 + AES-256-GCM encryption. Core servers route ciphertext only and never store plaintext chats, files, or keys.',
      f2Title: 'Local-First Isolation',
      f2Desc: '1 local root identity + N isolated cloud server personas. Local data never leaks to cloud nodes.',
      f3Title: 'Dual Runtime · 3-Min Deploy',
      f3Desc: 'One zero-dependency AGPL-3.0 server core runs identically on Cloudflare Workers and Linux Node 22+.',
      f4Title: 'Shell · Encrypted · Hot Mods',
      f4Desc: 'Supports widget-only shell cores, HMAC-gated encrypted cores, and hot-composable 3-tier Mods with honest privacy badges.',
      footLicense: 'AGPL-3.0 Open Source · Zero Cookies · Zero Tracking · Zero Plaintext Retention',
      footDeploy: 'Deployment',
      footOps: 'Release Ops',
      footConsole: 'Console /console',
      copied: 'Copied server URL: ',
      coreShell: 'Shell Core (Widget Only)',
      coreFull: 'Full IM Chat Core',
      accessEnc: '🔒 Encrypted Core (Key Required)',
      accessOpen: '🌐 Open Access',
      winSetup: 'Windows Setup (.exe)',
      winPortable: 'Windows Portable (.exe)',
      winZip: 'Windows Archive (.zip)',
      andApk: 'Android Release (.apk)',
      linApp: 'Linux AppImage',
      linDeb: 'Linux Debian/Ubuntu (.deb)',
      notesPrefix: 'Latest Release Notes: '
    }
  };

  function t(k) { return (I18N[lang] && I18N[lang][k]) || I18N.zh[k] || k; }
  function fmtSize(n) {
    var v = Number(n || 0);
    if (!v) return '';
    return (v / 1048576).toFixed(1) + ' MB';
  }
  function showToast(msg) {
    var el = document.getElementById('toast');
    if (!el) return;
    el.textContent = msg;
    el.classList.add('show');
    clearTimeout(el._timer);
    el._timer = setTimeout(function () { el.classList.remove('show'); }, 2200);
  }
  function copyText(text) {
    if (navigator.clipboard && navigator.clipboard.writeText) {
      navigator.clipboard.writeText(text).then(function () {
        showToast(t('copied') + text);
      }).catch(function () { fallbackCopy(text); });
    } else {
      fallbackCopy(text);
    }
  }
  function fallbackCopy(text) {
    var ta = document.createElement('textarea');
    ta.value = text;
    ta.style.position = 'fixed';
    ta.style.opacity = '0';
    document.body.appendChild(ta);
    ta.select();
    try { document.execCommand('copy'); showToast(t('copied') + text); } catch (e) {}
    document.body.removeChild(ta);
  }

  function renderHealth() {
    if (!healthData) return;
    var h = healthData;
    var isShell = h.coreMode === 'shell';
    var isEnc = Boolean(h.encryptedGate || h.accessMode === 'encrypted');
    var badge = isShell
      ? (lang === 'en' ? '📌 Live Node: Shell Core · Official Scoreboard' : '📌 当前节点：空核挂件 · 官方评分板')
      : (isEnc
          ? (lang === 'en' ? '🔒 Live Node: Encrypted Chat Core · Zero Retention' : '🔒 当前节点：加密聊天核 · 纯绿零留存')
          : (lang === 'en' ? '🌐 Live Node: Open Chat Core · Zero Retention' : '🌐 当前节点：开放聊天核 · 纯绿零留存'));
    document.getElementById('heroBadgeText').textContent = badge;
    document.getElementById('kvCoreModeVal').textContent = isShell ? t('coreShell') : t('coreFull');
    document.getElementById('kvAccessVal').textContent = isEnc ? t('accessEnc') : t('accessOpen');
    document.getElementById('kvVersionVal').textContent = 'v' + (h.serverVersion || '${serverVersion}') + ' · Protocol v' + (h.protocolVersion || '${protocolVersion}');
    document.getElementById('kvRuntimeVal').textContent = (h.nodeId || '${nodeId}') + (h.platform ? ' · ' + h.platform : '');
    if (h.halfTierNotice && h.halfTierNotice.label && lang === 'zh') {
      document.getElementById('privacyPill').textContent = h.halfTierNotice.label;
    }
    var step3 = document.getElementById('step3Text');
    if (step3) step3.textContent = isShell ? t('step3Shell') : t('step3');
  }

  function mkDlLink(url, label, meta, isPrimary) {
    var a = document.createElement('a');
    a.className = 'dl-btn' + (isPrimary ? ' primary' : '');
    a.href = url || repoReleases;
    a.target = '_blank';
    a.rel = 'noopener noreferrer';
    var s1 = document.createElement('span');
    s1.textContent = label;
    var s2 = document.createElement('span');
    s2.className = 'dl-meta';
    s2.textContent = meta || '';
    a.appendChild(s1);
    a.appendChild(s2);
    return a;
  }

  function renderDownloads() {
    var m = latestManifest;
    var winBox = document.getElementById('dlWinLinks');
    var andBox = document.getElementById('dlAndLinks');
    var linBox = document.getElementById('dlLinLinks');
    var notesBox = document.getElementById('releaseNotesBox');
    if (!m || !m.assets) return;

    var ver = 'v' + (m.version || '${serverVersion}');
    document.getElementById('navVer').textContent = ver;
    document.getElementById('dlVersionMeta').textContent =
      (lang === 'en' ? 'Latest ' : '最新正式版 ') + ver + ' · ' + (m.keyId || 'cfw-release-v1') + ' Ed25519 + SHA-256';

    var a = m.assets;
    winBox.innerHTML = '';
    if (a['win-setup']) winBox.appendChild(mkDlLink(a['win-setup'].url, t('winSetup'), fmtSize(a['win-setup'].size), true));
    if (a['win-portable']) winBox.appendChild(mkDlLink(a['win-portable'].url, t('winPortable'), fmtSize(a['win-portable'].size), false));
    if (a['win-zip']) winBox.appendChild(mkDlLink(a['win-zip'].url, t('winZip'), fmtSize(a['win-zip'].size), false));

    andBox.innerHTML = '';
    if (a['android-apk']) {
      var apk = a['android-apk'];
      andBox.appendChild(mkDlLink(apk.url, t('andApk'), fmtSize(apk.size), true));
      if (apk.sha256) {
        var sha = document.createElement('div');
        sha.className = 'dl-meta';
        sha.style.padding = '2px 4px';
        sha.style.wordBreak = 'break-all';
        sha.textContent = 'SHA-256: ' + apk.sha256.slice(0, 16) + '…' + apk.sha256.slice(-12);
        andBox.appendChild(sha);
      }
    }

    linBox.innerHTML = '';
    if (a['linux-appimage']) linBox.appendChild(mkDlLink(a['linux-appimage'].url, t('linApp'), fmtSize(a['linux-appimage'].size), true));
    if (a['linux-deb']) linBox.appendChild(mkDlLink(a['linux-deb'].url, t('linDeb'), fmtSize(a['linux-deb'].size), false));

    var noteText = m.notes && (lang === 'en' ? (m.notes.en || m.notes['zh-CN']) : (m.notes['zh-CN'] || m.notes.en));
    if (noteText) {
      notesBox.style.display = 'block';
      notesBox.textContent = '';
      var strong = document.createElement('strong');
      strong.textContent = t('notesPrefix') + ver + ' — ';
      notesBox.appendChild(strong);
      notesBox.appendChild(document.createTextNode(noteText));
    }
  }

  function renderScoreboard() {
    var card = document.getElementById('scoreboardCard');
    var list = document.getElementById('sbList');
    var servers = (scoreboardData && Array.isArray(scoreboardData.servers)) ? scoreboardData.servers : [];
    if (!servers.length) {
      card.style.display = 'none';
      return;
    }
    card.style.display = 'block';
    document.getElementById('sbCount').textContent = servers.length + (lang === 'en' ? ' Verified' : ' 台已认证');
    list.innerHTML = '';
    servers.forEach(function (s) {
      var row = document.createElement('div');
      row.className = 'sb-item';

      var left = document.createElement('div');
      var title = document.createElement('div');
      title.className = 'sb-name';
      title.textContent = s.name || s.url;
      left.appendChild(title);
      if (s.serverFp) {
        var fpEl = document.createElement('div');
        fpEl.className = 'dl-meta';
        fpEl.textContent = (lang === 'en' ? 'Identity: ' : '节点指纹: ') + s.serverFp;
        left.appendChild(fpEl);
      }
      var eps = Array.isArray(s.endpoints) && s.endpoints.length ? s.endpoints : [{ url: s.url, status: 'alive' }];
      eps.forEach(function (ep, idx) {
        if (!ep || !ep.url) return;
        var epRow = document.createElement('div');
        epRow.className = 'sb-url';
        epRow.style.display = 'flex';
        epRow.style.alignItems = 'center';
        epRow.style.gap = '6px';
        epRow.style.marginTop = '3px';
        var dot = ep.status === 'compromised' ? '🔴' : (ep.status === 'dead' ? '⚪' : (ep.status === 'degraded' ? '🟡' : '🟢'));
        var label = document.createElement('span');
        label.textContent = dot + ' ' + (eps.length > 1 ? ((lang === 'en' ? 'Entry ' : '入口 ') + (idx + 1) + ': ') : '') + ep.url;
        if (ep.status === 'dead' || ep.status === 'compromised') label.style.opacity = '0.55';
        epRow.appendChild(label);
        if (eps.length > 1 && ep.status !== 'compromised') {
          var cp = document.createElement('button');
          cp.type = 'button';
          cp.className = 'btn-ghost';
          cp.style.padding = '2px 7px';
          cp.style.fontSize = '11px';
          cp.textContent = t('btnCopy');
          cp.addEventListener('click', function () { copyText(ep.url); });
          epRow.appendChild(cp);
        }
        left.appendChild(epRow);
      });

      var right = document.createElement('div');
      right.style.display = 'flex';
      right.style.alignItems = 'center';
      right.style.gap = '8px';
      right.style.flexWrap = 'wrap';

      var sc = document.createElement('span');
      sc.className = 'pill pill-green';
      sc.textContent = (s.score != null ? s.score : 90) + (lang === 'en' ? ' pts' : ' 分');
      right.appendChild(sc);

      var gate = document.createElement('span');
      gate.className = 'pill ' + (s.encryptedGate || s.accessMode === 'encrypted' ? 'pill-amber' : 'pill-blue');
      gate.textContent = (s.encryptedGate || s.accessMode === 'encrypted')
        ? (lang === 'en' ? '🔒 Encrypted' : '🔒 加密核')
        : (lang === 'en' ? '🌐 Open' : '🌐 开放核');
      right.appendChild(gate);

      var btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'btn-ghost';
      btn.textContent = t('btnCopy');
      btn.addEventListener('click', function () { copyText(s.url); });
      right.appendChild(btn);

      row.appendChild(left);
      row.appendChild(right);
      list.appendChild(row);
    });
  }

  function applyLang() {
    document.documentElement.lang = lang === 'en' ? 'en' : 'zh-CN';
    document.getElementById('langBtn').textContent = t('langToggle');
    document.querySelectorAll('[data-i18n]').forEach(function (el) {
      var k = el.getAttribute('data-i18n');
      if (k) el.textContent = t(k);
    });
    document.querySelectorAll('[data-i18n-html]').forEach(function (el) {
      var k = el.getAttribute('data-i18n-html');
      if (k) el.innerHTML = t(k);
    });
    renderHealth();
    renderDownloads();
    renderScoreboard();
  }

  document.getElementById('originText').textContent = origin;
  document.getElementById('copyOriginHero').addEventListener('click', function () { copyText(origin); });
  document.getElementById('copyOriginCard').addEventListener('click', function () { copyText(origin); });
  document.getElementById('langBtn').addEventListener('click', function () {
    lang = lang === 'zh' ? 'en' : 'zh';
    applyLang();
  });

  fetch('/health').then(function (r) { return r.json(); }).then(function (d) {
    if (d && d.ok) { healthData = d; renderHealth(); }
  }).catch(function () {});

  fetch('/version').then(function (r) { return r.json(); }).then(function (d) {
    if (d && d.ok && d.releaseManifest) { latestManifest = d.releaseManifest; renderDownloads(); }
  }).catch(function () {});

  fetch('/scoreboard').then(function (r) { return r.json(); }).then(function (d) {
    if (d && d.ok) { scoreboardData = d; renderScoreboard(); }
  }).catch(function () {});
})();
</script>
</body>
</html>`;
}
