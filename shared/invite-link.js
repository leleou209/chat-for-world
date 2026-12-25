// chat for world · 双端共享纯 JS 邀请链接与深度链接协议（cfw:// & Web #cfw= 回退）
// 兼容：Electron Desktop / Android WebView (<script> -> globalThis.CFWInviteLink) & Node 22+ (CJS/ESM)
// 零 Node.js 内置模块依赖、零第三方依赖；严格校验 URL 协议与防注入控制字符。
(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  if (root) root.CFWInviteLink = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  const LIMITS = Object.freeze({
    server: 512,
    name: 48,
    nick: 32,
    vc: 16,
    invite: 64,
    key: 128,
    ticket: 320,
    gid: 80,
    fp: 128,
    code: 64
  });

  const VALID_KINDS = new Set(['join', 'friend', 'group']);
  const FORBIDDEN_SCHEME_RE = /^\s*(?:javascript|data|file|vbscript|blob)\s*:/i;
  const ANY_CONTROL_RE = /[\u0000-\u001F\u007F]/;
  const NON_WS_CONTROL_RE = /[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/;
  const WHITESPACE_RE = /\s/;

  function hasAnyControlChar(str) {
    return ANY_CONTROL_RE.test(str);
  }

  function trimCap(value, maxLen) {
    const s = String(value == null ? '' : value).trim();
    if (!s) return '';
    return s.length > maxLen ? s.slice(0, maxLen) : s;
  }

  function decodeBase64UrlUtf8(input) {
    const clean = String(input || '').trim();
    if (!clean || !/^[A-Za-z0-9_-]+={0,2}$/.test(clean)) return '';
    try {
      const normalized = clean.replace(/-/g, '+').replace(/_/g, '/');
      const padded = normalized + '='.repeat((4 - (normalized.length % 4)) % 4);
      const bin = atob(padded);
      const bytes = new Uint8Array(bin.length);
      for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
      if (typeof TextDecoder === 'function') {
        return new TextDecoder('utf-8', { fatal: false }).decode(bytes);
      }
      let out = '';
      for (let i = 0; i < bytes.length; i++) out += String.fromCharCode(bytes[i]);
      return out;
    } catch (_) {
      return '';
    }
  }

  /**
   * Strictly validate & normalize a server URL.
   * Allows ONLY `https://...` or local dev `http://127.0.0.1[:port]` / `http://localhost[:port]`.
   * Rejects `javascript:`, `data:`, `file:`, `vbscript:`, credentials, backslashes, query/hash, and control characters.
   */
  function sanitizeServerUrl(raw) {
    if (typeof raw !== 'string') return '';
    if (hasAnyControlChar(raw)) return '';
    const trimmed = raw.trim();
    if (!trimmed || trimmed.length > LIMITS.server) return '';
    if (WHITESPACE_RE.test(trimmed)) return '';
    if (trimmed.includes('\\')) return '';
    if (FORBIDDEN_SCHEME_RE.test(trimmed)) return '';

    let parsed;
    try {
      parsed = new URL(trimmed);
    } catch (_) {
      return '';
    }

    const proto = parsed.protocol.toLowerCase();
    const host = parsed.hostname.toLowerCase();
    if (!host) return '';
    if (parsed.username || parsed.password) return '';
    if (parsed.search || parsed.hash) return '';

    if (proto === 'https:') {
      // Valid HTTPS server origin
    } else if (proto === 'http:') {
      if (host !== '127.0.0.1' && host !== 'localhost') return '';
    } else {
      return '';
    }

    const pathname = parsed.pathname.replace(/\/+$/, '');
    const normalized = parsed.origin + pathname;
    if (normalized.length > LIMITS.server || hasAnyControlChar(normalized)) return '';
    return normalized;
  }

  function encodeQueryPairs(pairs) {
    const parts = [];
    for (let i = 0; i < pairs.length; i++) {
      const k = pairs[i][0];
      const v = pairs[i][1];
      if (!v) continue;
      parts.push(encodeURIComponent(k) + '=' + encodeURIComponent(v));
    }
    return parts.join('&');
  }

  function buildServerJoinLink({ server = '', name = '', invite = '', key = '', ticket = '' } = {}) {
    const cleanServer = sanitizeServerUrl(server);
    if (!cleanServer) return '';
    const cleanName = trimCap(name, LIMITS.name);
    const cleanInvite = trimCap(invite, LIMITS.invite);
    const cleanKey = trimCap(key, LIMITS.key);
    const cleanTicket = trimCap(ticket, LIMITS.ticket);
    if (
      hasAnyControlChar(cleanName) ||
      hasAnyControlChar(cleanInvite) ||
      hasAnyControlChar(cleanKey) ||
      hasAnyControlChar(cleanTicket)
    ) return '';
    const qs = encodeQueryPairs([
      ['server', cleanServer],
      ['name', cleanName],
      ['invite', cleanInvite],
      ['key', cleanKey],
      ['ticket', cleanTicket]
    ]);
    return 'cfw://join?' + qs;
  }

  function buildFriendInviteLink({ server = '', nick = '', vc = '', fp = '', code = '' } = {}) {
    let cleanServer = '';
    if (server !== '' && server != null) {
      cleanServer = sanitizeServerUrl(server);
      if (!cleanServer) return '';
    }
    const cleanNick = trimCap(nick, LIMITS.nick);
    const cleanVc = trimCap(vc, LIMITS.vc);
    const cleanFp = trimCap(fp, LIMITS.fp);
    const cleanCode = trimCap(code, LIMITS.code);
    if (
      hasAnyControlChar(cleanNick) ||
      hasAnyControlChar(cleanVc) ||
      hasAnyControlChar(cleanFp) ||
      hasAnyControlChar(cleanCode)
    ) {
      return '';
    }
    if (!((cleanNick && cleanVc) || cleanCode)) return '';
    const qs = encodeQueryPairs([
      ['server', cleanServer],
      ['nick', cleanNick],
      ['vc', cleanVc],
      ['fp', cleanFp],
      ['code', cleanCode]
    ]);
    return 'cfw://friend?' + qs;
  }

  function buildGroupInviteLink({ gid = '', name = '', vc = '', server = '', token = '', exp = 0 } = {}) {
    let cleanServer = '';
    if (server !== '' && server != null) {
      cleanServer = sanitizeServerUrl(server);
      if (!cleanServer) return '';
    }
    const cleanGid = trimCap(gid, LIMITS.gid);
    const cleanName = trimCap(name, LIMITS.name);
    const cleanVc = trimCap(vc, LIMITS.vc);
    const cleanToken = trimCap(token, 128);
    const cleanExp = Number(exp) > 0 ? String(Math.floor(Number(exp))) : '';
    if (
      !cleanGid ||
      hasAnyControlChar(cleanGid) ||
      hasAnyControlChar(cleanName) ||
      hasAnyControlChar(cleanVc) ||
      hasAnyControlChar(cleanToken)
    ) {
      return '';
    }
    const qs = encodeQueryPairs([
      ['gid', cleanGid],
      ['name', cleanName],
      ['vc', cleanVc],
      ['server', cleanServer],
      ['token', cleanToken],
      ['exp', cleanExp]
    ]);
    return 'cfw://group?' + qs;
  }

  function buildWebAppShareLink(serverUrl, cfwUri) {
    const cleanServer = sanitizeServerUrl(serverUrl);
    if (!cleanServer) return '';
    const rawCfw = String(cfwUri == null ? '' : cfwUri).trim();
    if (!rawCfw || hasAnyControlChar(rawCfw) || !/^cfw:\/\//i.test(rawCfw)) return '';
    return cleanServer + '/app#cfw=' + encodeURIComponent(rawCfw);
  }

  function stripTrailingChatPunctuation(token) {
    return token.replace(/[),.;!?'"\u3002\uFF0C\uFF01\uFF1F\u3001\u300B\u3011\uFF09]+$/, '');
  }

  function unwrapWebFallbackUrl(webToken) {
    if (hasAnyControlChar(webToken) || webToken.includes('\\')) {
      return { ok: false, error: 'Invalid characters in web invite link' };
    }
    let parsed;
    try {
      parsed = new URL(webToken);
    } catch (_) {
      return { ok: false, error: 'Malformed web invite URL' };
    }
    const originCheck = sanitizeServerUrl(parsed.origin);
    if (!originCheck) {
      return { ok: false, error: 'Unsafe or disallowed web invite origin' };
    }
    const hash = parsed.hash ? parsed.hash.slice(1) : '';
    const m = /(?:^|&)cfw=([^&]+)/i.exec(hash);
    if (!m || !m[1]) {
      return { ok: false, error: 'Missing #cfw= payload in web link' };
    }
    const payload = m[1];
    let decoded = '';
    try {
      decoded = decodeURIComponent(payload);
    } catch (_) {
      decoded = '';
    }
    if (decoded && /^cfw:\/\//i.test(decoded)) {
      if (hasAnyControlChar(decoded)) {
        return { ok: false, error: 'Control characters in decoded invite link' };
      }
      return { ok: true, cfwUri: decoded };
    }
    if (decoded && FORBIDDEN_SCHEME_RE.test(decoded)) {
      return { ok: false, error: 'Blocked unsafe URI scheme in web invite payload' };
    }
    const b64Decoded = decodeBase64UrlUtf8(payload);
    if (b64Decoded && /^cfw:\/\//i.test(b64Decoded)) {
      if (hasAnyControlChar(b64Decoded)) {
        return { ok: false, error: 'Control characters in base64url invite link' };
      }
      return { ok: true, cfwUri: b64Decoded };
    }
    if (b64Decoded && FORBIDDEN_SCHEME_RE.test(b64Decoded)) {
      return { ok: false, error: 'Blocked unsafe URI scheme in base64url invite payload' };
    }
    return { ok: false, error: 'Unsupported #cfw= payload in web link' };
  }

  function parseCfwUri(cfwUri, rawSource) {
    if (!cfwUri || typeof cfwUri !== 'string') {
      return { ok: false, error: 'Empty invite link' };
    }
    if (hasAnyControlChar(cfwUri)) {
      return { ok: false, error: 'Control characters are not allowed in invite link' };
    }
    const match = /^cfw:\/\/([a-z0-9_-]+)(?:\/)?(?:\?([^#]*))?(?:#.*)?$/i.exec(cfwUri);
    if (!match) {
      return { ok: false, error: 'Malformed cfw:// invite link' };
    }

    const kind = match[1].toLowerCase();
    if (!VALID_KINDS.has(kind)) {
      return { ok: false, error: 'Unsupported invite link kind: ' + kind };
    }

    const queryStr = match[2] || '';
    const params = new URLSearchParams(queryStr);

    const rawServer = params.get('server');
    const rawName = params.get('name');
    const rawInvite = params.get('invite');
    const rawKey = params.get('key');
    const rawTicket = params.get('ticket');
    const rawNick = params.get('nick');
    const rawVc = params.get('vc');
    const rawGid = params.get('gid');
    const rawFp = params.get('fp');
    const rawCode = params.get('code');

    const allRawVals = [rawServer, rawName, rawInvite, rawKey, rawTicket, rawNick, rawVc, rawGid, rawFp, rawCode];
    for (let i = 0; i < allRawVals.length; i++) {
      if (allRawVals[i] != null && hasAnyControlChar(allRawVals[i])) {
        return { ok: false, error: 'Control characters are not allowed in invite parameters' };
      }
    }

    let server = '';
    if (rawServer != null && rawServer.trim() !== '') {
      server = sanitizeServerUrl(rawServer);
      if (!server) {
        return { ok: false, error: 'Invalid or unsafe server URL' };
      }
    }

    const name = trimCap(rawName, LIMITS.name);
    const invite = trimCap(rawInvite, LIMITS.invite);
    const key = trimCap(rawKey, LIMITS.key);
    const ticket = trimCap(rawTicket, LIMITS.ticket);
    const nick = trimCap(rawNick, LIMITS.nick);
    const vc = trimCap(rawVc, LIMITS.vc);
    const gid = trimCap(rawGid, LIMITS.gid);
    const fp = trimCap(rawFp, LIMITS.fp);
    const code = trimCap(rawCode, LIMITS.code);

    if (kind === 'join') {
      if (!server) {
        return { ok: false, error: 'Server join link requires a valid server URL' };
      }
    } else if (kind === 'friend') {
      if (!((nick && vc) || code)) {
        return { ok: false, error: 'Friend invite link requires nick & vc (or local code)' };
      }
    } else if (kind === 'group') {
      if (!gid) {
        return { ok: false, error: 'Group invite link requires gid' };
      }
    }

    return {
      ok: true,
      kind,
      server,
      name,
      invite,
      key,
      ticket,
      nick,
      vc,
      gid,
      fp,
      code,
      token: trimCap(params.get('token') || '', 128),
      exp: Math.max(0, Math.floor(Number(params.get('exp') || 0) || 0)),
      raw: rawSource
    };
  }

  function parseInviteLink(rawInput) {
    if (typeof rawInput !== 'string') {
      return { ok: false, error: 'Invite link must be a string' };
    }
    if (NON_WS_CONTROL_RE.test(rawInput)) {
      return { ok: false, error: 'Control characters are not allowed in invite link' };
    }
    const trimmed = rawInput.trim();
    if (!trimmed) {
      return { ok: false, error: 'Empty invite link' };
    }
    if (FORBIDDEN_SCHEME_RE.test(trimmed)) {
      return { ok: false, error: 'Blocked unsafe URI scheme' };
    }

    // Check for web fallback link first: https://<host>/...#cfw=<...> (or local http://127.0.0.1 / localhost)
    const webMatch = /https?:\/\/[^\s<>"']*#[^\s<>"']*cfw=[^\s<>"']+/i.exec(trimmed);
    if (webMatch) {
      const webToken = stripTrailingChatPunctuation(webMatch[0]);
      const unwrapped = unwrapWebFallbackUrl(webToken);
      if (!unwrapped.ok) return unwrapped;
      return parseCfwUri(unwrapped.cfwUri, webToken);
    }

    // Check for direct cfw:// URI (exact or embedded inside pasted chat text)
    const cfwMatch = /cfw:\/\/[^\s<>"']+/i.exec(trimmed);
    if (cfwMatch) {
      // If the entire trimmed input starts with cfw:// and has interior control chars like \r/\n/\t
      if (/^cfw:\/\//i.test(trimmed) && trimmed.length === cfwMatch[0].length && hasAnyControlChar(rawInput.trim())) {
        return { ok: false, error: 'Control characters are not allowed in invite link' };
      }
      // Reject if input starts with a disallowed scheme even if cfw:// appears later
      const prefix = trimmed.slice(0, cfwMatch.index);
      if (/(?:javascript|data|file|vbscript|blob)\s*:/i.test(prefix)) {
        return { ok: false, error: 'Blocked unsafe URI scheme' };
      }
      const cfwToken = stripTrailingChatPunctuation(cfwMatch[0]);
      return parseCfwUri(cfwToken, cfwToken);
    }

    return { ok: false, error: 'No valid cfw:// or #cfw= invite link found' };
  }

  function normalizeAccessPub(pub) {
    if (!pub) return '';
    if (typeof pub === 'string') return pub.trim();
    if (typeof pub === 'object') {
      const x = String(pub.x25519 || pub.pub || '').trim();
      const e = String(pub.ed25519 || '').trim();
      return x && e ? (x + ':' + e) : (x || e || '');
    }
    return String(pub).trim();
  }

  async function computeAccessChallengeProof(accessKey, nonce, pub) {
    const c = typeof globalThis !== 'undefined' ? globalThis.crypto : null;
    if (!c || !c.subtle) throw new Error('webcrypto_unavailable');
    const enc = new TextEncoder();
    const key = await c.subtle.importKey(
      'raw',
      enc.encode(String(accessKey || '')),
      { name: 'HMAC', hash: 'SHA-256' },
      false,
      ['sign']
    );
    const payload = 'cfw-access-v1\n' + String(nonce || '') + '\n' + normalizeAccessPub(pub);
    const sig = await c.subtle.sign('HMAC', key, enc.encode(payload));
    const bytes = new Uint8Array(sig);
    let hex = '';
    for (let i = 0; i < bytes.length; i++) hex += bytes[i].toString(16).padStart(2, '0');
    return hex;
  }

  return Object.freeze({
    LIMITS,
    sanitizeServerUrl,
    buildServerJoinLink,
    buildFriendInviteLink,
    buildGroupInviteLink,
    buildWebAppShareLink,
    parseInviteLink,
    computeAccessChallengeProof
  });
});
