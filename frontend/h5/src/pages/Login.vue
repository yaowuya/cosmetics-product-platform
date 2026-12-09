<script setup lang="ts">
import { ref } from 'vue';
import { isVisitorPhone } from '../../../shared/contracts.ts';
import { queryValue } from '../browse.ts';
import { loginFeedback, safeVisitorNext, signInVisitor } from '../visitor-access.ts';

const login = ref(''), password = ref(''), feedback = ref('');
const visible = ref(false), submitting = ref(false);

function enterPassword(event: Event) {
  const input = event.currentTarget as HTMLInputElement;
  input.value = input.value.replace(/[^0-9]/g, '').slice(0, 6);
  password.value = input.value;
}

/** Submit a six-character PIN as text and return to the validated display target. */
async function submit() {
  if (submitting.value) return;
  if (!isVisitorPhone(login.value) || !/^[0-9]{6}$/.test(password.value)) {
    feedback.value = '请填写手机号和六位数字密码。';
    return;
  }
  feedback.value = '';
  submitting.value = true;
  try {
    await signInVisitor(login.value.trim(), password.value);
    window.location.replace(safeVisitorNext(queryValue('next')));
  } catch (cause) {
    feedback.value = loginFeedback(cause);
  } finally {
    password.value = '';
    visible.value = false;
    submitting.value = false;
  }
}
</script>

<template>
  <main class="access-screen" aria-labelledby="access-title">
    <header class="access-brand">
      <span class="access-mark" aria-hidden="true">W</span>
      <div><strong>WEITAI®</strong><span>微肽医研</span></div>
    </header>
    <div class="access-center">
      <div class="access-heading">
        <p>CATALOG ACCESS</p>
        <h1 id="access-title">登录查看产品目录</h1>
      </div>
      <component :is="'form'" class="access-card" novalidate @submit.prevent="submit">
        <label class="access-field" for="access-login">访问账号</label>
        <component :is="'input'" id="access-login" class="access-input" aria-label="访问账号" :value="login" type="tel" inputmode="numeric" autocomplete="username"
          placeholder="请输入 11 位手机号" :disabled="submitting" @input="login = ($event.currentTarget as HTMLInputElement).value" />
        <label class="access-field access-password-label" for="access-pin">访问密码</label>
        <div class="access-password">
          <component :is="'input'" id="access-pin" class="access-input" aria-label="访问密码" :value="password" :type="visible ? 'text' : 'password'" inputmode="numeric"
            autocomplete="current-password" maxlength="6" placeholder="请输入 6 位数字" :disabled="submitting" @input="enterPassword" />
          <component :is="'button'" class="access-visibility" type="button" :aria-label="visible ? '隐藏密码' : '显示密码'"
            :aria-pressed="visible" :disabled="submitting" @click="visible = !visible">
            <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M2 12s3.5-6 10-6 10 6 10 6-3.5 6-10 6-10-6-10-6Z"/><circle cx="12" cy="12" r="2.5"/><path v-if="visible" d="m4 4 16 16"/></svg>
          </component>
        </div>
        <p v-if="feedback" class="access-error" role="alert">{{ feedback }}</p>
        <component :is="'button'" type="submit" class="access-submit" :disabled="submitting">{{ submitting ? '登录中…' : '登录' }}</component>
      </component>
    </div>
    <footer>账号开通与重置请联系管理员</footer>
  </main>
</template>

<style scoped>
.access-screen {
  min-height: 100vh;
  min-height: 100dvh;
  display: flex;
  flex-direction: column;
  gap: 24px;
  padding: max(24px, env(safe-area-inset-top)) 20px max(20px, env(safe-area-inset-bottom));
  background: radial-gradient(ellipse at top right, #e9ecf8, var(--surface) 54%);
  color: var(--primary);
}
.access-brand { width: min(100%, 456px); margin-inline: auto; display: flex; align-items: center; gap: 12px; }
.access-brand strong { display: block; font-size: 18px; letter-spacing: .02em; }
.access-brand div > span { display: block; color: var(--on-surface-variant); font-size: 12px; letter-spacing: .12em; }
.access-mark { display: grid; place-items: center; width: 40px; height: 40px; border-radius: 16px; background: var(--primary); color: white; font-weight: 700; }
.access-center { width: min(100%, 404px); margin: auto; }
.access-heading { margin-bottom: 24px; }
.access-heading p { color: var(--secondary); font: 600 11px/1.4 var(--font-mono); letter-spacing: .16em; }
.access-heading h1 { margin-top: 9px; font-size: 28px; line-height: 36px; letter-spacing: -.02em; }
.access-card { padding: 24px; background: white; border: 1px solid #e3e2eb; border-radius: 20px; box-shadow: 0 16px 36px #00163c0d; }
.access-field { display: block; font-weight: 650; margin-bottom: 7px; }
.access-password-label { margin-top: 17px; }
.access-card .access-input { width: 100%; min-height: 44px; padding: 10px 12px; border: 1px solid var(--outline-variant); border-radius: 12px; background: var(--surface-container-low); font-size: 16px; }
.access-password { position: relative; }
.access-password .access-input { padding-right: 56px; }
.access-visibility { position: absolute; right: 5px; top: 3px; min-width: 46px; height: 38px; padding: 4px 8px; color: var(--primary); border: 0; background: transparent; display: grid; place-items: center; cursor: pointer; }
.access-error { padding: 9px 11px; margin-top: 12px; border-radius: 9px; color: var(--error); background: #fff0ef; }
.access-submit { width: 100%; margin-top: 20px; min-height: 45px; padding: 10px 16px; border: 0; border-radius: 999px; background: var(--primary); color: #fff; font-weight: 650; cursor: pointer; }
.access-submit:disabled { opacity: .62; }
.access-screen footer { color: var(--on-surface-variant); text-align: center; font-size: 13px; }
</style>
