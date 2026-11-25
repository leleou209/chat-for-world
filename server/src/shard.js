// chat for world · 路由号编解码（G4-K02）
//
// 路由号 = 服务器号 × 10^6 + 用户位，纯数字、无分隔符，总长 n+6 随服务器数增长。
// 这是全仓**唯一**允许计算分片键的地方（plan.md §14.10 不变量③）：将来码长规则若变，
// 只改这一个文件。
//
// 分工边界要写清楚：每台 100 人的容量上限**不在这里**校验。用户位是散布在
// 000001–999998 里的槽位号，不是人数计数，所以「用户位大于 100」完全合法；
// 容量由该台的 UserDO 自己原子判定（plan.md §14.3），因为只有它知道现在住了多少人。

export const USER_DIGITS = 6;
export const USER_MODULUS = 10 ** USER_DIGITS;          // 1_000_000
export const MIN_TOTAL_DIGITS = USER_DIGITS + 1;        // 服务器号至少 1 位

// 产品上限尚未裁决（plan.md §14.5.7）。这里只设一个防输入放大的护栏，
// 不是容量规划：6 位服务器号已经是 100 万台，远超任何真实需求。
export const MAX_TOTAL_DIGITS = 12;

// 由上面两个数**推导**，不另写一份常数：否则将来放宽总长时，护栏放行了但容量规划还说只能到
// 999999，两边会静默不一致。
export const MAX_SERVER_DIGITS = MAX_TOTAL_DIGITS - USER_DIGITS;      // 6
export const MAX_SERVER_NUMBER = 10 ** MAX_SERVER_DIGITS - 1;         // 999_999

// 用户位保留值：000000 与 999999 不发放用户（plan.md §14.2）。
export const RESERVED_USER_SLOTS = Object.freeze([0, USER_MODULUS - 1]);

// 只允许 ASCII 数字与 ASCII 空格。空格是为了让用户可以从界面显示里连抄带空格一起粘贴；
// 其他一切字符（字母、+/-/.、全角数字、上标数字）都拒。
const SPACES = / /g;
const ASCII_DIGITS_ONLY = /^[0-9]+$/;

/**
 * 归一化成纯数字串。任何归一化失败都返回 null，不抛异常——调用方要能区分
 * 「格式不对」与「内部错误」。
 */
function normalize(input) {
  if (typeof input !== 'string' && typeof input !== 'number') return null;
  const text = String(input).replace(SPACES, '');
  if (!ASCII_DIGITS_ONLY.test(text)) return null;
  return text;
}

/**
 * 解析路由号，返回 { server, user, digits } 或 null。
 * server 是数值，user 是 0..999999 的数值。
 *
 * 精度安全的**实际承担者是下面那条长度护栏**，不是字符串拆分本身：12 位数字远小于
 * Number.MAX_SAFE_INTEGER，改成数值拆分同样精确。变异检查证实了这点——把拆分改回数值实现，
 * 全套门禁仍全绿，因为它是等价实现。保留字符串写法的理由是让正确性不依赖护栏的取值
 * （§14.5.7 将来若放宽位宽，不必回头验一处改一处），不是因为它此刻更准。
 */
export function parseRouteId(input) {
  const digits = normalize(input);
  if (digits === null) return null;
  if (digits.length < MIN_TOTAL_DIGITS) return null;              // 服务器号会是空串
  if (digits.length > MAX_TOTAL_DIGITS) return null;             // 精度安全的实际防线，非产品上限
  if (digits[0] === '0') return null;                            // 服务器号不允许前导零/为 0

  const head = digits.slice(0, -USER_DIGITS);                     // 服务器号
  const tail = digits.slice(-USER_DIGITS);                        // 用户位
  const user = Number(tail);
  if (RESERVED_USER_SLOTS.includes(user)) return null;            // 000000 / 999999 保留

  return { server: Number(head), user, digits };
}

/** 该路由号属于哪一台。服务器号本身就是分片身份，不做哈希，所以排号对用户有意义。 */
export function shardOf(input) {
  const parsed = parseRouteId(input);
  return parsed ? String(parsed.server) : null;
}

/** DO 实例名。集中在这里，避免各处自己拼字符串而拼出不一致的键。 */
export function shardIdFor(input) {
  const server = shardOf(input);
  return server === null ? null : `user-${server}`;
}

/**
 * 分片之前的老账号所在实例名。`dos.js` 的 `randomCode()` 至今发放 6 位码（`111 111` 这种
 * 带空格的显示形式也是从它出来的），6 位码按 §14.2 的 n+6 规则**解析不出服务器号**，
 * 但它在旧部署里是活的、正在收发暂存消息。
 *
 * 这不是「兼容垫片」而是**尚未完成的迁移**：K04b 之前没有一台服务器被真正分配过排号，
 * 所以线上全部账号都还在这一份里。等 K04b 让注册发放 n+6 码、且老账号走完换号，
 * 这个分支才可以删——删之前要能证明没有 6 位码还活着。
 */
