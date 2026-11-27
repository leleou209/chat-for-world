// chat for world · (1 本地 + n 云端) 同构账户工作区状态管理
// 核心规则（2026-11-26 用户手绘图裁决）：
// 1. 1 个本地账户 1:n 对应 n 个云端服务器账户，快速互相切换管理；
// 2. 不论是否云端，每个账户工作区拥有独立的一套：空间(space)、联系人(friends)、会话记录(sessions)；
// 3. 文件管理例外：云端账户仅看本云端账户文件；本地账户作为本机存储总视图，可查看本机所有账户的全部文件。
(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  if (root) root.CFWWorkspaces = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  function normUrl(u) {
    return String(u || '').trim().replace(/\/+$/, '').toLowerCase();
  }
  function defaultSpace(avatar = 'whale') {
    return { avatar, sign: '', avatarImg: null, posts: [] };
  }
  function makeLocalWorkspace(name = '本地账户', space = null) {
    return {
      id: 'local',
      kind: 'local',
      name: name || '本地账户',
      space: space ? Object.assign(defaultSpace(), space) : defaultSpace('whale'),
      friends: [],
      sessions: {}
    };
  }
  function makeCloudWorkspace(id, opts = {}) {
    return {
      id,
      kind: 'cloud',
      serverName: opts.serverName || opts.name || '云服务器',
      serverUrl: String(opts.serverUrl || opts.url || '').trim().replace(/\/+$/, ''),
      cloudNick: opts.cloudNick || opts.nick || '',
      code: opts.code || null,
      credentialCode: opts.credentialCode || null,
      vc: opts.vc || '',
      bootstrapped: !!opts.bootstrapped,
      space: opts.space ? Object.assign(defaultSpace(), opts.space) : defaultSpace('whale'),
      friends: Array.isArray(opts.friends) ? opts.friends : [],
      sessions: opts.sessions && typeof opts.sessions === 'object' ? opts.sessions : {}
    };
  }

  function createStore(initial = {}) {
    if (initial && initial.workspaces && initial.workspaces.local) {
      const store = {
        activeId: initial.activeId || 'local',
        order: Array.isArray(initial.order) ? initial.order.slice() : Object.keys(initial.workspaces),
        workspaces: initial.workspaces,
        files: Array.isArray(initial.files) ? initial.files : []
      };
      if (!store.order.includes('local')) store.order.unshift('local');
      if (!store.workspaces[store.activeId]) store.activeId = 'local';
      return store;
    }
    const localWs = makeLocalWorkspace(initial.localNick || '本地账户', initial.space || null);
    const store = {
      activeId: 'local',
      order: ['local'],
      workspaces: { local: localWs },
      files: Array.isArray(initial.files) ? initial.files.map(f => Object.assign({ workspaceId: 'local' }, f)) : []
    };
    const servers = Array.isArray(initial.servers) ? initial.servers : [];
    servers.forEach((s, idx) => {
      if (!s || !s.url) return;
      const cid = 'cloud:' + (s.id || (idx + 1));
      const ws = makeCloudWorkspace(cid, {
        serverName: s.name || ('服务器 #' + (idx + 1)),
        serverUrl: s.url,
        cloudNick: s.cloudNick || '',
        code: s.code || null,
        credentialCode: s.credentialCode || null,
        vc: s.vc || '',
        bootstrapped: !!s.bootstrapped
      });
      store.workspaces[cid] = ws;
      store.order.push(cid);
    });
    // 无损迁移旧版单列表好友/会话：已交换本地身份或无 serverUrl 的归本地，带 serverUrl 的归对应云端工作区
    const legacyFriends = Array.isArray(initial.friends) ? initial.friends : [];
    const legacySessions = initial.sessions && typeof initial.sessions === 'object' ? initial.sessions : {};
    legacyFriends.forEach(f => {
      if (!f) return;
      let targetWs = localWs;
      if (f.serverUrl && !f.localExchanged) {
        const hitId = store.order.find(id => id !== 'local' && normUrl(store.workspaces[id].serverUrl) === normUrl(f.serverUrl));
        if (hitId) targetWs = store.workspaces[hitId];
      }
      targetWs.friends.push(f);
      const sk = f.sid || f.id || f.name;
      if (sk && legacySessions[sk]) targetWs.sessions[sk] = legacySessions[sk];
    });
    if (store.order.length > 1 && initial.preferCloud) store.activeId = store.order[1];
    return store;
  }

  function listWorkspaces(store) {
    return (store.order || []).map(id => store.workspaces[id]).filter(Boolean);
  }
  function getActive(store) {
    return store.workspaces[store.activeId] || store.workspaces.local;
  }
  function switchWorkspace(store, targetId) {
    if (!store.workspaces[targetId]) throw new Error('workspace not found: ' + targetId);
    store.activeId = targetId;
    return store.workspaces[targetId];
  }
  function addCloudWorkspace(store, opts = {}) {
    const url = String(opts.serverUrl || opts.url || '').trim().replace(/\/+$/, '');
    if (!url) throw new Error('serverUrl required');
    const id = opts.id || ('cloud:' + Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 5));
    const ws = makeCloudWorkspace(id, Object.assign({}, opts, { serverUrl: url }));
    store.workspaces[id] = ws;
    if (!store.order.includes(id)) store.order.push(id);
    return ws;
  }
  function removeCloudWorkspace(store, id) {
    if (!id || id === 'local') throw new Error('cannot remove local workspace');
    delete store.workspaces[id];
    store.order = store.order.filter(x => x !== id);
    if (store.activeId === id) store.activeId = 'local';
    return true;
  }
  function promoteToLocal(store, cloudWsId, friendFp) {
    const src = store.workspaces[cloudWsId];
    const dst = store.workspaces.local;
    if (!src || src.kind !== 'cloud') throw new Error('source must be a cloud workspace');
    const f = src.friends.find(x => x && x.fp === friendFp);
    if (!f) throw new Error('friend not found in cloud workspace');
    const existing = dst.friends.find(x => x && x.fp === friendFp);
    if (existing) {
      if (f.localNick) { existing.localNick = f.localNick; existing.localExchanged = true; }
      if (f.pub) existing.pub = f.pub;
      if (src.serverUrl) existing.originServerUrl = src.serverUrl;
      if (src.code) existing.originCode = src.code;
      return existing;
    }
    const copy = Object.assign({}, f, {
      name: f.localNick || f.name,
      localExchanged: !!(f.localExchanged || f.localNick),
      mode: 'direct',
      originCloudWsId: cloudWsId,
      originServerUrl: src.serverUrl || f.serverUrl || '',
      originCode: src.code || null
    });
    dst.friends.push(copy);
    const sk = copy.sid || copy.id || copy.name;
    if (sk && !dst.sessions[sk]) {
      dst.sessions[sk] = Array.isArray(f.messages) ? { unread: 0, messages: [] } : { unread: 0, lastT: Date.now(), msgs: [] };
    }
    return copy;
  }
  function addFileRecord(store, file, wsId) {
    const owner = wsId || store.activeId || 'local';
    const ws = store.workspaces[owner];
    const label = ws ? (ws.kind === 'local' ? '本地账户' : (ws.cloudNick ? `${ws.serverName} · ${ws.cloudNick}` : ws.serverName)) : owner;
    const rec = Object.assign({}, file, { workspaceId: owner, workspaceLabel: label });
    store.files.unshift(rec);
    return rec;
  }
  function visibleFiles(store, wsId) {
    const id = wsId || store.activeId || 'local';
    if (id === 'local') return store.files.slice();
    return store.files.filter(f => f && f.workspaceId === id);
  }
  function unreadCount(ws) {
    if (!ws || !ws.sessions) return 0;
    return Object.values(ws.sessions).reduce((sum, s) => sum + (Number(s && s.unread) || 0), 0);
  }

  return {
    createStore,
    listWorkspaces,
    getActive,
    switchWorkspace,
    addCloudWorkspace,
    removeCloudWorkspace,
    promoteToLocal,
    addFileRecord,
    visibleFiles,
    unreadCount
  };
});
