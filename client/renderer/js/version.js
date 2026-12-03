// AUTO-GENERATED from root version.json by `node scripts/sync-version.mjs` — DO NOT EDIT BY HAND.
// Version scheme `0.000`:
//   - Digit 1 (gen)      : full generational overhaul
//   - Digit 2 (feature)  : version-level milestone improvement
//   - Digit 3 (patch)    : released minor update
//   - Digit 4 (internal) : internal issue-fix iteration (NEVER shown in external version)
(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  if (root) root.CFWVersion = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  return Object.freeze({
    gen: 0,
    feature: 3,
    patch: 5,
    internal: 0,
    // External public version (3 digits: G.FP, omits internal 4th digit)
    version: "0.35",
    external: "0.35",
    // Internal diagnostic version (4 digits: G.FPI, internal use only)
    internalVersion: "0.350",
    // Strict SemVer mapping for npm / electron-builder
    semver: "0.3.5",
    // Monotonic Android versionCode (gen*10000 + feature*1000 + patch*100 + internal)
    versionCode: 3500,
    protocol: 2,
    minClientVersion: "0.10",
    channel: "stable",
    repo: "leleou209/chat-for-world",
    releaseKeyId: "cfw-release-v1",
    releasePublicKeyX: "2B-_0QoI7wYrnFaSYkZ9DCP-SgT7UaPcjfolrkT4iaA",
    releasePublicKeySpkiB64: "MCowBQYDK2VwAyEA2B+/0QoI7wYrnFaSYkZ9DCP+SgT7UaPcjfolrkT4iaA=",
    androidApplicationId: "com.chatforworld.mobile",
    androidReleaseCertSha256: "d9c5c4003233a2c6788145a737c487437c9ce1e204b4321d7f53262d03f6f001",
    officialScoreboardUrl: "https://cfw-scoreboard.leleou209.workers.dev"
  });
});
