// chat for world · Built-in Level 2 Mod: cloud-drive（🟡 群文件/大媒体加密云盘 · Linux盘 ↔ CF R2）
// 零 Node 内置依赖，保留历史 KV 'cloud-drive-idx' 与 Blob 前缀 'cloud-drive/' 以 100% 兼容现网数据。

function randomHex(byteLen = 6) {
  const bytes = new Uint8Array(byteLen);
  crypto.getRandomValues(bytes);
  return Array.from(bytes, b => b.toString(16).padStart(2, '0')).join('');
}

export default {
  contractVersion: 1,
  id: 'cloud-drive',
  name: '群文件加密云盘',
  version: '1.0.0',
  tier: 2,
  source: 'builtin',
  category: 'storage',
  trustLevel: 'yellow',
  yellowReason: '服务端托管加密文件对象，需遵守存储配额与到期自动清理策略',
  description: '支持群聊/私聊加密文件上传、列举与下载（Linux 本地盘 ↔ Cloudflare R2 双适配）',
  routes: ['/plugins/cloud-drive/upload', '/plugins/cloud-drive/list', '/plugins/cloud-drive/download', '/plugins/cloud-drive/delete'],

  async handle(request, ctx) {
    const { subPath, method, url, config: pluginCfg, kv, blob, requireSessionAuth, json } = ctx;
    const auth = await requireSessionAuth();
    if (auth.error) return auth.error;

    const maxBytes = Number(pluginCfg.maxFileBytes || (blob.backend === 'memory-do-fallback' ? 2 * 1024 * 1024 : 25 * 1024 * 1024));
    const ttlMs = Math.max(3600 * 1000, Number(pluginCfg.ttlHours || 336) * 3600 * 1000);

    if (subPath === '/upload' && method === 'POST') {
      let body = null;
      try { body = await request.json(); } catch { return json({ ok: false, error: 'invalid json body' }, 400); }
      const roomId = String((body && body.roomId) || 'default').trim().slice(0, 64);
      const cipherB64 = String((body && body.cipherB64) || '').trim();
      const name = String((body && body.name) || 'encrypted.bin').trim().slice(0, 128);
      const mime = String((body && body.mime) || 'application/octet-stream').trim().slice(0, 64);
      const sha256 = String((body && body.sha256) || '').trim().slice(0, 64);
      if (!cipherB64) return json({ ok: false, error: 'cipherB64 required' }, 400);
      const approxBytes = Math.floor(cipherB64.length * 0.75);
      if (approxBytes > maxBytes) {
        return json({ ok: false, error: `file exceeds cloud-drive limit (${maxBytes} bytes)` }, 413);
      }
      const now = Date.now();
      const fileId = `drv-${now}-${randomHex(6)}`;
      const meta = {
        fileId,
        roomId,
        name,
        mime,
        sha256,
        size: approxBytes,
        iv: String(body.iv || '').slice(0, 64),
        uploaderCode: String((auth.session && auth.session.code) || body.uploaderCode || '').slice(0, 24),
        backend: blob.backend,
        createdAt: now,
        expiresAt: now + ttlMs
      };
      await blob.put(`cloud-drive/${fileId}`, cipherB64, meta);
      const idx = (await kv.get('cloud-drive-idx')) || { files: {} };
      idx.files[fileId] = meta;
      await kv.put('cloud-drive-idx', idx);
      return json({ ok: true, file: meta, backend: blob.backend }, 200);
    }

    if (subPath === '/list' && method === 'GET') {
      const roomId = String(url.searchParams.get('roomId') || '').trim();
      const idx = (await kv.get('cloud-drive-idx')) || { files: {} };
      const now = Date.now();
      const list = Object.values(idx.files || {})
        .filter(f => f && f.expiresAt > now && (!roomId || f.roomId === roomId))
        .sort((a, b) => b.createdAt - a.createdAt);
      return json({ ok: true, backend: blob.backend, files: list }, 200);
    }

    if (subPath === '/download' && method === 'GET') {
      const fileId = String(url.searchParams.get('fileId') || '').trim();
      if (!fileId) return json({ ok: false, error: 'fileId required' }, 400);
      const idx = (await kv.get('cloud-drive-idx')) || { files: {} };
      const meta = idx.files && idx.files[fileId];
      if (!meta || meta.expiresAt <= Date.now()) return json({ ok: false, error: 'file not found or expired' }, 404);
      const blobRes = await blob.get(`cloud-drive/${fileId}`);
      if (!blobRes) return json({ ok: false, error: 'blob payload missing' }, 404);
      return json({ ok: true, file: meta, cipherB64: blobRes.dataB64, backend: blob.backend }, 200);
    }

    if (subPath === '/delete' && method === 'POST') {
      let body = null;
      try { body = await request.json(); } catch { return json({ ok: false, error: 'invalid json body' }, 400); }
      const fileId = String((body && body.fileId) || '').trim();
      if (!fileId) return json({ ok: false, error: 'fileId required' }, 400);
      const idx = (await kv.get('cloud-drive-idx')) || { files: {} };
      const meta = idx.files && idx.files[fileId];
      if (!meta) return json({ ok: false, error: 'file not found' }, 404);
      if (auth.session && auth.session.code && meta.uploaderCode && meta.uploaderCode !== auth.session.code) {
        return json({ ok: false, error: 'only uploader can delete this cloud-drive file' }, 403);
      }
      await blob.delete(`cloud-drive/${fileId}`);
      delete idx.files[fileId];
      await kv.put('cloud-drive-idx', idx);
      return json({ ok: true, deleted: fileId }, 200);
    }

    return json({ ok: false, error: 'unknown cloud-drive route' }, 404);
  }
};
