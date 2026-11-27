<template>
  <div class="cfw-page-inner" style="min-height:100%;display:grid;place-items:center;padding-top:24px">
    <div class="cfw-card" style="width:min(100%,420px);padding:26px 22px 24px;text-align:center;border-radius:24px">
      <img
        src="assets/mascot-bubble-whale.png"
        alt="泡泡鲸"
        style="width:88px;height:88px;object-fit:contain;margin:0 auto 10px;display:block;filter:drop-shadow(0 8px 18px rgba(2,132,199,.18))"
      />
      <h1 style="margin:0 0 6px;font-size:23px;font-weight:800;letter-spacing:-0.02em">创建本地账户</h1>
      <p style="margin:0 0 20px;font-size:13px;color:var(--cfw-muted);line-height:1.55">
        本地自称与密码仅存本机，零云端上传；进入后再按需接入云服
      </p>
      <form id="setupForm" style="text-align:left" @submit.prevent="onSubmit">
        <div class="cfw-field">
          <label for="setupNick">本地自称（绝不上传云端）</label>
          <input id="setupNick" minlength="2" maxlength="16" placeholder="2–16 个字符" required autocomplete="nickname" />
        </div>
        <div class="cfw-field">
          <label for="setupPassword">本地密码（至少 8 位，不上传）</label>
          <input id="setupPassword" type="password" minlength="8" placeholder="至少 8 位" required autocomplete="new-password" />
        </div>
        <div class="cfw-field" style="margin-bottom:16px">
          <label for="setupPasswordConfirm">确认密码</label>
          <input id="setupPasswordConfirm" type="password" minlength="8" placeholder="再次输入" required autocomplete="new-password" />
        </div>
        <button class="cfw-btn primary full" type="submit" data-action="setup-local-only" style="padding:12px;font-size:15px;border-radius:14px">
          创建本地账户并进入
        </button>
      </form>
      <button
        class="cfw-btn full"
        type="button"
        data-action="open-local-backup"
        style="margin-top:10px;padding:11px;border-radius:14px"
        @click="openBackup"
      >
        <HardDriveDownload :size="16" /> 离线导入本地迁移包
      </button>
    </div>
  </div>
</template>

<script setup>
import { HardDriveDownload } from 'lucide-vue-next';
import { eng } from '../store';

function onSubmit(e) {
  eng()?.setupLocalOnlyAccount(e);
}
function openBackup() {
  eng()?.openLocalBackup();
}
</script>
