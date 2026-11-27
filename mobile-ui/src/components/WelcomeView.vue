<template>
  <div style="min-height:100%;display:grid;place-items:center;padding:calc(24px + env(safe-area-inset-top)) 20px 32px;background:var(--tg-bg)">
    <div style="width:min(100%,390px);text-align:center">
      <div style="width:96px;height:96px;margin:0 auto 14px;border-radius:28px;background:var(--tg-accent-soft);display:grid;place-items:center">
        <img
          src="assets/mascot-bubble-whale.png"
          alt="泡泡鲸"
          style="width:78px;height:78px;object-fit:contain;filter:drop-shadow(0 8px 18px rgba(36,129,204,.22))"
        />
      </div>
      <h1 style="margin:0 0 8px;font-size:25px;font-weight:800;letter-spacing:-0.02em">创建本地账户</h1>
      <p style="margin:0 0 24px;font-size:13.5px;color:var(--tg-muted);line-height:1.6">
        本地自称与密码仅存本机，零云端上传<br />进入后可随时按需接入云端服务器
      </p>

      <form id="setupForm" style="text-align:left" @submit.prevent="onSubmit">
        <div class="cfw-field">
          <label for="setupNick">本地自称</label>
          <input id="setupNick" minlength="2" maxlength="16" placeholder="2–16 个字符（绝不上传云端）" required autocomplete="nickname" />
        </div>
        <div class="cfw-field">
          <label for="setupPassword">本地密码</label>
          <div style="position:relative">
            <input
              id="setupPassword"
              :type="showPwd ? 'text' : 'password'"
              minlength="8"
              placeholder="至少 8 位本地加密密码"
              required
              autocomplete="new-password"
              style="padding-right:42px"
            />
            <button
              class="cfw-icon-btn"
              style="position:absolute;right:4px;top:50%;transform:translateY(-50%);width:34px;height:34px"
              type="button"
              :aria-label="showPwd ? '隐藏密码' : '显示密码'"
              @click="showPwd = !showPwd"
            >
              <EyeOff v-if="showPwd" :size="17" />
              <Eye v-else :size="17" />
            </button>
          </div>
        </div>
        <div class="cfw-field" style="margin-bottom:20px">
          <label for="setupPasswordConfirm">确认密码</label>
          <input id="setupPasswordConfirm" :type="showPwd ? 'text' : 'password'" minlength="8" placeholder="再次输入密码" required autocomplete="new-password" />
        </div>
        <button class="cfw-btn primary full" type="submit" data-action="setup-local-only" style="height:48px;font-size:15.5px;border-radius:13px">
          创建本地账户并进入
        </button>
      </form>

      <button
        class="cfw-btn ghost full"
        type="button"
        data-action="open-local-backup"
        style="margin-top:10px;height:44px"
        @click="openBackup"
      >
        <HardDriveDownload :size="16" /> 离线导入本地迁移包
      </button>
    </div>
  </div>
</template>

<script setup>
import { ref } from 'vue';
import { Eye, EyeOff, HardDriveDownload } from 'lucide-vue-next';
import { eng } from '../store';

const showPwd = ref(false);
function onSubmit(e) { eng()?.setupLocalOnlyAccount(e); }
function openBackup() { eng()?.openLocalBackup(); }
</script>
