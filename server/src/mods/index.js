// chat for world · 内置 Level 2 业务模块静态注册表（Cloudflare Workers + Linux 共用）
import quotaGuard from './quota-guard.js';
import offlineMailbox from './offline-mailbox.js';
import cloudDrive from './cloud-drive.js';
import mediaRelay from './media-relay.js';
import aiBot from './ai-bot.js';
import autoScaler from './auto-scaler.js';
import accountReaper from './account-reaper.js';
import emailGate from './email-gate.js';

export const BUILTIN_MOD_LIST = Object.freeze([
  quotaGuard,
  offlineMailbox,
  cloudDrive,
  mediaRelay,
  aiBot,
  autoScaler,
  accountReaper,
  emailGate
]);

export const BUILTIN_MODS = Object.freeze(
  Object.fromEntries(BUILTIN_MOD_LIST.map(mod => [mod.id, mod]))
);
