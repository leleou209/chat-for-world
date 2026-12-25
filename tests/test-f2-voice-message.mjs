// chat for world · F2 微信风格语音消息条（按住说话/上滑取消/波形/倍速/听筒切换）门禁
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const ROOT = fileURLToPath(new URL('..', import.meta.url));
const VM = require(path.join(ROOT, 'shared', 'voice-message.js'));

const results = [];
function step(name, fn) {
  fn();
  results.push({ name, ok: true });
}

step('F2-01: playback rates cycle 1x -> 1.5x -> 2x -> 1x & audio route toggles speaker/earpiece', () => {
  assert.equal(VM.nextPlaybackRate(1), 1.5);
  assert.equal(VM.nextPlaybackRate(1.5), 2);
  assert.equal(VM.nextPlaybackRate(2), 1);
  assert.equal(VM.formatPlaybackRate(1.5), '1.5x');
  assert.equal(VM.toggleAudioRoute('speaker'), 'earpiece');
  assert.equal(VM.toggleAudioRoute('earpiece'), 'speaker');
});

step('F2-02: waveform normalization produces bounded integer bars and handles empty input', () => {
  const empty = VM.normalizeWaveform([], 16);
  assert.equal(empty.length, 16);
  assert.ok(empty.every(v => Number.isInteger(v) && v >= 12 && v <= 100));
  const real = VM.normalizeWaveform([0, 10, 50, 100, 25, 80, 40, 90], 8);
  assert.equal(real.length, 8);
  assert.equal(real[3], 100);
  const meta = VM.buildVoiceMeta({ durationSec: 75, waveform: real, mime: 'audio/webm;codecs=opus' });
  assert.equal(meta.durationSec, 75);
  assert.equal(meta.mime, 'audio/webm');
  assert.equal(VM.formatVoiceDuration(75), "1'15\"");
});

step('F2-03: hold-to-talk slide-up-to-cancel gesture threshold', () => {
  const near = VM.computeSlideCancelState(500, 470);
  assert.equal(near.cancelled, false);
  assert.equal(near.deltaY, 30);
  const hit = VM.computeSlideCancelState(500, 420);
  assert.equal(hit.cancelled, true);
  assert.equal(hit.deltaY, 80);
  assert.equal(hit.ratio, 1);
});

step('F2-04: single-slot voice playback controller stops previous audio automatically', () => {
  const ctl = VM.createVoicePlaybackController();
  let stoppedA = 0;
  ctl.play('m1', () => { stoppedA++; });
  assert.equal(ctl.getState().activeId, 'm1');
  ctl.play('m2', () => {});
  assert.equal(stoppedA, 1);
  assert.equal(ctl.getState().activeId, 'm2');
  assert.equal(ctl.cycleRate(), 1.5);
  assert.equal(ctl.toggleRoute(), 'earpiece');
  ctl.stop('m2');
  assert.equal(ctl.getState().activeId, null);
});

step('F2-05: desktop & mobile UI wiring verified', () => {
  const desk = fs.readFileSync(path.join(ROOT, 'client', 'renderer', 'js', 'app.js'), 'utf8');
  const mob = fs.readFileSync(path.join(ROOT, 'mobile', 'app.js'), 'utf8');
  const vue = fs.readFileSync(path.join(ROOT, 'mobile-ui', 'src', 'components', 'ChatDetailPane.vue'), 'utf8');
  assert.ok(desk.includes('toggleDesktopVoicePlay') && desk.includes('cycleDesktopVoiceRate') && desk.includes('CFWVoiceMessage'));
  assert.ok(mob.includes('toggleMobileVoiceAudioRoute') && mob.includes('CFWVoiceMessage'));
  assert.ok(vue.includes('onVoicePointerMove') && vue.includes('cycleVoiceRate') && vue.includes('toggleVoiceRoute'));
});

console.log(JSON.stringify({ ok: true, passed: results.length, results }, null, 2));
