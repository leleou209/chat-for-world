// chat for world · 表情包引擎（常用 Emoji + 泡泡鲸 3D 质感矢量贴纸包 + 用户自定义图片表情收藏）
(function () {
  const CUSTOM_KEY = 'cfw-custom-stickers-v1';
  const EMOJIS = [
    '😀','😄','😁','😆','🥹','😂','🤣','😊','😉','😍','🥰','😘',
    '😎','🤩','🥳','🤔','🤨','😮','😲','😳','🥺','😢','😭','😤',
    '👍','👎','👏','🙌','🤝','🙏','💪','✌️','👌','🫶','❤️','🧡',
    '💛','💚','💙','✨','🔥','🎉','🐳','🌊','☕','🌙','⚡','✅'
  ];

  function whaleSvg({ bg1, bg2, bg3, accent, eye, mouth, prop, caption, darkCard }) {
    const pillBg = darkCard ? 'rgba(255,255,255,0.16)' : 'rgba(14,30,51,0.84)';
    const pillStroke = darkCard ? 'rgba(255,255,255,0.22)' : 'rgba(255,255,255,0.18)';
    const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 180 180">
      <defs>
        <linearGradient id="bg" x1="0" y1="0" x2="1" y2="1">
          <stop offset="0%" stop-color="${bg1}"/>
          <stop offset="55%" stop-color="${bg2}"/>
          <stop offset="100%" stop-color="${bg3 || bg2}"/>
        </linearGradient>
        <radialGradient id="glow" cx="35%" cy="22%" r="65%">
          <stop offset="0%" stop-color="#ffffff" stop-opacity="${darkCard ? '.18' : '.68'}"/>
          <stop offset="100%" stop-color="#ffffff" stop-opacity="0"/>
        </radialGradient>
        <radialGradient id="body3d" cx="38%" cy="32%" r="68%">
          <stop offset="0%" stop-color="#7dd3fc"/>
          <stop offset="42%" stop-color="#2b8ce0"/>
          <stop offset="100%" stop-color="#134270"/>
        </radialGradient>
        <linearGradient id="belly" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stop-color="#ffffff"/>
          <stop offset="100%" stop-color="#dbeafe"/>
        </linearGradient>
        <radialGradient id="bubble" cx="32%" cy="30%" r="70%">
          <stop offset="0%" stop-color="#ffffff" stop-opacity=".95"/>
          <stop offset="55%" stop-color="#bae6fd" stop-opacity=".35"/>
          <stop offset="100%" stop-color="#38bdf8" stop-opacity=".55"/>
        </radialGradient>
        <filter id="softShadow" x="-15%" y="-15%" width="130%" height="140%">
          <feDropShadow dx="0" dy="6" stdDeviation="6" flood-color="#0b223a" flood-opacity=".22"/>
        </filter>
      </defs>
      <rect x="6" y="6" width="168" height="168" rx="40" fill="url(#bg)"/>
      <rect x="6" y="6" width="168" height="168" rx="40" fill="url(#glow)"/>
      <rect x="7" y="7" width="166" height="166" rx="39" fill="none" stroke="${darkCard ? 'rgba(125,211,252,.22)' : 'rgba(255,255,255,.72)'}" stroke-width="2"/>
      <circle cx="34" cy="34" r="10" fill="${accent}" opacity=".18"/>
      <circle cx="148" cy="38" r="14" fill="${accent}" opacity=".14"/>
      <circle cx="28" cy="112" r="5" fill="url(#bubble)" opacity=".75"/>
      <ellipse cx="86" cy="126" rx="46" ry="7" fill="#0c2642" opacity="${darkCard ? '.35' : '.12'}"/>
      <g transform="translate(8,8)" filter="url(#softShadow)">
        <path d="M132 76 C149 60 156 66 146 80 C155 90 148 99 130 88 Z" fill="#18548c"/>
        <path d="M133 77 C144 67 148 70 141 79" stroke="#7dd3fc" stroke-width="2" fill="none" opacity=".55" stroke-linecap="round"/>
        <ellipse cx="80" cy="84" rx="52" ry="40" fill="url(#body3d)"/>
        <ellipse cx="64" cy="60" rx="22" ry="9" transform="rotate(-14 64 60)" fill="#ffffff" opacity=".24"/>
        <path d="M37 96 C50 119 102 121 121 100 C99 108 56 107 37 96 Z" fill="url(#belly)"/>
        <path d="M96 100 C106 112 118 110 118 100 C115 95 104 94 96 100 Z" fill="#18548c"/>
        <ellipse cx="48" cy="92" rx="8" ry="4.5" fill="#fb7185" opacity=".46"/>
        <ellipse cx="101" cy="92" rx="8" ry="4.5" fill="#fb7185" opacity=".46"/>
        <ellipse cx="78" cy="48" rx="5" ry="2" fill="#0d355c" opacity=".55"/>
        <circle cx="72" cy="33" r="6.5" fill="url(#bubble)" stroke="#ffffff" stroke-width="1" stroke-opacity=".8"/>
        <circle cx="85" cy="24" r="4.2" fill="url(#bubble)" stroke="#ffffff" stroke-width=".9" stroke-opacity=".8"/>
        <circle cx="66" cy="20" r="2.8" fill="url(#bubble)"/>
        ${eye}
        ${mouth}
        ${prop}
      </g>
      <rect x="30" y="135" width="120" height="27" rx="13.5" fill="${pillBg}" stroke="${pillStroke}" stroke-width="1"/>
      <text x="90" y="153.5" text-anchor="middle" fill="#ffffff" font-size="14" font-weight="700" letter-spacing="0.4" font-family="Microsoft YaHei,PingFang SC,sans-serif">${caption}</text>
    </svg>`;
    return 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(svg);
  }

  const WHALE_STICKERS = [
    {
      id: 'whale-hi',
      label: '哈喽早安',
      src: whaleSvg({
        bg1: '#e0f2fe', bg2: '#bae6fd', bg3: '#cffafe', accent: '#0284c7', caption: '哈喽早安',
        eye: '<circle cx="58" cy="79" r="6" fill="#0f172a"/><circle cx="60.5" cy="76.5" r="2.2" fill="#fff"/><circle cx="56" cy="81.5" r="1" fill="#7dd3fc"/><circle cx="94" cy="79" r="6" fill="#0f172a"/><circle cx="96.5" cy="76.5" r="2.2" fill="#fff"/><circle cx="92" cy="81.5" r="1" fill="#7dd3fc"/>',
        mouth: '<path d="M68 90 Q76 98 84 90" stroke="#0f172a" stroke-width="3.2" fill="none" stroke-linecap="round"/>',
        prop: '<circle cx="132" cy="34" r="13" fill="#facc15"/><circle cx="132" cy="34" r="19" fill="#fde047" opacity=".28"/>'
      })
    },
    {
      id: 'whale-ok',
      label: '收到!',
      src: whaleSvg({
        bg1: '#dcfce7', bg2: '#a7f3d0', bg3: '#d1fae5', accent: '#059669', caption: '收到 !',
        eye: '<circle cx="58" cy="79" r="6" fill="#0f172a"/><circle cx="60.5" cy="76.5" r="2.2" fill="#fff"/><path d="M87 79 Q94 72 101 79" stroke="#0f172a" stroke-width="3.4" fill="none" stroke-linecap="round"/>',
        mouth: '<path d="M68 89 Q76 98 84 89" stroke="#0f172a" stroke-width="3.2" fill="none" stroke-linecap="round"/>',
        prop: '<circle cx="133" cy="38" r="15" fill="#10b981"/><path d="M126 38 L131 43.5 L141 32.5" stroke="#fff" stroke-width="3.4" fill="none" stroke-linecap="round" stroke-linejoin="round"/>'
      })
    },
    {
      id: 'whale-like',
      label: '太赞了',
      src: whaleSvg({
        bg1: '#fef3c7', bg2: '#fde68a', bg3: '#ffedd5', accent: '#d97706', caption: '太赞了',
        eye: '<path d="M52 80 Q58 71 64 80" stroke="#0f172a" stroke-width="3.4" fill="none" stroke-linecap="round"/><path d="M88 80 Q94 71 100 80" stroke="#0f172a" stroke-width="3.4" fill="none" stroke-linecap="round"/>',
        mouth: '<path d="M66 89 Q76 101 86 89 Z" fill="#fb7185" stroke="#0f172a" stroke-width="2.2"/>',
        prop: '<polygon points="133,18 137.5,30 150,30 140,38 144,50 133,42.5 122,50 126,38 116,30 128.5,30" fill="#f59e0b"/>'
      })
    },
    {
      id: 'whale-happy',
      label: '开心冒泡',
      src: whaleSvg({
        bg1: '#fce7f3', bg2: '#fbcfe8', bg3: '#f5d0fe', accent: '#db2777', caption: '开心冒泡',
        eye: '<path d="M52 80 L58 74 L64 80" stroke="#0f172a" stroke-width="3.4" fill="none" stroke-linecap="round" stroke-linejoin="round"/><path d="M88 80 L94 74 L100 80" stroke="#0f172a" stroke-width="3.4" fill="none" stroke-linecap="round" stroke-linejoin="round"/>',
        mouth: '<path d="M65 88 Q76 102 87 88 Z" fill="#f43f5e"/>',
        prop: '<circle cx="128" cy="28" r="8" fill="#38bdf8" opacity=".68"/><circle cx="142" cy="43" r="6" fill="#f472b6" opacity=".78"/><circle cx="120" cy="45" r="4" fill="#c084fc" opacity=".7"/>'
      })
    },
    {
      id: 'whale-go',
      label: '加油冲鸭',
      src: whaleSvg({
        bg1: '#ffedd5', bg2: '#fed7aa', bg3: '#fecaca', accent: '#ea580c', caption: '加油冲鸭',
        eye: '<circle cx="58" cy="80" r="5.6" fill="#0f172a"/><circle cx="60" cy="78" r="2" fill="#fff"/><circle cx="94" cy="80" r="5.6" fill="#0f172a"/><circle cx="96" cy="78" r="2" fill="#fff"/><path d="M50 71 L65 74.5 M102 71 L87 74.5" stroke="#0f172a" stroke-width="3" stroke-linecap="round"/>',
        mouth: '<path d="M68 93 Q76 87 84 93" stroke="#0f172a" stroke-width="3.2" fill="none" stroke-linecap="round"/>',
        prop: '<path d="M135 19 L123 39 H133 L127 56 L146 34 H136 Z" fill="#f97316"/>'
      })
    },
    {
      id: 'whale-think',
      label: '思考一下',
      src: whaleSvg({
        bg1: '#ede9fe', bg2: '#ddd6fe', bg3: '#e0e7ff', accent: '#7c3aed', caption: '思考一下',
        eye: '<circle cx="58" cy="79" r="5.8" fill="#0f172a"/><circle cx="56" cy="77" r="2" fill="#fff"/><circle cx="94" cy="79" r="5.8" fill="#0f172a"/><circle cx="92" cy="77" r="2" fill="#fff"/>',
        mouth: '<line x1="69" y1="92" x2="83" y2="90" stroke="#0f172a" stroke-width="3.2" stroke-linecap="round"/>',
        prop: '<circle cx="133" cy="36" r="16" fill="#7c3aed"/><text x="133" y="43" text-anchor="middle" fill="#fff" font-size="21" font-weight="800" font-family="sans-serif">?</text>'
      })
    },
    {
      id: 'whale-gn',
      label: '晚安好梦',
      src: whaleSvg({
        bg1: '#172536', bg2: '#0f1b29', bg3: '#1e324a', accent: '#38bdf8', caption: '晚安好梦', darkCard: true,
        eye: '<path d="M52 80 Q58 86 64 80" stroke="#0f172a" stroke-width="3.2" fill="none" stroke-linecap="round"/><path d="M88 80 Q94 86 100 80" stroke="#0f172a" stroke-width="3.2" fill="none" stroke-linecap="round"/>',
        mouth: '<circle cx="76" cy="92" r="4" fill="#0f172a"/>',
        prop: '<path d="M136 22 A14 14 0 1 0 145 46 A11 11 0 1 1 136 22 Z" fill="#fde047"/><circle cx="118" cy="24" r="2.2" fill="#fef08a"/><circle cx="148" cy="20" r="1.6" fill="#bae6fd"/>'
      })
    },
    {
      id: 'whale-hug',
      label: '给你抱抱',
      src: whaleSvg({
        bg1: '#ffe4e6', bg2: '#fecdd3', bg3: '#fce7f3', accent: '#e11d48', caption: '给你抱抱',
        eye: '<circle cx="58" cy="79" r="6" fill="#0f172a"/><circle cx="60.5" cy="76.5" r="2.2" fill="#fff"/><circle cx="94" cy="79" r="6" fill="#0f172a"/><circle cx="96.5" cy="76.5" r="2.2" fill="#fff"/>',
        mouth: '<path d="M68 90 Q76 98 84 90" stroke="#0f172a" stroke-width="3.2" fill="none" stroke-linecap="round"/>',
        prop: '<path d="M133 48 C133 48 117 38 117 28 C117 23 121 19 126 19 C129.5 19 132 21.5 133 24 C134 21.5 136.5 19 140 19 C145 19 149 23 149 28 C149 38 133 48 133 48 Z" fill="#f43f5e"/>'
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
    try { localStorage.setItem(CUSTOM_KEY, JSON.stringify(list.slice(0, 24))); } catch {}
  }

  function isLikelyImageFile(file) {
    if (!file) return false;
    const type = String(file.type || '').trim().toLowerCase();
    if (type.startsWith('image/')) return true;
    if (!type || type === 'application/octet-stream') {
      const name = String(file.name || '').trim();
      if (!name || !name.includes('.')) return true;
      return /\.(png|jpe?g|webp|gif|bmp|heic|heif|avif)$/i.test(name);
    }
    return false;
  }

  function addCustomFromFile(file) {
    return new Promise((resolve, reject) => {
      if (!isLikelyImageFile(file)) {
        return reject(new Error('请选择图片文件'));
      }
      const decodeImage = (src, cleanup) => {
        const img = new Image();
        img.onerror = () => {
          if (cleanup) cleanup();
          reject(new Error('解析图片失败'));
        };
        img.onload = () => {
          try {
            const max = 220;
            const scale = Math.min(1, max / Math.max(img.width || 1, img.height || 1));
            const w = Math.max(32, Math.round((img.width || max) * scale));
            const h = Math.max(32, Math.round((img.height || max) * scale));
            const canvas = document.createElement('canvas');
            canvas.width = w;
            canvas.height = h;
            const ctx = canvas.getContext('2d');
            ctx.drawImage(img, 0, 0, w, h);
            const dataUrl = canvas.toDataURL('image/png');
            const list = loadCustom();
            const item = {
              id: 'custom-' + Date.now().toString(36),
              label: String(file.name || '自定义表情').replace(/\.[^.]+$/, '').slice(0, 12),
              src: dataUrl
            };
            list.unshift(item);
            saveCustom(list);
            if (cleanup) cleanup();
            resolve(item);
          } catch (err) {
            if (cleanup) cleanup();
            reject(new Error('解析图片失败'));
          }
        };
        img.src = src;
      };
      if (typeof URL !== 'undefined' && typeof URL.createObjectURL === 'function') {
        try {
          const objUrl = URL.createObjectURL(file);
          decodeImage(objUrl, () => { try { URL.revokeObjectURL(objUrl); } catch {} });
          return;
        } catch {}
      }
      const reader = new FileReader();
      reader.onerror = () => reject(new Error('读取图片失败'));
      reader.onload = () => {
        decodeImage(String(reader.result || ''), null);
      };
      reader.readAsDataURL(file);
    });
  }

  function removeCustom(id) {
    const next = loadCustom().filter(x => x.id !== id);
    saveCustom(next);
    return next;
  }

  function getById(id) {
    return WHALE_STICKERS.find(s => s.id === id) || loadCustom().find(s => s.id === id) || null;
  }

  window.CFWStickers = {
    EMOJIS,
    WHALE_STICKERS,
    listCustom: loadCustom,
    addCustomFromFile,
    removeCustom,
    getById
  };
})();
