// chat for world · Built-in Level 2 Mod: web-app（🟡 无痕临时云 App · Ephemeral Zero-Cookie Web Messenger）
// 零 Node 内置依赖，兼容 Cloudflare Workers 与 Linux Node 双底座。
// 纯内存与 sessionStorage 无痕缓存，零 Cookie / 零硬盘留存，关窗即毁。
import { WEB_APP_HTML } from '../web-app-html.js';

const WEB_APP_CSP = "default-src 'self'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src 'self' data: blob:; connect-src 'self' https: wss: http://127.0.0.1:* ws://127.0.0.1:* http://localhost:* ws://localhost:*";

function htmlResponse() {
  return new Response(WEB_APP_HTML, {
    status: 200,
    headers: {
      'content-type': 'text/html; charset=utf-8',
      'cache-control': 'no-store',
      'x-content-type-options': 'nosniff',
      'x-frame-options': 'DENY',
      'referrer-policy': 'no-referrer',
      'content-security-policy': WEB_APP_CSP
    }
  });
}

export default {
  contractVersion: 1,
  id: 'web-app',
  name: '无痕临时云 App (Web)',
  version: '1.0.0',
  tier: 2,
  source: 'builtin',
  category: 'client',
  visibility: 'public',
  trustLevel: 'yellow',
  yellowReason: '由当前服务器实时下发浏览器端代码（仅使用内存与 sessionStorage 无痕缓存，关窗即毁；长期高隐私通信建议使用本地客户端）',
  defaultEnabled: false,
  description: '免安装浏览器无痕临时云聊天客户端（纯内存与 sessionStorage 缓存、零 Cookie/硬盘留存、关窗即毁，支持 X25519 端到端加密与显式 @Bot）',
  routes: ['/plugins/web-app/', '/plugins/web-app/info', '/app'],

  async handle(_request, ctx) {
    const { subPath, method, json } = ctx;

    if (subPath === '/info' && method === 'GET') {
      return json({
        ok: true,
        id: 'web-app',
        ephemeral: true,
        storagePolicy: 'memory-and-sessionStorage-only',
        zeroCookies: true,
        zeroLongTermStorage: true,
        appUrl: '/app',
        trustNotice: '网页版由当前服务器下发，关窗即清记录'
      }, 200);
    }

    if ((subPath === '/' || subPath === '' || subPath === '/index.html') && method === 'GET') {
      return htmlResponse();
    }

    return json({ ok: false, error: 'unknown web-app route' }, 404);
  }
};