export const LEGACY_INSTANCE = 'global';

/**
 * 一个码应该投到哪个 DO 实例。返回 null 表示**不可路由**（畸形、越界、保留用户位）。
 *
 * 关键取舍：老 6 位码不能走 `parseRouteId`，因为它的用户位允许 000000/999999
 * （旧生成器没有保留位概念），按新规则会被判成非法而把老账号的连接打死。
 * 所以长度恰好为 6 时直接认定 legacy 实例，不做保留位检查；其余长度一律按集群规则。
 */
export function routingInstanceFor(input) {
  const cluster = shardIdFor(input);
  if (cluster !== null) return cluster;
  const digits = normalize(input);
  if (digits === null || digits.length !== USER_DIGITS) return null;
  return LEGACY_INSTANCE;
}

export function isValidRouteId(input) {
  return parseRouteId(input) !== null;
}

/**
 * 由服务器号与用户位合成路由号字符串。用户位固定补齐到 6 位。
 * 这里**不**加显示用的空格——界面分组方式还没定（plan.md §14.2 末注），
 * 一旦有东西依赖这个输出，分组就会永久定型。
 */
export function formatRouteId(server, user) {
  if (!Number.isInteger(server) || server < 1) return null;
  if (!Number.isInteger(user) || user < 0 || user >= USER_MODULUS) return null;
  if (RESERVED_USER_SLOTS.includes(user)) return null;
  const head = String(server);
  if (head[0] === '0') return null;
  return head + String(user).padStart(USER_DIGITS, '0');
}

/**
 * 显示用分组：服务器号与用户位之间空一格，用户位再按 3+3 断两组。
 *   1 + 111111 → `1 111 111`　　14 + 121212 → `14 121 212`
 *
 * 两个刻意的设计：
 * ① **可逆**。`parseRouteId` 会去掉 ASCII 空格，所以从界面上连着空格一起复制、粘回登录框，
 *    解析出来的还是同一个号。分组不该要求用户自己去掉空格。
 * ② **第一个空格就是 n+6 的分界**。读的人不必数位数就知道服务器号到哪为止——这正是
 *    §14.2 说的「排号对用户有意义」在显示层的兑现。
 * 用户位必须重新补齐到 6 位：走数值会丢掉前导零，`1 000 001` 变成 `1 1` 是这类代码最经典的错。
 */
export function displayRouteId(input) {
  const parsed = parseRouteId(input);
  if (parsed === null) return null;
  const tail = String(parsed.user).padStart(USER_DIGITS, '0');
  return `${parsed.server} ${tail.slice(0, 3)} ${tail.slice(3)}`;
}

function fnv1a32(text) {
  const bytes = new TextEncoder().encode(text);
  let hash = 0x811c9dc5;
  for (const byte of bytes) {
    hash ^= byte;
    hash = Math.imul(hash, 0x01000193) >>> 0;
  }
  return hash;
}

/**
 * 一个昵称在集群内应落在哪个 NickIndex 分片。与路由号无关，所以放这里而不是各算各的。
 *
 * 先转 UTF-8 再哈希：昵称是用户可控的中文，按 UTF-16 码元只取低字节会让低字节相同的字符
 * 大量同桶，且跨语言不一致——UTF-8 才是稳定规范形。FNV-1a 32 位：不需要密码学强度，
 * 只需要确定性。桶数变化会让全部昵称重新分布，所以它是协议级的数，改之前先想清楚。
 */
export function nickShardOf(nickKey) {
  const text = String(nickKey || '');
  if (!text) return null;
  return String(fnv1a32(text) % 256);
}

/**
 * 老 6 位码的规范形：去掉 ASCII 空格后必须恰好 6 位数字。
 *
 * 这里**不能**复用 `parseRouteId`：老生成器没有保留位概念，`000000`/`999999` 也可能是真实账号；
 * 而 `n+6` 规则会把 6 位码整段当成用户位、服务器号为空而判非法。别名目录要服务的是这些
 * 真实存在过的地址，所以它只认「6 位数字」这一件事，不做任何新格式的合法性判断。
 */
export function legacyCodeKey(input) {
  if (typeof input !== 'string' && typeof input !== 'number') return null;
  const text = String(input).replace(SPACES, '');
  if (text.length !== USER_DIGITS || !ASCII_DIGITS_ONLY.test(text)) return null;
  return text;
}

/**
 * 老 6 位码 → 新路由号的别名目录分片。键必须用规范形算，否则 `588 459` 与 `588459`
 * 会落进两个桶，同一份别名被写成两份。
 */
export function aliasShardOf(input) {
  const key = legacyCodeKey(input);
  return key === null ? null : String(fnv1a32(key) % 256);
}
