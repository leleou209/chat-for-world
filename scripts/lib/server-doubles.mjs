// chat for world · 服务端测试替身（MemoryStorage + 按实例名惰性建真 DO 的假 namespace）
//
// 为什么要有这个文件：`test-nick-index` 与 `test-user-sharding` 都需要「按实例名取到**真** DO，
// 并记录每次抵达的实例与路径」。这份替身如果各写一遍，下一次改 DO 的调用约定时就只改得到一处
// ——建构 108 的教训（门禁自带的解析器/判据实现只许一份）在同一条测试基建上的翻版。
export class MemoryStorage {
  constructor() { this.values = new Map(); }
  async get(key) { return this.values.get(String(key)); }
  async put(key, value) { this.values.set(String(key), value); }
  async delete(key) { this.values.delete(String(key)); }
  async list(options = {}) {
    const prefix = String(options.prefix || '');
    const all = [...this.values.entries()].filter(([key]) => key.startsWith(prefix));
    // DO 的 storage.list 返回**字典序**且默认每页 1000 条。这里按字典序排，是为了让「某个键
    // 落在第一页之外」这类夹具断言与真环境同形——不排序的话插入序会让分页检查永远测不到东西。
    all.sort((a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0));
    return new Map(all);
  }
}

export function apiFor(origin) {
  return function api(pathname, method = 'POST', value, headers = {}) {
    const init = { method, headers: { 'content-type': 'application/json', ...headers } };
    if (value !== undefined) init.body = JSON.stringify(value);
    return new Request(`${origin}${pathname}`, init);
  };
}

export async function out(response) { return { status: response.status, body: await response.json() }; }

/**
 * 真 DO 组成的假 namespace：按实例名惰性实例化真 DO，并把每次抵达记进 sink。
 * 记录是必需的——「锁有没有被问」「注册落到哪一台」这类问题只能从调用面看出来。
 */
export function namespaceFor(Class, label, sink, env) {
  const instances = new Map();
  const plainOf = id => (id.includes('/') ? id.slice(id.indexOf('/') + 1) : id);
  function instantiate(plain) {
    if (!instances.has(plain)) instances.set(plain, new Class({ id: plain, storage: new MemoryStorage() }, env));
    return instances.get(plain);
  }
  return {
    idFromName: name => `${label}/${name}`,
    instantiate,
    instances,
    get(id) {
      const instance = instantiate(plainOf(id));
      return {
        fetch: async request => {
          const path = new URL(request.url).pathname;
          const raw = request.method === 'GET' ? '' : await request.text();
          sink.push({ label, id: plainOf(id), path, body: raw });
          // 编排会把 body 读过一次来算路由键，转发前必须原样重建，否则 DO 收到空请求。
          return instance.fetch(new Request(request.url, {
            method: request.method, headers: request.headers, body: request.method === 'GET' ? undefined : raw
          }));
        }
      };
    }
  };
}

// 替身自己**不得**再写一份昵称归一形——那是建构 104 一路在防的「第二处口径」，
// 昵称键对不上时唯一性检查会看起来通过而实际查的是另一个名字。
import { nickKey } from '../../server/src/dos.js';

/** 直接往某一台里塞一个账号，形状与 /identity + /bootstrap 走完一致（含 fp 反向索引）。 */
export async function seedAccount(env, instanceName, { code, nick, fp, listed = true, passwordHash = null }) {
  const store = env.REGISTRY.instantiate(instanceName).state.storage;
  await store.put('user:' + code, {
    code, fp, pub: { x25519: fp }, nick: nick || null, listed,
    passwordHash, passwordSalt: passwordHash ? 's' : null, recovery: passwordHash ? { salt: 's', iv: 'i', ct: 'c' } : null,
    lastSeen: Date.now(), created: Date.now(), devices: []
  });
  await store.put('fp:' + fp, code);
  if (nick && listed) await store.put('nick:' + nickKey(nick), { codes: [code] });
  return store;
}
