// chat for world · 表情包引擎（唯一真源 shared/stickers.js -> sync 至桌面端与移动端）
// 常用 Emoji + 12 枚 60fps 日系水彩手绘风真动态泡泡鲸贴纸 + 用户自定义图片表情收藏
(function () {
  const CUSTOM_KEY = 'cfw-custom-stickers-v1';
  const EMOJIS = [
    '😀','😄','😁','😆','🥹','😂','🤣','😊','😉','😍','🥰','😘',
    '😎','🤩','🥳','🤔','🤨','😮','😲','😳','🥺','😢','😭','😤',
    '👍','👎','👏','🙌','🤝','🙏','💪','✌️','👌','🫶','❤️','🧡',
    '💛','💚','💙','✨','🔥','🎉','🐳','🌊','☕','🌙','⚡','✅'
  ];

  // 日系水彩手绘风 60fps 动态泡泡鲸 SVG 工厂（原生 SMIL 动画，在 <img> 中于 Electron / Android WebView / 浏览器全端流畅播放）
  function whaleSvg({
    bg1, bg2, halo, ink = '#2B4162', caption, darkCard = false,
    bodyAnim = 'bob', tailSpeed = '2.4s',
    eyes, mouth, cheek = '#FF9E9E', prop = '', headProp = '', extraBubbles = true
  }) {
    const pillBg = darkCard ? 'rgba(255,255,255,0.16)' : 'rgba(43,65,98,0.88)';
    const pillStroke = darkCard ? 'rgba(186,230,253,0.32)' : 'rgba(255,255,255,0.45)';
    const cardBorder = darkCard ? 'rgba(147,197,253,0.28)' : 'rgba(43,65,98,0.10)';
    const bodyGrad = darkCard
      ? '<stop offset="0%" stop-color="#89CCF8"/><stop offset="55%" stop-color="#4B97DC"/><stop offset="100%" stop-color="#2D68A8"/>'
      : '<stop offset="0%" stop-color="#A5DBFB"/><stop offset="55%" stop-color="#60AEE8"/><stop offset="100%" stop-color="#438FD1"/>';

    const bodyMotion = bodyAnim === 'hop'
      ? '<animateTransform attributeName="transform" type="translate" values="0,2; 0,-7; 0,2" keyTimes="0;0.45;1" dur="1.35s" repeatCount="indefinite" calcMode="spline" keySplines="0.4 0 0.2 1;0.4 0 0.2 1"/>'
      : bodyAnim === 'sleep'
      ? '<animateTransform attributeName="transform" type="scale" values="1 1; 1.025 0.975; 1 1" additive="sum" dur="3.4s" repeatCount="indefinite"/>'
      : bodyAnim === 'sprint'
      ? '<animateTransform attributeName="transform" type="translate" values="-2,1; 3,-4; -2,1" dur="0.95s" repeatCount="indefinite"/>'
      : bodyAnim === 'shiver'
      ? '<animateTransform attributeName="transform" type="translate" values="-1.5,0; 1.5,0; -1.2,1; 1.2,0; -1.5,0" dur="1.2s" repeatCount="indefinite"/>'
      : '<animateTransform attributeName="transform" type="translate" values="0,2; 0,-4; 0,2" dur="2.6s" repeatCount="indefinite" calcMode="spline" keySplines="0.45 0 0.55 1;0.45 0 0.55 1"/>';

    const bubblesSvg = extraBubbles ? `
      <g>
        <circle cx="84" cy="36" r="5.5" fill="url(#bub)" stroke="${ink}" stroke-width="1.2" stroke-opacity="0.45">
          <animate attributeName="cy" values="42;20;42" dur="3.0s" repeatCount="indefinite"/>
          <animate attributeName="opacity" values="0.2;0.95;0.15" dur="3.0s" repeatCount="indefinite"/>
        </circle>
        <circle cx="95" cy="24" r="3.4" fill="url(#bub)" stroke="${ink}" stroke-width="1" stroke-opacity="0.4">
          <animate attributeName="cy" values="34;12;34" dur="2.5s" begin="0.5s" repeatCount="indefinite"/>
          <animate attributeName="opacity" values="0.15;0.9;0.1" dur="2.5s" begin="0.5s" repeatCount="indefinite"/>
        </circle>
        <circle cx="74" cy="26" r="2.4" fill="url(#bub)">
          <animate attributeName="cy" values="36;15;36" dur="2.2s" begin="1.1s" repeatCount="indefinite"/>
          <animate attributeName="opacity" values="0.2;0.85;0.1" dur="2.2s" begin="1.1s" repeatCount="indefinite"/>
        </circle>
      </g>` : '';

    const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 180 180">
      <defs>
        <linearGradient id="bg" x1="0" y1="0" x2="1" y2="1">
          <stop offset="0%" stop-color="${bg1}"/>
          <stop offset="100%" stop-color="${bg2}"/>
        </linearGradient>
        <radialGradient id="wash" cx="50%" cy="46%" r="44%">
          <stop offset="0%" stop-color="${halo}" stop-opacity="${darkCard ? '0.32' : '0.62'}"/>
          <stop offset="72%" stop-color="${halo}" stop-opacity="${darkCard ? '0.08' : '0.22'}"/>
          <stop offset="100%" stop-color="${halo}" stop-opacity="0"/>
        </radialGradient>
        <radialGradient id="wbody" cx="34%" cy="28%" r="72%">${bodyGrad}</radialGradient>
        <linearGradient id="wbelly" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stop-color="#FFFDF8"/>
          <stop offset="100%" stop-color="#F2ECE0"/>
        </linearGradient>
        <radialGradient id="bub" cx="32%" cy="28%" r="70%">
          <stop offset="0%" stop-color="#FFFFFF" stop-opacity="0.96"/>
          <stop offset="58%" stop-color="#CBEFFF" stop-opacity="0.45"/>
          <stop offset="100%" stop-color="#7DD3FC" stop-opacity="0.72"/>
        </radialGradient>
      </defs>
      <rect x="6" y="6" width="168" height="168" rx="38" fill="url(#bg)"/>
      <circle cx="90" cy="84" r="72" fill="url(#wash)"/>
      <rect x="7" y="7" width="166" height="166" rx="37" fill="none" stroke="${cardBorder}" stroke-width="2"/>
      <!-- 轻柔水波投影 -->
      <ellipse cx="86" cy="126" rx="44" ry="6.5" fill="${ink}" opacity="${darkCard ? '0.32' : '0.10'}">
        <animate attributeName="rx" values="44;38;44" dur="2.6s" repeatCount="indefinite"/>
      </ellipse>
      ${bubblesSvg}
      <!-- 日系手绘泡泡鲸主体 -->
      <g>
        ${bodyMotion}
        <!-- 灵动摆动尾巴 -->
        <g>
          <animateTransform attributeName="transform" type="rotate" values="-7 124 88; 9 124 88; -7 124 88" dur="${tailSpeed}" repeatCount="indefinite" calcMode="spline" keySplines="0.45 0 0.55 1;0.45 0 0.55 1"/>
          <path d="M121 86 C133 83 139 73 141 64 C146 66 149 74 146 81 C154 79 160 83 158 88 C153 95 140 97 124 94 Z" fill="url(#wbody)" stroke="${ink}" stroke-width="2.5" stroke-linejoin="round"/>
        </g>
        <!-- 左小鳍 -->
        <path d="M40 94 C31 99 30 107 37 109 C44 109 49 104 51 98 Z" fill="url(#wbody)" stroke="${ink}" stroke-width="2.4" stroke-linejoin="round"/>
        <!-- 圆润水彩鲸身 -->
        <path d="M35 84 C35 55 56 44 82 44 C108 44 123 58 128 80 C131 94 122 115 90 118 C54 120 35 107 35 84 Z" fill="url(#wbody)" stroke="${ink}" stroke-width="2.6" stroke-linejoin="round"/>
        <!-- 水彩额头高光 -->
        <ellipse cx="56" cy="60" rx="14" ry="6.5" transform="rotate(-24 56 60)" fill="#FFFFFF" opacity="0.34"/>
        <circle cx="44" cy="70" r="2.6" fill="#FFFFFF" opacity="0.38"/>
        <!-- 奶油肚皮与手绘纹 -->
        <path d="M40 98 C55 92 92 94 114 103 C104 116 74 119 52 113 C45 110 41 105 40 98 Z" fill="url(#wbelly)" stroke="${ink}" stroke-width="2.2" stroke-linejoin="round"/>
        <path d="M58 100 C57 106 59 111 63 114 M74 99 C74 106 76 112 79 115 M90 101 C90 107 91 111 93 114" stroke="${ink}" stroke-width="1.2" opacity="0.28" fill="none" stroke-linecap="round"/>
        <!-- 右小鳍（轻柔挥动） -->
        <g>
          <animateTransform attributeName="transform" type="rotate" values="-6 99 98; 10 99 98; -6 99 98" dur="2.1s" repeatCount="indefinite"/>
          <path d="M97 96 C105 101 114 108 109 115 C103 118 93 111 91 102 Z" fill="url(#wbody)" stroke="${ink}" stroke-width="2.4" stroke-linejoin="round"/>
        </g>
        <!-- 喷水孔 -->
        <ellipse cx="79" cy="49" rx="4.5" ry="1.8" fill="${ink}" opacity="0.45"/>
        <!-- 柔雾腮红 -->
        <ellipse cx="48" cy="88" rx="7.5" ry="4.5" fill="${cheek}" opacity="0.58"/>
        <ellipse cx="97" cy="88" rx="7.5" ry="4.5" fill="${cheek}" opacity="0.58"/>
        <!-- 表情：眼与嘴 -->
        ${eyes}
        ${mouth}
        ${headProp}
      </g>
      ${prop}
      <!-- 底部手写风胶囊文案 -->
      <rect x="28" y="137" width="124" height="27" rx="13.5" fill="${pillBg}" stroke="${pillStroke}" stroke-width="1"/>
      <text x="90" y="155" text-anchor="middle" fill="#FFFFFF" font-size="13.5" font-weight="700" letter-spacing="0.5" font-family="Microsoft YaHei,PingFang SC,sans-serif">${caption}</text>
    </svg>`;
    return 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(svg);
  }

  // 自动眨眼双眸辅助
  function blinkEyes(ink = '#2B4162') {
    return `<g>
      <ellipse cx="56" cy="80" rx="4.2" ry="4.4" fill="${ink}">
        <animate attributeName="ry" values="4.4;4.4;0.5;4.4;4.4" keyTimes="0;0.88;0.92;0.96;1" dur="3.6s" repeatCount="indefinite"/>
      </ellipse>
      <circle cx="57.6" cy="78.4" r="1.4" fill="#FFF"/>
      <ellipse cx="89" cy="80" rx="4.2" ry="4.4" fill="${ink}">
        <animate attributeName="ry" values="4.4;4.4;0.5;4.4;4.4" keyTimes="0;0.88;0.92;0.96;1" dur="3.6s" repeatCount="indefinite"/>
      </ellipse>
      <circle cx="90.6" cy="78.4" r="1.4" fill="#FFF"/>
    </g>`;
  }

  const WHALE_STICKERS = [
    {
      id: 'whale-hi',
      label: '哈喽早安',
      src: whaleSvg({
        bg1: '#F4FAFF', bg2: '#E2F2FE', halo: '#BAE6FD', caption: '哈喽早安', bodyAnim: 'bob',
        eyes: blinkEyes(),
        mouth: '<path d="M66 86 Q72.5 93 79 86" stroke="#2B4162" stroke-width="2.6" fill="none" stroke-linecap="round"/>',
        prop: `<g transform="translate(136,36)"><g>
          <animateTransform attributeName="transform" type="rotate" values="0;360" dur="12s" repeatCount="indefinite"/>
          <circle cx="0" cy="0" r="11" fill="#FDE047" stroke="#D97706" stroke-width="1.8"/>
          <path d="M0-17V-14M0 14V17M-17 0H-14M14 0H17M-12-12L-10-10M10 10L12 12M12-12L10-10M-10 10L-12 12" stroke="#F59E0B" stroke-width="2.2" stroke-linecap="round"/>
        </g></g>`
      })
    },
    {
      id: 'whale-ok',
      label: '收到!',
      src: whaleSvg({
        bg1: '#F2FCF7', bg2: '#DCFCE7', halo: '#A7F3D0', caption: '收到 !', bodyAnim: 'hop', tailSpeed: '1.6s',
        eyes: `<circle cx="56" cy="80" r="4.3" fill="#2B4162"/><circle cx="57.6" cy="78.4" r="1.4" fill="#FFF"/>
               <path d="M83 80 Q89 74 95 80" stroke="#2B4162" stroke-width="2.8" fill="none" stroke-linecap="round"/>`,
        mouth: '<path d="M66 86 Q72.5 93 79 86" stroke="#2B4162" stroke-width="2.6" fill="none" stroke-linecap="round"/>',
        prop: `<g transform="translate(138,36)"><g>
          <animateTransform attributeName="transform" type="scale" values="1;1.12;1" dur="1.5s" repeatCount="indefinite"/>
          <circle cx="0" cy="0" r="15" fill="#34D399" stroke="#065F46" stroke-width="2"/>
          <path d="M-7 0 L-2 5.5 L8 -5" stroke="#FFF" stroke-width="3.2" fill="none" stroke-linecap="round" stroke-linejoin="round"/>
        </g></g>`
      })
    },
    {
      id: 'whale-like',
      label: '太赞了',
      src: whaleSvg({
        bg1: '#FFFDF2', bg2: '#FEF3C7', halo: '#FDE68A', caption: '太赞了', bodyAnim: 'hop', tailSpeed: '1.4s',
        eyes: '<path d="M51 81 Q56 74 61 81" stroke="#2B4162" stroke-width="2.8" fill="none" stroke-linecap="round"/><path d="M84 81 Q89 74 94 81" stroke="#2B4162" stroke-width="2.8" fill="none" stroke-linecap="round"/>',
        mouth: '<path d="M65 86 Q72.5 96 80 86 Z" fill="#FB7185" stroke="#2B4162" stroke-width="2" stroke-linejoin="round"/>',
        prop: `<g>
          <animateTransform attributeName="transform" type="rotate" values="-12 138 34; 12 138 34; -12 138 34" dur="1.4s" repeatCount="indefinite"/>
          <polygon points="138,17 142.5,28.5 155,29 145,36.5 148.5,48.5 138,41.5 127.5,48.5 131,36.5 121,29 133.5,28.5" fill="#FBBF24" stroke="#B45309" stroke-width="1.8" stroke-linejoin="round"/>
        </g>`
      })
    },
    {
      id: 'whale-happy',
      label: '开心冒泡',
      src: whaleSvg({
        bg1: '#FFF5FA', bg2: '#FCE7F3', halo: '#FBCFE8', caption: '开心冒泡', bodyAnim: 'hop', tailSpeed: '1.3s',
        eyes: '<path d="M51 81 L56 75 L61 81" stroke="#2B4162" stroke-width="2.8" fill="none" stroke-linecap="round" stroke-linejoin="round"/><path d="M84 81 L89 75 L94 81" stroke="#2B4162" stroke-width="2.8" fill="none" stroke-linecap="round" stroke-linejoin="round"/>',
        mouth: '<path d="M64 85 Q72.5 97 81 85 Z" fill="#F43F5E" stroke="#2B4162" stroke-width="2" stroke-linejoin="round"/>',
        prop: `<g>
          <circle cx="132" cy="30" r="8" fill="#7DD3FC" stroke="#2B4162" stroke-width="1.4" opacity="0.82">
            <animate attributeName="cy" values="42;20;42" dur="2.1s" repeatCount="indefinite"/>
          </circle>
          <circle cx="148" cy="44" r="6" fill="#F9A8D4" stroke="#2B4162" stroke-width="1.3" opacity="0.85">
            <animate attributeName="cy" values="52;28;52" dur="1.8s" begin="0.4s" repeatCount="indefinite"/>
          </circle>
          <circle cx="122" cy="46" r="4.5" fill="#C4B5FD" opacity="0.85">
            <animate attributeName="cy" values="54;32;54" dur="2.4s" begin="0.8s" repeatCount="indefinite"/>
          </circle>
        </g>`
      })
    },
    {
      id: 'whale-go',
      label: '加油冲鸭',
      src: whaleSvg({
        bg1: '#FFF7ED', bg2: '#FFEDD5', halo: '#FED7AA', caption: '加油冲鸭', bodyAnim: 'sprint', tailSpeed: '0.85s',
        eyes: `<circle cx="56" cy="81" r="4.2" fill="#2B4162"/><circle cx="57.4" cy="79.5" r="1.4" fill="#FFF"/>
               <circle cx="89" cy="81" r="4.2" fill="#2B4162"/><circle cx="90.4" cy="79.5" r="1.4" fill="#FFF"/>
               <path d="M49 72 L62 76 M96 72 L83 76" stroke="#2B4162" stroke-width="2.6" stroke-linecap="round"/>`,
        mouth: '<path d="M67 89 Q72.5 84 78 89" stroke="#2B4162" stroke-width="2.5" fill="none" stroke-linecap="round"/>',
        prop: `<path d="M141 18 L128 38 H138 L132 55 L151 33 H141 Z" fill="#FB923C" stroke="#9A3412" stroke-width="1.8" stroke-linejoin="round">
          <animate attributeName="opacity" values="1;0.45;1" dur="0.9s" repeatCount="indefinite"/>
        </path>`
      })
    },
    {
      id: 'whale-think',
      label: '思考一下',
      src: whaleSvg({
        bg1: '#F7F5FF', bg2: '#EDE9FE', halo: '#DDD6FE', caption: '思考一下', bodyAnim: 'bob',
        eyes: `<circle cx="55" cy="79" r="4.2" fill="#2B4162"/><circle cx="53.6" cy="77.6" r="1.4" fill="#FFF"/>
               <circle cx="88" cy="79" r="4.2" fill="#2B4162"/><circle cx="86.6" cy="77.6" r="1.4" fill="#FFF"/>`,
        mouth: '<path d="M67 88 Q72 87 78 86" stroke="#2B4162" stroke-width="2.5" fill="none" stroke-linecap="round"/>',
        prop: `<g>
          <animateTransform attributeName="transform" type="translate" values="0,2; 0,-5; 0,2" dur="2.2s" repeatCount="indefinite"/>
          <circle cx="138" cy="36" r="15" fill="#8B5CF6" stroke="#4C1D95" stroke-width="1.8"/>
          <text x="138" y="42.5" text-anchor="middle" fill="#FFF" font-size="20" font-weight="800" font-family="sans-serif">?</text>
        </g>`
      })
    },
    {
      id: 'whale-gn',
      label: '晚安好梦',
      src: whaleSvg({
        bg1: '#182840', bg2: '#0F1B2D', halo: '#38BDF8', ink: '#1E293B', caption: '晚安好梦', darkCard: true,
        bodyAnim: 'sleep', tailSpeed: '4.2s', extraBubbles: false,
        eyes: '<path d="M51 81 Q56 86 61 81" stroke="#1E293B" stroke-width="2.6" fill="none" stroke-linecap="round"/><path d="M84 81 Q89 86 94 81" stroke="#1E293B" stroke-width="2.6" fill="none" stroke-linecap="round"/>',
        mouth: '<circle cx="72.5" cy="89" r="3" fill="#1E293B"/>',
        prop: `<g>
          <path d="M140 20 A14 14 0 1 0 150 44 A11 11 0 1 1 140 20 Z" fill="#FDE68A"/>
          <text x="108" y="40" fill="#BAE6FD" font-size="14" font-weight="800" font-family="sans-serif">Z
            <animate attributeName="y" values="46;24;46" dur="3s" repeatCount="indefinite"/>
            <animate attributeName="opacity" values="0;1;0" dur="3s" repeatCount="indefinite"/>
          </text>
          <text x="119" y="28" fill="#E0F2FE" font-size="10" font-weight="800" font-family="sans-serif">z
            <animate attributeName="y" values="36;16;36" dur="3s" begin="1s" repeatCount="indefinite"/>
            <animate attributeName="opacity" values="0;0.9;0" dur="3s" begin="1s" repeatCount="indefinite"/>
          </text>
        </g>`
      })
    },
    {
      id: 'whale-hug',
      label: '给你抱抱',
      src: whaleSvg({
        bg1: '#FFF1F2', bg2: '#FFE4E6', halo: '#FECDD3', caption: '给你抱抱', bodyAnim: 'bob', tailSpeed: '1.8s',
        eyes: blinkEyes(),
        mouth: '<path d="M66 86 Q72.5 93 79 86" stroke="#2B4162" stroke-width="2.6" fill="none" stroke-linecap="round"/>',
        prop: `<g>
          <animateTransform attributeName="transform" type="translate" values="0,3; 0,-5; 0,3" dur="1.6s" repeatCount="indefinite"/>
          <path d="M138 47 C138 47 122 37 122 27 C122 22 126 18 131 18 C134.5 18 137 20.5 138 23 C139 20.5 141.5 18 145 18 C150 18 154 22 154 27 C154 37 138 47 138 47 Z" fill="#FB7185" stroke="#9F1239" stroke-width="1.8"/>
        </g>`
      })
    },
    {
      id: 'whale-cheers',
      label: '干杯庆祝',
      src: whaleSvg({
        bg1: '#FFFBEB', bg2: '#FEF3C7', halo: '#FCD34D', caption: '干杯庆祝', bodyAnim: 'hop', tailSpeed: '1.2s',
        eyes: '<path d="M51 80 Q56 73 61 80" stroke="#2B4162" stroke-width="2.8" fill="none" stroke-linecap="round"/><path d="M84 80 Q89 73 94 80" stroke="#2B4162" stroke-width="2.8" fill="none" stroke-linecap="round"/>',
        mouth: '<path d="M64 85 Q72.5 96 81 85 Z" fill="#FB7185" stroke="#2B4162" stroke-width="2"/>',
        headProp: '<polygon points="72,22 86,46 60,46" fill="#F97316" stroke="#2B4162" stroke-width="2" stroke-linejoin="round"/><circle cx="72" cy="21" r="4" fill="#FDE047" stroke="#2B4162" stroke-width="1.5"/>',
        prop: `<g>
          <circle cx="32" cy="34" r="4" fill="#FB7185"><animate attributeName="cy" values="24;46;24" dur="1.9s" repeatCount="indefinite"/></circle>
          <rect x="136" y="26" width="7" height="7" rx="1.5" fill="#38BDF8" transform="rotate(25 139 29)"><animate attributeName="y" values="18;40;18" dur="1.7s" repeatCount="indefinite"/></rect>
          <circle cx="148" cy="46" r="3.5" fill="#34D399"><animate attributeName="cy" values="36;56;36" dur="2.2s" repeatCount="indefinite"/></circle>
        </g>`
      })
    },
    {
      id: 'whale-coffee',
      label: '摸鱼喝茶',
      src: whaleSvg({
        bg1: '#FAF7F2', bg2: '#F3EAE0', halo: '#E7D3BC', caption: '摸鱼喝茶', bodyAnim: 'bob', tailSpeed: '3.2s',
        eyes: '<path d="M51 80 Q56 84 61 80" stroke="#2B4162" stroke-width="2.6" fill="none" stroke-linecap="round"/><path d="M84 80 Q89 84 94 80" stroke="#2B4162" stroke-width="2.6" fill="none" stroke-linecap="round"/>',
        mouth: '<path d="M68 87 Q72.5 91 77 87" stroke="#2B4162" stroke-width="2.4" fill="none" stroke-linecap="round"/>',
        prop: `<g>
          <rect x="122" y="34" width="24" height="19" rx="5" fill="#FFFDF8" stroke="#2B4162" stroke-width="2"/>
          <path d="M146 39 C153 39 153 48 146 48" fill="none" stroke="#2B4162" stroke-width="2"/>
          <path d="M129 29 Q127 24 130 20 M137 29 Q135 24 138 20" stroke="#94A3B8" stroke-width="1.8" fill="none" stroke-linecap="round">
            <animate attributeName="opacity" values="0.2;0.9;0.2" dur="2.1s" repeatCount="indefinite"/>
          </path>
        </g>`
      })
    },
    {
      id: 'whale-cry',
      label: '委屈巴巴',
      src: whaleSvg({
        bg1: '#F0F7FF', bg2: '#DBEAFE', halo: '#BFDBFE', caption: '委屈巴巴', bodyAnim: 'shiver', tailSpeed: '3.0s', extraBubbles: false,
        eyes: `<circle cx="56" cy="80" r="4.6" fill="#2B4162"/><circle cx="54.8" cy="78.4" r="1.7" fill="#FFF"/><circle cx="57.4" cy="81.6" r="1" fill="#BAE6FD"/>
               <circle cx="89" cy="80" r="4.6" fill="#2B4162"/><circle cx="87.8" cy="78.4" r="1.7" fill="#FFF"/><circle cx="90.4" cy="81.6" r="1" fill="#BAE6FD"/>
               <path d="M51 86 Q53 94 51 98" stroke="#60A5FA" stroke-width="2.4" fill="none" stroke-linecap="round"><animate attributeName="opacity" values="0.2;1;0.2" dur="1.3s" repeatCount="indefinite"/></path>
               <path d="M94 86 Q92 94 94 98" stroke="#60A5FA" stroke-width="2.4" fill="none" stroke-linecap="round"><animate attributeName="opacity" values="0.2;1;0.2" dur="1.3s" begin="0.4s" repeatCount="indefinite"/></path>`,
        mouth: '<path d="M68 90 Q72.5 85 77 90" stroke="#2B4162" stroke-width="2.5" fill="none" stroke-linecap="round"/>'
      })
    },
    {
      id: 'whale-thanks',
      label: '谢谢你呀',
      src: whaleSvg({
        bg1: '#F4FDF8', bg2: '#E0F7EE', halo: '#A7F3D0', caption: '谢谢你呀', bodyAnim: 'bob', tailSpeed: '1.8s',
        eyes: blinkEyes(),
        mouth: '<path d="M66 86 Q72.5 93 79 86" stroke="#2B4162" stroke-width="2.6" fill="none" stroke-linecap="round"/>',
        prop: `<g>
          <animateTransform attributeName="transform" type="translate" values="0,2; 0,-4; 0,2" dur="2.0s" repeatCount="indefinite"/>
          <rect x="122" y="26" width="30" height="21" rx="4" fill="#FFFDF8" stroke="#2B4162" stroke-width="1.9"/>
          <path d="M123 28 L137 38 L151 28" fill="none" stroke="#2B4162" stroke-width="1.6"/>
          <circle cx="137" cy="38" r="3.4" fill="#FB7185"/>
        </g>`
      })
    }
  ];

  function loadCustom() {
    try {
      const arr = JSON.parse(localStorage.getItem(CUSTOM_KEY) || '[]');
      return Array.isArray(arr) ? arr.filter(x => x && x.id && x.src) : [];
    } catch {
      return [];
    }
  }

  function saveCustom(list) {
    try { localStorage.setItem(CUSTOM_KEY, JSON.stringify(list.slice(0, 60))); } catch {}
  }

  function addCustom(src, label) {
    if (!src || typeof src !== 'string') return null;
    const list = loadCustom();
    const existing = list.find(x => x.src === src);
    if (existing) return existing;
    const item = {
      id: 'custom-' + Date.now() + '-' + Math.random().toString(36).slice(2, 6),
      label: (label || '自定义表情').slice(0, 20),
      src,
      addedAt: Date.now()
    };
    list.unshift(item);
    saveCustom(list);
    return item;
  }

  function removeCustom(id) {
    const list = loadCustom().filter(x => x.id !== id);
    saveCustom(list);
    return list;
  }

  function getById(id) {
    const built = WHALE_STICKERS.find(s => s.id === id);
    if (built) return built;
    return loadCustom().find(s => s.id === id) || null;
  }

  async function compressStickerFile(file) {
    return new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onerror = () => reject(new Error('读取图片失败'));
      reader.onload = () => {
        const img = new Image();
        img.onerror = () => reject(new Error('无效图片格式'));
        img.onload = () => {
          const maxSide = 280;
          const scale = Math.min(1, maxSide / Math.max(img.width || 1, img.height || 1));
          const w = Math.max(1, Math.round(img.width * scale));
          const h = Math.max(1, Math.round(img.height * scale));
          const c = document.createElement('canvas');
          c.width = w; c.height = h;
          const ctx = c.getContext('2d');
          ctx.drawImage(img, 0, 0, w, h);
          let out = c.toDataURL('image/webp', 0.84);
          if (!out || !out.startsWith('data:image/webp')) out = c.toDataURL('image/png');
          resolve(out);
        };
        img.src = reader.result;
      };
      reader.readAsDataURL(file);
    });
  }

  window.CFWStickers = {
    EMOJIS,
    WHALE_STICKERS,
    listCustom: loadCustom,
    addCustom,
    removeCustom,
    getById,
    compressStickerFile
  };
})();
