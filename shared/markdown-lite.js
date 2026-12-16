// chat for world · 双端共享纯 JS 安全 Markdown 渲染器与轻量代码块语法高亮
// 兼容：Electron Desktop / Android WebView (<script> -> globalThis.CFWMarkdown) & Node 22+ (CJS/ESM)
// 零 Node.js 内置模块依赖、零第三方依赖；严格遵循「先转义 HTML 实体 -> 抽离代码块 -> 局部高亮 -> 内联解析」防 XSS 管线。
(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  if (root) root.CFWMarkdown = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  /* ==================== Step 1: HTML 实体转义 ==================== */
  function escapeHtml(s) {
    return String(s == null ? '' : s)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  /* ==================== 快速语法探测（纯文本聊天零开销） ==================== */
  const MD_DETECT_RE = /```|`[^`\n]+`|\*\*[^\s*]|~~[^\s~]|(?:^|[\s(\[（【])\*[^\s*\n]+|\bhttps?:\/\/\S+|\[[^\]]+\]\(https?:\/\/|(?:^|\n)(?:>|[-*]|\d+\.)\s+\S/;
  const MENTION_DETECT_RE = /(?:^|[\s(\[（【,;，。])@[^\s@]{1,32}/;

  function hasMarkdownSyntax(text) {
    if (typeof text !== 'string' || text.length < 2) return false;
    return MD_DETECT_RE.test(text);
  }

  function hasMentionSyntax(text) {
    if (typeof text !== 'string' || text.length < 2) return false;
    return MENTION_DETECT_RE.test(text);
  }

  /* ==================== Step 3: 零依赖轻量代码块语法高亮 ==================== */
  const LANG_ALIASES = Object.freeze({
    js: 'js',
    javascript: 'js',
    jsx: 'js',
    mjs: 'js',
    cjs: 'js',
    ts: 'ts',
    typescript: 'ts',
    tsx: 'ts',
    py: 'python',
    python: 'python',
    json: 'json',
    jsonc: 'json',
    sh: 'bash',
    bash: 'bash',
    shell: 'bash',
    zsh: 'bash',
    go: 'go',
    golang: 'go',
    rs: 'rust',
    rust: 'rust',
    sql: 'sql',
    html: 'html',
    htm: 'html',
    xml: 'html',
    svg: 'html',
    css: 'css',
    scss: 'css',
    less: 'css'
  });

  const KEYWORDS_JS = new Set([
    'async', 'await', 'break', 'case', 'catch', 'class', 'const', 'continue',
    'debugger', 'default', 'delete', 'do', 'else', 'export', 'extends', 'false',
    'finally', 'for', 'from', 'function', 'if', 'import', 'in', 'instanceof',
    'let', 'new', 'null', 'of', 'return', 'static', 'super', 'switch', 'this',
    'throw', 'true', 'try', 'typeof', 'undefined', 'var', 'void', 'while',
    'with', 'yield'
  ]);

  const KEYWORDS_TS = new Set([
    ...KEYWORDS_JS,
    'abstract', 'as', 'declare', 'enum', 'implements', 'interface', 'keyof',
    'namespace', 'never', 'private', 'protected', 'public', 'readonly', 'type',
    'unknown'
  ]);

  const KEYWORDS_PYTHON = new Set([
    'False', 'None', 'True', 'and', 'as', 'assert', 'async', 'await', 'break',
    'class', 'continue', 'def', 'del', 'elif', 'else', 'except', 'finally',
    'for', 'from', 'global', 'if', 'import', 'in', 'is', 'lambda', 'nonlocal',
    'not', 'or', 'pass', 'raise', 'return', 'try', 'while', 'with', 'yield'
  ]);

  const KEYWORDS_JSON = new Set(['true', 'false', 'null']);

  const KEYWORDS_BASH = new Set([
    'case', 'do', 'done', 'elif', 'else', 'esac', 'export', 'fi', 'for',
    'function', 'if', 'in', 'local', 'readonly', 'return', 'select', 'set',
    'shift', 'then', 'trap', 'unset', 'until', 'while', 'echo', 'cd', 'exit'
  ]);

  const KEYWORDS_GO = new Set([
    'break', 'case', 'chan', 'const', 'continue', 'default', 'defer', 'else',
    'fallthrough', 'false', 'for', 'func', 'go', 'goto', 'if', 'import',
    'interface', 'iota', 'map', 'nil', 'package', 'range', 'return', 'select',
    'struct', 'switch', 'true', 'type', 'var'
  ]);

  const KEYWORDS_RUST = new Set([
    'as', 'async', 'await', 'break', 'const', 'continue', 'crate', 'dyn',
    'else', 'enum', 'extern', 'false', 'fn', 'for', 'if', 'impl', 'in', 'let',
    'loop', 'match', 'mod', 'move', 'mut', 'pub', 'ref', 'return', 'self',
    'Self', 'static', 'struct', 'super', 'trait', 'true', 'type', 'unsafe',
    'use', 'where', 'while'
  ]);

  const KEYWORDS_SQL = new Set([
    'add', 'all', 'alter', 'and', 'as', 'asc', 'between', 'by', 'case',
    'create', 'delete', 'desc', 'distinct', 'drop', 'else', 'end', 'exists',
    'false', 'from', 'group', 'having', 'in', 'index', 'inner', 'insert',
    'into', 'is', 'join', 'key', 'left', 'like', 'limit', 'not', 'null',
    'offset', 'on', 'or', 'order', 'outer', 'primary', 'right', 'select',
    'set', 'table', 'then', 'true', 'union', 'unique', 'update', 'values',
    'when', 'where'
  ]);

  const KEYWORDS_CSS = new Set([
    'important', 'media', 'keyframes', 'import', 'supports', 'from', 'to',
    'none', 'auto', 'inherit', 'initial', 'flex', 'grid', 'block', 'inline',
    'solid', 'dashed', 'transparent', 'absolute', 'relative', 'fixed', 'sticky'
  ]);

  const KEYWORDS_GENERIC = new Set([
    'if', 'else', 'for', 'while', 'return', 'function', 'class', 'const',
    'let', 'var', 'true', 'false', 'null', 'import', 'export', 'def', 'fn',
    'pub', 'struct', 'type', 'async', 'await', 'try', 'catch', 'throw', 'new'
  ]);

  function normalizeLang(lang) {
    const clean = String(lang == null ? '' : lang).trim().toLowerCase().replace(/[^a-z0-9_+#.-]/g, '').slice(0, 24);
    return { display: clean || 'code', norm: LANG_ALIASES[clean] || clean };
  }

  function getKeywordSet(norm) {
    switch (norm) {
      case 'js': return KEYWORDS_JS;
      case 'ts': return KEYWORDS_TS;
      case 'python': return KEYWORDS_PYTHON;
      case 'json': return KEYWORDS_JSON;
      case 'bash': return KEYWORDS_BASH;
      case 'go': return KEYWORDS_GO;
      case 'rust': return KEYWORDS_RUST;
      case 'sql': return KEYWORDS_SQL;
      case 'css': return KEYWORDS_CSS;
      default: return KEYWORDS_GENERIC;
    }
  }

  function tokSpan(cls, content) {
    return `<span class="md-tok-${cls}">${content}</span>`;
  }

  /**
   * 对已完成 HTML 转义的代码片段进行单遍安全语法高亮。
   * 单遍正则保证注释/字符串内的内容不会被二次匹配，且不会破坏 &lt; &gt; &amp; &quot; &#39; 等实体。
   */
  function highlightCode(escapedCode, lang) {
    const src = String(escapedCode == null ? '' : escapedCode);
    if (!src) return '';
    const { norm } = normalizeLang(lang);

    // JSON 专用高亮（键名、字符串、数字、布尔/null）
    if (norm === 'json') {
      const jsonRe = /(\/\/[^\n]*|\/\*[\s\S]*?\*\/)|(&quot;(?:\\[^\n]|[^\\\n&]|&(?!quot;))*&quot;)(\s*:)?|\b(true|false|null)\b|\b(-?\d+(?:\.\d+)?(?:[eE][+-]?\d+)?)\b|(&(?:#\d+|#x[0-9a-fA-F]+|[a-zA-Z]+);)/g;
      return src.replace(jsonRe, function (match, cmt, str, colon, kw, num, ent) {
        if (cmt) return tokSpan('cmt', cmt);
        if (str) return colon ? tokSpan('kw', str) + colon : tokSpan('str', str);
        if (kw) return tokSpan('kw', kw);
        if (num) return tokSpan('num', num);
        if (ent) return ent;
        return match;
      });
    }

    // HTML / XML 专用高亮（注释、标签名、属性值字符串）
    if (norm === 'html') {
      const htmlRe = /(&lt;!--[\s\S]*?--&gt;)|(&lt;\/?[a-zA-Z][a-zA-Z0-9:-]*)|(&quot;(?:\\[^\n]|[^\\\n&]|&(?!quot;))*&quot;|&#39;(?:\\[^\n]|[^\\\n&]|&(?!#39;))*&#39;)|(&(?:#\d+|#x[0-9a-fA-F]+|[a-zA-Z]+);)/g;
      return src.replace(htmlRe, function (match, cmt, tag, str, ent) {
        if (cmt) return tokSpan('cmt', cmt);
        if (tag) return tokSpan('kw', tag);
        if (str) return tokSpan('str', str);
        if (ent) return ent;
        return match;
      });
    }

    // 通用编程语言高亮（JS/TS/Python/Bash/Go/Rust/SQL/CSS）
    const kwSet = getKeywordSet(norm);
    const caseInsensitiveKw = norm === 'sql';
    const allowHashComment = norm === 'python' || norm === 'bash';
    const allowSqlComment = norm === 'sql';
    const allowSlashComment = norm !== 'python' && norm !== 'bash';
    const allowBacktickStr = norm === 'js' || norm === 'ts' || norm === 'go' || norm === 'bash';

    const commentParts = [];
    if (allowSlashComment) {
      commentParts.push('\\/\\*[^]*?\\*\\/');
      commentParts.push('\\/\\/[^\\n]*');
    }
    if (allowHashComment) {
      commentParts.push('#[^\\n]*');
    }
    if (allowSqlComment) {
      commentParts.push('--[^\\n]*');
    }
    const cmtPattern = commentParts.length ? commentParts.join('|') : '(?!)';

    const strParts = [
      '&quot;(?:\\\\[^\\n]|[^\\\\\\n&]|&(?!quot;))*&quot;',
      '&#39;(?:\\\\[^\\n]|[^\\\\\\n&]|&(?!#39;))*&#39;'
    ];
    if (allowBacktickStr) {
      strParts.push('`(?:\\\\[\\s\\S]|[^\\\\`])*`');
    }
    const strPattern = strParts.join('|');

    // 先匹配字符串（含 &quot; / &#39;）与注释，再放行其它 HTML 实体（避免 &#39; 中的数字被误标），再匹配数字与关键字
    const masterRe = new RegExp(
      `(${cmtPattern})|(${strPattern})|(&(?:#\\d+|#x[0-9a-fA-F]+|[a-zA-Z]+);)|\\b(0x[0-9a-fA-F_]+|0b[01_]+|0o[0-7_]+|\\d+(?:\\.\\d+)?(?:[eE][+-]?\\d+)?)\\b|\\b([A-Za-z_][A-Za-z0-9_]*)\\b`,
      'g'
    );

    return src.replace(masterRe, function (match, cmt, str, ent, num, ident) {
      if (cmt) return tokSpan('cmt', cmt);
      if (str) return tokSpan('str', str);
      if (ent) return ent;
      if (num) return tokSpan('num', num);
      if (ident) {
        const lookup = caseInsensitiveKw ? ident.toLowerCase() : ident;
        if (kwSet.has(lookup)) return tokSpan('kw', ident);
      }
      return match;
    });
  }

  /* ==================== Step 4: 安全链接与内联 Markdown 渲染 ==================== */
  // 严格仅允许 http:// 和 https:// 协议，且拒绝任何转义后的引号或尖括号，杜绝属性注入与 javascript:/data:/vbscript:
  const SAFE_URL_RE = /^https?:\/\/[^\s]+$/i;
  const UNSAFE_URL_FRAG_RE = /(?:&quot;|&#39;|&lt;|&gt;|[\u0000-\u001f\u007f])/;

  function isSafeEscapedUrl(escapedUrl) {
    if (typeof escapedUrl !== 'string') return false;
    const trimmed = escapedUrl.trim();
    if (!trimmed || trimmed.length > 2048) return false;
    if (!SAFE_URL_RE.test(trimmed)) return false;
    if (UNSAFE_URL_FRAG_RE.test(trimmed)) return false;
    return true;
  }

  function trimTrailingUrlPunct(url) {
    let clean = url;
    let tail = '';
    while (clean.length > 0) {
      const last = clean[clean.length - 1];
      if (last === '.' || last === ',' || last === '!' || last === '?' || last === ';' || last === ':') {
        tail = last + tail;
        clean = clean.slice(0, -1);
      } else if (last === ')') {
        const opens = (clean.match(/\(/g) || []).length;
        const closes = (clean.match(/\)/g) || []).length;
        if (closes > opens) {
          tail = last + tail;
          clean = clean.slice(0, -1);
        } else {
          break;
        }
      } else {
        break;
      }
    }
    return { clean, tail };
  }

  function applyEmphasis(text) {
    let out = text;
    // Bold: **text**
    out = out.replace(/\*\*(?=\S)([^\n]*?\S)\*\*/g, '<strong>$1</strong>');
    // Strikethrough: ~~text~~
    out = out.replace(/~~(?=\S)([^\n]*?\S)~~/g, '<del>$1</del>');
    // Italic: *text* (non-greedy, avoids list bullets and math like 2 * 3 * 4)
    out = out.replace(/(^|[^*])\*([^\s*](?:[^*\n]*?[^\s*])?)\*(?!\*)/g, '$1<em>$2</em>');
    return out;
  }

  function escapeRegExp(s) {
    return String(s || '').replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  }

  function applyMentionHighlight(escapedStr, opts, stashFn) {
    if (!escapedStr || escapedStr.indexOf('@') === -1) return escapedStr;
    const cfg = opts && typeof opts === 'object' ? opts : {};
    const myNickLower = String(cfg.myNick || '').trim().toLowerCase();
    const myCodeLower = String(cfg.myCode || '').trim().toLowerCase();
    const highlightAll = cfg.highlightAll !== false;
    const names = Array.isArray(cfg.mentionNames)
      ? Array.from(new Set(cfg.mentionNames.map(n => String(n || '').trim()).filter(Boolean)))
          .sort((a, b) => b.length - a.length)
          .slice(0, 60)
      : [];
    const nameAlts = names.map(n => escapeRegExp(escapeHtml(n)));
    const parts = [
      ...nameAlts,
      '(?:所有人|all|everyone)',
      '[^\\s@<>&"\'`()\\[\\]{}，。！？；：、\\x00]{1,32}'
    ];
    const re = new RegExp(
      `(^|[\\s(\\[（【,;，。>])(@(?:${parts.join('|')}))(?=$|[\\s)\\]）】.,!?;:，。！？；：<])`,
      'gi'
    );
    return escapedStr.replace(re, function (full, prefix, mentionTok) {
      const handle = mentionTok.slice(1);
      const handleLower = handle.toLowerCase();
      const isAll = handleLower === '所有人' || handleLower === 'all' || handleLower === 'everyone';
      const isBot = handleLower === 'bot' || handleLower === 'ai' || handleLower === '助手';
      const isMe = Boolean(
        (isAll && highlightAll) ||
        (myNickLower && handleLower === myNickLower) ||
        (myCodeLower && handleLower === myCodeLower)
      );
      const cls = 'md-mention' + (isMe ? ' is-me' : '') + (isAll ? ' is-all' : '') + (isBot ? ' is-bot' : '');
      const spanHtml = `<span class="${cls}">${mentionTok}</span>`;
      return prefix + (typeof stashFn === 'function' ? stashFn(spanHtml) : spanHtml);
    });
  }

  function renderMentions(text, opts) {
    if (text == null) return '';
    const raw = String(text).replace(/\0/g, '').replace(/\r\n?/g, '\n');
    if (!raw) return '';
    const escaped = escapeHtml(raw);
    return applyMentionHighlight(escaped, opts).replace(/\n/g, '<br>');
  }

  function renderInline(escapedLine, opts) {
    if (!escapedLine) return '';
    const tokens = [];
    function stash(html) {
      const idx = tokens.length;
      tokens.push(html);
      return `\x00MD_INL_${idx}\x00`;
    }

    // 1. 抽离行内代码 `...`，防止内部符号被加粗/斜体/链接规则破坏
    let s = escapedLine.replace(/`([^`\n]+?)`/g, function (_, code) {
      return stash(`<code class="md-inline-code">${code}</code>`);
    });

    // 2. Markdown 链接 [label](url)：严格仅放行 http:// 与 https://
    s = s.replace(/\[([^\]\n]+?)\]\(([^\s)\n]+)\)/g, function (full, label, rawUrl) {
      const trimmedUrl = rawUrl.trim();
      if (!isSafeEscapedUrl(trimmedUrl)) {
        // 非 http(s) 链接（如 javascript:, data:, vbscript:）绝不生成 <a> 标签，保留纯转义文本
        return full;
      }
      const renderedLabel = applyEmphasis(label);
      return stash(
        `<a class="md-link" href="${trimmedUrl}" target="_blank" rel="noopener noreferrer">${renderedLabel}</a>`
      );
    });

    // 3. 裸 URL (https://... / http://...)
    s = s.replace(/(^|[\s(\[（【])(https?:\/\/(?:(?!&quot;|&#39;|&lt;|&gt;)[^\s\x00])+)/gi, function (full, prefix, rawUrl) {
      const { clean, tail } = trimTrailingUrlPunct(rawUrl);
      if (!isSafeEscapedUrl(clean)) return full;
      return prefix + stash(
        `<a class="md-link" href="${clean}" target="_blank" rel="noopener noreferrer">${clean}</a>`
      ) + tail;
    });

    // 4. 加粗 / 删除线 / 斜体
    s = applyEmphasis(s);

    // 4.5 @提及高亮（在恢复行内代码与链接占位符前执行，避免破坏 URL/@ 邮箱或行内代码）
    if (!opts || opts.highlightMentions !== false) {
      s = applyMentionHighlight(s, opts, stash);
    }

    // 5. 还原行内占位符（最多两遍，支持 [`code`](https://...) 嵌套）
    for (let pass = 0; pass < 2 && tokens.length > 0 && s.indexOf('\x00MD_INL_') !== -1; pass++) {
      s = s.replace(/\x00MD_INL_(\d+)\x00/g, function (_, idxStr) {
        const idx = Number(idxStr);
        return idx >= 0 && idx < tokens.length ? tokens[idx] : '';
      });
    }
    return s;
  }

  /* ==================== 主管线：renderMarkdown(text, opts) ==================== */
  function renderMarkdown(text, opts) {
    if (text == null) return '';
    // 剔除空字节（保证内部占位符 \x00 无法被外部输入伪造）并统一换行符
    const raw = String(text).replace(/\0/g, '').replace(/\r\n?/g, '\n');
    if (!raw) return '';

    // Step 1: 严格先转义全部 HTML 实体
    const escaped = escapeHtml(raw);

    // Step 2 & 3: 抽离围栏代码块并执行零依赖轻量高亮
    const codeBlocks = [];
    const withPlaceholders = escaped.replace(
      /(^|\n)```([a-zA-Z0-9_+#.-]{0,24})[ \t]*\n([\s\S]*?)(?:\n```[ \t]*(?=\n|$)|```[ \t]*(?=\n|$))/g,
      function (_, leadingNl, rawLang, codeBody) {
        const { display } = normalizeLang(rawLang);
        const highlighted = highlightCode(codeBody, rawLang);
        const html = `<div class="md-code-block"><div class="md-code-head"><span>${escapeHtml(display)}</span></div><pre class="md-code-pre"><code class="md-code">${highlighted}</code></pre></div>`;
        const idx = codeBlocks.length;
        codeBlocks.push(html);
        return `${leadingNl}\x00MD_CODE_${idx}\x00`;
      }
    );

    // Step 4: 按行解析块级结构（引用、无序列表、有序列表、普通段落与换行）
    const lines = withPlaceholders.split('\n');
    const blocks = [];
    let i = 0;

    while (i < lines.length) {
      const line = lines[i];

      // 代码块占位符行
      if (/^\x00MD_CODE_\d+\x00$/.test(line.trim())) {
        blocks.push({ type: 'block', html: line.trim() });
        i++;
        continue;
      }

      // 引用块 (> ...) —— 已转义为 &gt;
      if (/^&gt;(?:[ \t]|$)/.test(line)) {
        const qLines = [];
        while (i < lines.length && /^&gt;(?:[ \t]|$)/.test(lines[i])) {
          const inner = lines[i].replace(/^&gt;[ \t]?/, '');
          qLines.push(renderInline(inner, opts));
          i++;
        }
        blocks.push({ type: 'block', html: `<blockquote class="md-quote">${qLines.join('<br>')}</blockquote>` });
        continue;
      }

      // 无序列表 (- item / * item)
      if (/^[-*][ \t]+\S/.test(line)) {
        const items = [];
        while (i < lines.length && /^[-*][ \t]+\S/.test(lines[i])) {
          const inner = lines[i].replace(/^[-*][ \t]+/, '');
          items.push(`<li>${renderInline(inner, opts)}</li>`);
          i++;
        }
        blocks.push({ type: 'block', html: `<ul class="md-list">${items.join('')}</ul>` });
        continue;
      }

      // 有序列表 (1. item)
      if (/^\d+\.[ \t]+\S/.test(line)) {
        const items = [];
        while (i < lines.length && /^\d+\.[ \t]+\S/.test(lines[i])) {
          const inner = lines[i].replace(/^\d+\.[ \t]+/, '');
          items.push(`<li>${renderInline(inner, opts)}</li>`);
          i++;
        }
        blocks.push({ type: 'block', html: `<ol class="md-list">${items.join('')}</ol>` });
        continue;
      }

      // 普通文本行（保留换行）
      const paraLines = [];
      while (
        i < lines.length &&
        !/^\x00MD_CODE_\d+\x00$/.test(lines[i].trim()) &&
        !/^&gt;(?:[ \t]|$)/.test(lines[i]) &&
        !/^[-*][ \t]+\S/.test(lines[i]) &&
        !/^\d+\.[ \t]+\S/.test(lines[i])
      ) {
        paraLines.push(renderInline(lines[i], opts));
        i++;
      }
      blocks.push({ type: 'text', html: paraLines.join('<br>') });
    }

    // 拼接块与段落（相邻块级元素之间不额外插入 <br>）
    let rendered = '';
    for (let b = 0; b < blocks.length; b++) {
      const cur = blocks[b];
      if (!cur.html) continue;
      if (rendered && cur.type === 'text' && blocks[b - 1] && blocks[b - 1].type === 'text') {
        rendered += '<br>' + cur.html;
      } else {
        rendered += cur.html;
      }
    }

    // Step 5: 还原代码块占位符
    if (codeBlocks.length > 0) {
      rendered = rendered.replace(/\x00MD_CODE_(\d+)\x00/g, function (_, idxStr) {
        const idx = Number(idxStr);
        return idx >= 0 && idx < codeBlocks.length ? codeBlocks[idx] : '';
      });
    }

    return rendered;
  }

  return Object.freeze({
    escapeHtml,
    hasMarkdownSyntax,
    hasMentionSyntax,
    renderMarkdown,
    renderMentions,
    highlightCode
  });
});
