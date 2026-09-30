// check-plan「章节引用断链」规则自身的可失败性检查。
// 这条门禁新加时踩过一次典型失效：无前置分支被同一个 null 短路成死代码，插入 §14.88 仍然全绿；
// 第二版又踩过一次——用例之间不还原文件，前一条注入污染了后一条的归属判定。两种失效都表现为
// 「门禁在绿着，但什么都没验」。所以这里同时钉三件事：干净态必须绿、每条注入必须把**自己那个编号**
// 报出来、跑完必须逐字节还原。
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const absolute = (relative) => path.join(root, relative);

// anchor 必须取自当前文档的真实片段；未命中时报错而不是静默跳过，否则用例等于没跑。
const cases = [
  {
    label: '无前置引用 → 按整个文档集判定存在性',
    file: 'plan.md',
    anchor: '与 appeal.md §3 第 8 条）',
    inject: '见 §14.88、与 appeal.md §3 第 8 条）',
    expect: '§14.88',
    expectMentions: ['文档集中任何一处都不存在'],
  },
  {
    label: '重现本轮真实缺陷 → §14.10 这种哪儿都不存在的编号',
    file: 'plan.md',
    anchor: '与 appeal.md §3 第 8 条）',
    inject: '见 §14.10 与 appeal.md §3 第 8 条）',
    expect: '§14.10',
    expectMentions: ['文档集中任何一处都不存在'],
  },
  {
    label: '带文档名前缀 → 严格查那一份文件',
    file: 'stage-plan.md',
    anchor: '依据 plan.md §14.9。',
    inject: '依据 readme §99 与 plan.md §14.9。',
    expect: '§99',
    expectMentions: ['readme.md 中不存在'],
  },
];

function checkPlan() {
  try {
    execFileSync(process.execPath, ['scripts/check-plan.mjs'], { cwd: root, encoding: 'utf8' });
    return { red: false, failures: [] };
  } catch (error) {
    const text = String(error.stdout || '').trim();
    let parsed = null;
    try { parsed = text ? JSON.parse(text) : null; } catch { parsed = null; }
    return { red: true, failures: parsed ? parsed.failures : ['(check-plan 输出无法解析)'] };
  }
}

const baseline = new Map();
for (const item of cases) if (!baseline.has(item.file)) baseline.set(item.file, fs.readFileSync(absolute(item.file), 'utf8'));
const writeBaseline = () => { for (const [file, text] of baseline) fs.writeFileSync(absolute(file), text); };

const before = checkPlan();
const results = [];
for (const item of cases) {
  // 每条用例开始前先还原全部受测文件：否则上一条注入会让本条因「残留」而非自己的注入变红。
  writeBaseline();
  const text = baseline.get(item.file);
  if (!text.includes(item.anchor)) { results.push({ label: item.label, error: '锚点未命中：' + item.anchor }); continue; }
  fs.writeFileSync(absolute(item.file), text.replace(item.anchor, item.inject));
  const outcome = checkPlan();
  // 归属要求：失败项必须点名本次注入的编号，且出现在被改的那个文件里。
  const matched = outcome.failures.filter(f => f.includes(item.expect) && f.includes(item.file));
  results.push({
    label: item.label,
    wentRed: outcome.red,
    attributed: matched.length > 0,
    messageWordedAsExpected: matched.some(f => item.expectMentions.every(phrase => f.includes(phrase))),
    otherFailures: outcome.failures.filter(f => !f.includes(item.expect)),
    failure: matched[0] || '(未找到归因于本用例的失败)',
  });
}
writeBaseline();

const restored = [...baseline].every(([file, text]) => fs.readFileSync(absolute(file), 'utf8') === text);
const usable = results.filter(item => !item.error);

const problems = [];
if (before.red) problems.push('干净态本应全绿，当前已有失败：' + JSON.stringify(before.failures));
if (!restored) problems.push('跑完还原失败：文件与基线不一致');
if (usable.length !== cases.length) problems.push('有用例因锚点未命中被跳过，等于该用例没跑');
for (const item of usable) {
  if (!item.wentRed) problems.push(`注入后仍全绿（规则可能被短路成死代码）：${item.label}`);
  if (!item.attributed) problems.push(`失败未归因到本次注入的编号：${item.label}`);
  if (!item.messageWordedAsExpected) problems.push(`失败措辞与预期分支不符：${item.label}`);
  if (item.otherFailures.length) problems.push(`本用例还引入了其他失败，需确认是否污染：${item.label} :: ${item.otherFailures.join(' | ')}`);
}

console.log(JSON.stringify({
  ok: problems.length === 0,
  cleanStateRed: before.red,
  restoredByteIdentical: restored,
  cases: results,
  problems,
}, null, 2));
if (problems.length) process.exitCode = 1;
