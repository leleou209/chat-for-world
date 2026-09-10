import fs from 'node:fs';
import path from 'node:path';

const root = decodeURIComponent(new URL('..', import.meta.url).pathname).replace(/^\//, '').replace(/\//g, '\\');
const mainActivity = fs.readFileSync(path.join(root, 'android/app/src/main/java/com/chatforworld/mobile/MainActivity.java'), 'utf8');
const manifest = fs.readFileSync(path.join(root, 'android/app/src/main/AndroidManifest.xml'), 'utf8');
const errors = [];

const required = [
  ['file chooser request slot', 'FILE_CHOOSER_REQUEST'],
  ['WebView chooser callback', 'onShowFileChooser'],
  ['old callback cancellation before replacement', 'filePathCallback.onReceiveValue(null);'],
  ['one-shot read grant', 'Intent.FLAG_GRANT_READ_URI_PERMISSION'],
  ['cancelled picker result', 'resultCode == RESULT_OK && data != null'],
  ['callback cleanup after result', 'filePathCallback = null;'],
  ['callback cleanup on activity destroy', 'protected void onDestroy()'],
  ['content URI streaming', 'settings.setAllowContentAccess(true)']
];
for (const [label, marker] of required) {
  if (!mainActivity.includes(marker)) errors.push(`${label}: missing ${marker}`);
}
if (!manifest.includes('android.permission.INTERNET')) errors.push('manifest: INTERNET permission missing');
if (!manifest.includes('android:usesCleartextTraffic="false"')) errors.push('manifest: cleartext traffic is not disabled');

const chooserIndex = mainActivity.indexOf('onShowFileChooser');
const resultIndex = mainActivity.indexOf('onActivityResult');
const destroyIndex = mainActivity.indexOf('protected void onDestroy');
if (chooserIndex < 0 || resultIndex < chooserIndex) errors.push('chooser callback must be declared before result handling');
if (destroyIndex < 0 || mainActivity.indexOf('filePathCallback.onReceiveValue(null)', destroyIndex) < 0) errors.push('destroy path does not cancel pending chooser callback');

if (errors.length) {
  console.error(JSON.stringify({ ok: false, errors }, null, 2));
  process.exit(1);
}
console.log(JSON.stringify({
  ok: true,
  checks: [
    'system file chooser intent is wired',
    'content URI read grant is explicit',
    'picker cancellation and replacement callbacks are released',
    'activity destruction releases pending callback',
    'cleartext traffic remains disabled'
  ],
  boundary: [
    'This is a static/native wiring check; it does not claim a real-device picker selection.',
    'Android download manager, system share, runtime media permissions and local attachment directory remain separate G3 work.'
  ]
}, null, 2));
