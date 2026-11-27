// chat for world · 表情包引擎（常用 Emoji + 泡泡鲸原生矢量贴纸包 + 用户自定义图片表情收藏）
(function () {
  const CUSTOM_KEY = 'cfw-custom-stickers-v1';
  const EMOJIS = [
    '😀','😄','😁','😆','🥹','😂','🤣','😊','😉','😍','🥰','😘',
    '😎','🤩','🥳','🤔','🤨','😮','😲','😳','🥺','😢','😭','😤',
    '👍','👎','👏','🙌','🤝','🙏','💪','✌️','👌','🫶','❤️','🧡',
    '💛','💚','💙','✨','🔥','🎉','🐳','🌊','☕','🌙','⚡','✅'
  ];

  function whaleSvg({ bg1, bg2, accent, eye, mouth, prop, caption }) {
    const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 160 160">
      <defs>
        <linearGradient id="bg" x1="0" y1="0" x2="1" y2="1">
          <stop offset="0%" stop-color="${bg1}"/>
          <stop offset="100%" stop-color="${bg2}"/>
        </linearGradient>
        <linearGradient id="body" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stop-color="#38bdf8"/>
          <stop offset="100%" stop-color="#0284c7"/>
        </linearGradient>
      </defs>
      <rect x="6" y="6" width="148" height="148" rx="34" fill="url(#bg)"/>
      <circle cx="32" cy="30" r="8" fill="${accent}" opacity=".22"/>
      <circle cx="132" cy="36" r="11" fill="${accent}" opacity=".18"/>
      <g transform="translate(0,4)">
        <path d="M126 74 C140 62 146 66 138 78 C146 86 140 94 124 85 Z" fill="#0284c7"/>
        <ellipse cx="76" cy="82" rx="48" ry="37" fill="url(#body)"/>
        <path d="M36 92 C48 112 96 114 114 96 C94 103 54 102 36 92 Z" fill="#e0f2fe"/>
        <ellipse cx="47" cy="89" rx="7" ry="4" fill="#fb7185" opacity=".45"/>
        <ellipse cx="95" cy="89" rx="7" ry="4" fill="#fb7185" opacity=".45"/>
        ${eye}
        ${mouth}
        <path d="M74 44 C70 30 62 28 58 34 M76 44 C82 28 92 28 94 36" stroke="#7dd3fc" stroke-width="3.5" fill="none" stroke-linecap="round"/>
        ${prop}
      </g>
      <rect x="28" y="120" width="104" height="25" rx="12.5" fill="#0f2942" opacity=".88"/>
      <text x="80" y="137" text-anchor="middle" fill="#ffffff" font-size="13.5" font-weight="700" font-family="Microsoft YaHei,PingFang SC,sans-serif">${caption}</text>
    </svg>`;
    return 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(svg);
  }

  const WHALE_STICKERS = [
    {
      id: 'whale-hi',
      label: '哈喽早安',
      src: whaleSvg({
        bg1: '#e0f2fe', bg2: '#bae6fd', accent: '#0284c7', caption: '哈喽早安',
        eye: '<circle cx="56" cy="76" r="5" fill="#0f172a"/><circle cx="58" cy="74" r="1.8" fill="#fff"/><circle cx="88" cy="76" r="5" fill="#0f172a"/><circle cx="90" cy="74" r="1.8" fill="#fff"/>',
        mouth: '<path d="M64 87 Q72 95 80 87" stroke="#0f172a" stroke-width="3" fill="none" stroke-linecap="round"/>',
        prop: '<circle cx="122" cy="36" r="12" fill="#facc15"/><circle cx="122" cy="36" r="16" fill="#facc15" opacity=".25"/>'
      })
    },
    {
      id: 'whale-ok',
      label: '收到!',
      src: whaleSvg({
        bg1: '#dcfce7', bg2: '#bbf7d0', accent: '#059669', caption: '收到 !',
        eye: '<circle cx="56" cy="76" r="5" fill="#0f172a"/><circle cx="58" cy="74" r="1.8" fill="#fff"/><path d="M82 76 Q88 70 94 76" stroke="#0f172a" stroke-width="3.2" fill="none" stroke-linecap="round"/>',
        mouth: '<path d="M64 86 Q72 95 80 86" stroke="#0f172a" stroke-width="3" fill="none" stroke-linecap="round"/>',
        prop: '<circle cx="122" cy="40" r="14" fill="#10b981"/><path d="M115 40 L120 45 L129 35" stroke="#fff" stroke-width="3.2" fill="none" stroke-linecap="round" stroke-linejoin="round"/>'
      })
    },
    {
      id: 'whale-like',
      label: '太赞了',
      src: whaleSvg({
        bg1: '#fef3c7', bg2: '#fde68a', accent: '#d97706', caption: '太赞了',
        eye: '<path d="M51 77 Q56 69 61 77" stroke="#0f172a" stroke-width="3.2" fill="none" stroke-linecap="round"/><path d="M83 77 Q88 69 93 77" stroke="#0f172a" stroke-width="3.2" fill="none" stroke-linecap="round"/>',
        mouth: '<path d="M63 86 Q72 97 81 86 Z" fill="#fb7185" stroke="#0f172a" stroke-width="2.2"/>',
        prop: '<polygon points="122,22 126,33 138,33 128,40 132,51 122,44 112,51 116,40 106,33 118,33" fill="#f59e0b"/>'
      })
    },
    {
      id: 'whale-happy',
      label: '开心冒泡',
      src: whaleSvg({
        bg1: '#fce7f3', bg2: '#fbcfe8', accent: '#db2777', caption: '开心冒泡',
        eye: '<path d="M50 77 L56 72 L62 77" stroke="#0f172a" stroke-width="3.2" fill="none" stroke-linecap="round" stroke-linejoin="round"/><path d="M82 77 L88 72 L94 77" stroke="#0f172a" stroke-width="3.2" fill="none" stroke-linecap="round" stroke-linejoin="round"/>',
        mouth: '<path d="M62 85 Q72 98 82 85 Z" fill="#f43f5e"/>',
        prop: '<circle cx="118" cy="32" r="7" fill="#38bdf8" opacity=".6"/><circle cx="130" cy="44" r="5" fill="#f472b6" opacity=".7"/>'
      })
    },
    {
      id: 'whale-go',
      label: '加油冲鸭',
      src: whaleSvg({
        bg1: '#ffedd5', bg2: '#fed7aa', accent: '#ea580c', caption: '加油冲鸭',
        eye: '<circle cx="56" cy="77" r="5" fill="#0f172a"/><circle cx="88" cy="77" r="5" fill="#0f172a"/><path d="M49 69 L63 72 M95 69 L81 72" stroke="#0f172a" stroke-width="2.8" stroke-linecap="round"/>',
        mouth: '<path d="M64 89 Q72 84 80 89" stroke="#0f172a" stroke-width="3" fill="none" stroke-linecap="round"/>',
        prop: '<path d="M123 22 L113 40 H122 L117 55 L133 36 H124 Z" fill="#f97316"/>'
      })
    },
    {
      id: 'whale-think',
      label: '思考一下',
      src: whaleSvg({
        bg1: '#ede9fe', bg2: '#ddd6fe', accent: '#7c3aed', caption: '思考一下',
        eye: '<circle cx="56" cy="76" r="5" fill="#0f172a"/><circle cx="54" cy="74" r="1.8" fill="#fff"/><circle cx="88" cy="76" r="5" fill="#0f172a"/><circle cx="86" cy="74" r="1.8" fill="#fff"/>',
        mouth: '<line x1="66" y1="89" x2="78" y2="87" stroke="#0f172a" stroke-width="3" stroke-linecap="round"/>',
        prop: '<circle cx="122" cy="38" r="15" fill="#7c3aed"/><text x="122" y="45" text-anchor="middle" fill="#fff" font-size="20" font-weight="800" font-family="sans-serif">?</text>'
      })
    },
    {
      id: 'whale-gn',
      label: '晚安好梦',
      src: whaleSvg({
        bg1: '#1e293b', bg2: '#0f172a', accent: '#38bdf8', caption: '晚安好梦',
        eye: '<path d="M50 77 Q56 82 62 77" stroke="#0f172a" stroke-width="3" fill="none" stroke-linecap="round"/><path d="M82 77 Q88 82 94 77" stroke="#0f172a" stroke-width="3" fill="none" stroke-linecap="round"/>',
        mouth: '<circle cx="72" cy="89" r="3.5" fill="#0f172a"/>',
        prop: '<path d="M126 24 A13 13 0 1 0 134 46 A10 10 0 1 1 126 24 Z" fill="#fde047"/>'
      })
    },
    {
      id: 'whale-hug',
      label: '给你抱抱',
      src: whaleSvg({
        bg1: '#ffe4e6', bg2: '#fecdd3', accent: '#e11d48', caption: '给你抱抱',
        eye: '<circle cx="56" cy="76" r="5" fill="#0f172a"/><circle cx="58" cy="74" r="2" fill="#fff"/><circle cx="88" cy="76" r="5" fill="#0f172a"/><circle cx="90" cy="74" r="2" fill="#fff"/>',
        mouth: '<path d="M64 87 Q72 94 80 87" stroke="#0f172a" stroke-width="3" fill="none" stroke-linecap="round"/>',
        prop: '<path d="M122 48 C108 38 108 26 116 26 C120 26 122 29 122 31 C122 29 124 26 128 26 C136 26 136 38 122 48 Z" fill="#f43f5e"/>'
      })
    }
  ];

  const MAP = new Map(WHALE_STICKERS.map(s => [s.id, s]));

  function listCustom() {
    try {
      const arr = JSON.parse(localStorage.getItem(CUSTOM_KEY) || '[]');
      return Array.isArray(arr) ? arr.filter(x => x && x.id && typeof x.src === 'string' && x.src.startsWith('data:image/')) : [];
    } catch { return []; }
  }
  function saveCustom(arr) {
    try { localStorage.setItem(CUSTOM_KEY, JSON.stringify(arr.slice(0, 32))); return true; }
    catch { return false; }
  }
  function removeCustom(id) {
    const next = listCustom().filter(x => x.id !== id);
    saveCustom(next);
    return next;
  }
  async function addCustomFromFile(file) {
    if (!file || !String(file.type || '').startsWith('image/')) throw new Error('请选择图片文件作为表情包');
    const dataUrl = await new Promise((resolve, reject) => {
      const r = new FileReader();
      r.onload = () => resolve(String(r.result || ''));
      r.onerror = () => reject(new Error('读取图片失败'));
      r.readAsDataURL(file);
    });
    const compact = await new Promise(resolve => {
      const img = new Image();
      img.onload = () => {
        try {
          const maxSide = 240;
          const scale = Math.min(1, maxSide / Math.max(img.width || 1, img.height || 1));
          const w = Math.max(32, Math.round((img.width || 160) * scale));
          const h = Math.max(32, Math.round((img.height || 160) * scale));
          const canvas = document.createElement('canvas');
          canvas.width = w; canvas.height = h;
          canvas.getContext('2d').drawImage(img, 0, 0, w, h);
          const webp = canvas.toDataURL('image/webp', 0.82);
          resolve(webp.startsWith('data:image/webp') ? webp : canvas.toDataURL('image/png'));
        } catch { resolve(dataUrl); }
      };
      img.onerror = () => resolve(dataUrl);
      img.src = dataUrl;
    });
    const item = { id: 'cs-' + Date.now().toString(36) + Math.random().toString(36).slice(2, 5), label: (file.name || '表情').replace(/\.[^.]+$/, '').slice(0, 12), src: compact };
    const list = listCustom();
    list.unshift(item);
    if (!saveCustom(list)) throw new Error('本地存储空间不足，请先清理旧表情');
    return item;
  }

  function getById(id) {
    return MAP.get(String(id || '')) || null;
  }

  window.CFWStickers = {
    EMOJIS,
    WHALE_STICKERS,
    getById,
    listCustom,
    addCustomFromFile,
    removeCustom
  };
})();
