import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const failures = [];
const warnings = [];

function read(relative) {
  const file = path.join(root, relative);
  if (!fs.existsSync(file)) {
    failures.push(`缺少文档：${relative}`);
    return '';
  }
  return fs.readFileSync(file, 'utf8');
}

function requireText(text, label, pattern) {
  if (!pattern.test(text)) failures.push(`${label}缺少必需内容：${pattern}`);
}

const plan = read('plan.md');
const stage = read('stage-plan.md');
const history = read('history.md');
const readme = read('readme.md');

requireText(plan, 'plan.md', /stage-plan\.md/);
requireText(plan, 'plan.md', /history\.md/);
for (const status of ['已写代码', '局部验证', '双设备通过', '可发布']) {
  requireText(plan, 'plan.md 状态口径', new RegExp(status));
  requireText(stage, 'stage-plan.md 状态口径', new RegExp(status));
}

const phaseRows = [];
const taskRows = [];
const seenTaskIds = new Set();
const phaseStatus = new Set(['未开始', '已写代码', '局部验证', '双设备通过', '可发布', '暂缓']);
const taskStatus = new Set(['未开始', '已写代码', '局部验证', '双设备通过', '可发布']);

for (const rawLine of stage.split(/\r?\n/)) {
  const line = rawLine.trim();
  if (!line.startsWith('|')) continue;
  const columns = line.split('|').slice(1, -1).map((value) => value.trim());
  if (columns.length < 4) continue;

  if (/^G[0-6]$/.test(columns[0])) {
    const [id, , , status] = columns;
    phaseRows.push({ id, status });
    if (!phaseStatus.has(status)) failures.push(`${id} 使用了非法阶段状态：${status}`);
  }

  if (/^G[0-6]-[A-Z]\d{2}$/.test(columns[0])) {
    const [id, , status, evidence] = columns;
    taskRows.push({ id, status, evidence });
    if (seenTaskIds.has(id)) failures.push(`任务 ID 重复：${id}`);
    seenTaskIds.add(id);
    if (!taskStatus.has(status)) failures.push(`${id} 使用了非法任务状态：${status}`);
    if (!evidence || /^待补|^无$/.test(evidence)) failures.push(`${id} 没有可检查的证据列`);
  }
}

const expectedPhases = ['G0', 'G1', 'G2', 'G3', 'G4', 'G5', 'G6'];
for (const id of expectedPhases) {
  if (!phaseRows.some((row) => row.id === id)) failures.push(`阶段总表缺少：${id}`);
  if (!new RegExp(`^## \\d+\\. ${id}\\b`, 'm').test(stage)) failures.push(`缺少阶段章节：${id}`);
}
if (taskRows.length === 0) failures.push('没有发现任何 Gx-任务行');

function checkLinks(relative, text) {
  const directory = path.dirname(relative);
  for (const match of text.matchAll(/\[[^\]]+\]\(([^)]+)\)/g)) {
    const target = match[1].trim();
    if (!target || /^(?:https?:|mailto:|#)/i.test(target)) continue;
    const cleanTarget = target.replace(/^<|>$/g, '').split('#', 1)[0];
    const resolved = path.resolve(root, directory, cleanTarget);
    if (!fs.existsSync(resolved)) failures.push(`${relative} 链接目标不存在：${target}`);
  }
}

checkLinks('plan.md', plan);
checkLinks('stage-plan.md', stage);
checkLinks('history.md', history);
checkLinks('readme.md', readme);
checkLinks('android/README.md', read('android/README.md'));

// 章节交叉引用检查：`§14.10` 这类指向不存在小节的断链，文件链接检查抓不到，而设计文档里 § 引用最密。
// 口径：不带前缀的 `§X` 在本文档集里**任意一份存在即可**——因为本项目习惯在 stage-plan/history 里
// 直接写 plan 的小节号（「§14.4」指 plan.md），按当前文件判会全是误报。带文档前缀的（`readme §2`）
// 才严格解析到那一份文件。
const docsToCheck = {
  'plan.md': plan,
  'stage-plan.md': stage,
  'readme.md': readme,
  'history.md': history,
  'appeal.md': read('appeal.md'),
  'agent.md': read('agent.md'),
};
for (const entry of fs.readdirSync(path.join(root, 'docs'))) {
  if (entry.endsWith('.md')) docsToCheck[`docs/${entry}`] = read(`docs/${entry}`);
}
const aliasToFile = {
  plan: 'plan.md', stage: 'stage-plan.md', 'stage-plan': 'stage-plan.md',
  readme: 'readme.md', history: 'history.md', appeal: 'appeal.md', agent: 'agent.md',
  'protocol-schema': 'docs/protocol-schema.md', 'product-scope': 'docs/product-scope.md',
  'rate-limits': 'docs/rate-limits.md', 'verification-template': 'docs/verification-template.md',
  issues: 'docs/issues.md', createrlog: null,
};

const headingsOf = (text) => {
  const defined = new Set();
  for (const match of text.matchAll(/^##\s+(\d+)\./gm)) defined.add(match[1]);
  for (const match of text.matchAll(/^###\s+(\d+\.\d+)\b/gm)) defined.add(match[1]);
  return defined;
};
const headingsByDoc = new Map(Object.entries(docsToCheck).map(([name, text]) => [name, headingsOf(text)]));
const unionOfSections = new Set([...headingsByDoc.values()].flatMap((set) => [...set]));

for (const [name, text] of Object.entries(docsToCheck)) {
  for (const match of text.matchAll(/(?:(\w[\w-]*)(?:\.md)?)?\s*§(\d+(?:\.\d+)?)/g)) {
    const prefix = (match[1] || '').toLowerCase();
    const target = match[2];
    if (prefix && !(prefix in aliasToFile)) continue;   // 不是文档别名的前缀，交给别的检查
    if (prefix && aliasToFile[prefix] === null) continue; // createrlog 这类不设章节标题的文档
    if (prefix) {
      const doc = aliasToFile[prefix];
      if (!headingsByDoc.get(doc)?.has(target)) failures.push(`${name} 的章节引用断链：§${target} 在 ${doc} 中不存在`);
    } else if (!unionOfSections.has(target)) {
      // 无前置：本项目习惯在 stage-plan/history 里直接写 plan 的小节号，所以只要文档集里任何
      // 一处存在就算通过。真正要抓的是 §14.10 这种哪儿都不存在的编号。
      failures.push(`${name} 的章节引用断链：§${target} 在文档集中任何一处都不存在`);
    }
  }
}


const historyDates = [...history.matchAll(/^###\s+(\d{4}-\d{2}-\d{2})\s*$/gm)].map((match) => match[1]);
for (let index = 1; index < historyDates.length; index += 1) {
  if (historyDates[index] > historyDates[index - 1]) {
    failures.push(`history.md 日期未按倒序：${historyDates[index - 1]} 后出现 ${historyDates[index]}`);
  }
}
if (historyDates.length === 0) warnings.push('history.md 没有 YYYY-MM-DD 日期标题');

const result = {
  checkedAt: new Date().toISOString(),
  ok: failures.length === 0,
  phases: phaseRows,
  taskCount: taskRows.length,
  historyDates,
  failures,
  warnings,
};
console.log(JSON.stringify(result, null, 2));
if (failures.length > 0) process.exitCode = 1;
