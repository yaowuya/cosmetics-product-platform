<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue';
import { ElDialog, ElPagination, ElTable, ElTableColumn } from 'element-plus';
import { isVisitorPhone, message } from '../../../shared/contracts.ts';
import { account } from '../session.ts';
import { visitorAccounts, VISITOR_PAGE_SIZE, type IssuedVisitor, type PasswordChoice, type VisitorAccount } from '../visitor-accounts.ts';

const rows = ref<VisitorAccount[]>([]);
const page = ref(1), total = ref(0);
const loading = ref(false), saving = ref(false);
const error = ref(''), notice = ref(''), formError = ref('');
const open = ref(false), login = ref(''), password = ref('');
const passwordMode = ref<'generate' | 'manual'>('generate');
const resetTarget = ref<VisitorAccount | null>(null), issued = ref<IssuedVisitor | null>(null);
const manager = computed(() => account.value?.can_manage ? account.value.id : null);
const title = computed(() => issued.value ? '本次访问密码' : resetTarget.value ? '重置访问密码' : '开通访问账号');
let resultGeneration = 0;
let listGeneration = 0;

/** Read a stable page and discard responses that outlive the current authority. */
async function load() {
  if (!manager.value) return;
  const generation = ++listGeneration;
  loading.value = true;
  error.value = '';
  try {
    const response = await visitorAccounts.list(page.value);
    if (generation !== listGeneration) return;
    rows.value = response.items;
    total.value = response.total;
  } catch (cause) {
    if (generation !== listGeneration) return;
    rows.value = [];
    total.value = 0;
    error.value = message(cause);
  } finally {
    if (generation === listGeneration) loading.value = false;
  }
}

function discardPassword() {
  // The dialog can start closing before modelValue updates. Invalidate any pending PIN at close.
  resultGeneration++;
  issued.value = null;
  login.value = '';
  password.value = '';
  formError.value = '';
  resetTarget.value = null;
  passwordMode.value = 'generate';
}

function showForm(target: VisitorAccount | null = null) {
  discardPassword();
  resetTarget.value = target;
  open.value = true;
}

/** Apply the governor's current enablement action and refresh the persisted state. */
async function toggle(row: VisitorAccount) {
  if (saving.value || !manager.value) return;
  if (row.enabled && !globalThis.confirm(`停用「${row.login}」后，两端的现有登录都会失效。确认停用？`)) return;
  saving.value = true;
  error.value = '';
  notice.value = '';
  try {
    const changed = await visitorAccounts.setEnabled(row.id, !row.enabled);
    notice.value = changed.enabled ? '访问账号已启用。' : '访问账号已停用。';
    await load();
  } catch (cause) {
    error.value = message(cause);
  } finally {
    saving.value = false;
  }
}

/** Hold a successful PIN in this result dialog for the current operation only. */
async function submit() {
  if (saving.value || !manager.value) return;
  formError.value = '';
  // 重置流程不填写账号，只在开通时校验手机号。
  if (!resetTarget.value && !isVisitorPhone(login.value)) {
    formError.value = '请输入 11 位手机号。';
    return;
  }
  if (passwordMode.value === 'manual' && !/^[0-9]{6}$/.test(password.value)) {
    formError.value = '请输入六位数字密码。';
    return;
  }
  const choice: PasswordChoice = passwordMode.value === 'manual'
    ? { password_mode: 'manual', password: password.value }
    : { password_mode: 'generate' };
  const target = resetTarget.value;
  const generation = resultGeneration;
  saving.value = true;
  try {
    const result = target ? await visitorAccounts.reset(target.id, choice) : await visitorAccounts.create(login.value.trim(), choice);
    if (generation === resultGeneration) {
      password.value = '';
      issued.value = result;
    }
    if (!target) page.value = 1;
    await load();
  } catch (cause) {
    if (generation === resultGeneration) formError.value = message(cause);
  } finally {
    saving.value = false;
  }
}

async function copyPassword() {
  if (!issued.value) return;
  try {
    await navigator.clipboard.writeText(issued.value.password);
    notice.value = '访问密码已复制。';
  } catch {
    formError.value = '复制不可用，请选中本次密码手动复制。';
  }
}

watch(open, shown => { if (!shown) discardPassword(); }, { flush: 'sync' });
watch(manager, () => {
  listGeneration++;
  rows.value = [];
  total.value = 0;
  open.value = false;
  discardPassword();
  void load();
}, { flush: 'sync' });
onMounted(load);
onBeforeUnmount(() => { listGeneration++; discardPassword(); });
</script>

<template>
  <div v-if="manager" class="visitor-accounts">
    <header class="page-head">
      <div><h1>用户管理</h1><p class="muted">管理 H5 与小程序共用的产品目录访问账号。</p></div>
      <button type="button" class="btn primary" :disabled="saving" @click="showForm()">开通访问账号</button>
    </header>
    <p v-if="notice" class="notice" role="status">{{ notice }}</p>
    <p v-if="error" class="inline-error" role="alert">{{ error }} <button type="button" class="btn link" @click="load">重试</button></p>
    <section class="panel table-frame" aria-label="访问账号列表">
      <div class="section-head"><h2>访问账号</h2><small>共 {{ total }} 个</small></div>
      <ElTable :data="rows" row-key="id" :empty-text="loading ? '正在加载…' : '还没有访问账号'">
        <ElTableColumn prop="login" label="访问账号" min-width="190" />
        <ElTableColumn prop="id" label="账号编号" min-width="100" />
        <ElTableColumn label="状态" min-width="100">
          <template #default="{ row }"><span class="pill" :class="{ live: row.enabled }">{{ row.enabled ? '已启用' : '已停用' }}</span></template>
        </ElTableColumn>
        <ElTableColumn label="操作" min-width="205">
          <template #default="{ row }">
            <div class="visitor-actions">
              <button type="button" class="btn" :disabled="saving" @click="toggle(row)">{{ row.enabled ? '停用' : '启用' }}</button>
              <button type="button" class="btn" :disabled="saving" @click="showForm(row)">重置密码</button>
            </div>
          </template>
        </ElTableColumn>
      </ElTable>
      <div class="pagination">
        <ElPagination v-model:current-page="page" :page-size="VISITOR_PAGE_SIZE" :total="total"
          layout="total, prev, pager, next" @current-change="load" />
      </div>
    </section>

    <ElDialog v-model="open" :title="title" width="min(480px, calc(100% - 28px))" append-to-body destroy-on-close :close-on-click-modal="false" @close="discardPassword">
      <div v-if="issued" class="stack">
        <p>访问账号 <strong>{{ issued.login }}</strong></p>
        <output class="issued-pin" aria-label="本次访问密码">{{ issued.password }}</output>
        <p class="muted">请现在复制发放。关闭后可通过重置发放新的密码。</p>
        <p v-if="!issued.enabled" class="muted">该账号目前已停用，启用后才能登录。</p>
        <p v-if="formError" role="alert" class="inline-error">{{ formError }}</p>
        <div class="toolbar"><button type="button" class="btn primary" @click="copyPassword">复制密码</button><button type="button" class="btn" @click="open = false">完成</button></div>
      </div>
      <form v-else class="stack" @submit.prevent="submit">
        <label v-if="!resetTarget" class="field">访问账号<input v-model="login" required type="tel" inputmode="numeric" placeholder="11 位手机号" autocomplete="off" /></label>
        <p v-else>访问账号 <strong>{{ resetTarget.login }}</strong>。重置后需要用新密码重新登录。</p>
        <fieldset class="pin-choice" :disabled="saving">
          <legend>密码设置方式</legend>
          <label><input v-model="passwordMode" type="radio" value="generate" /> 自动生成</label>
          <label><input v-model="passwordMode" type="radio" value="manual" /> 手动填写</label>
        </fieldset>
        <label v-if="passwordMode === 'manual'" class="field">六位数字密码
          <input v-model="password" type="password" inputmode="numeric" maxlength="6" autocomplete="new-password" required />
        </label>
        <p v-if="formError" role="alert" class="inline-error">{{ formError }}</p>
        <div class="toolbar">
          <button type="submit" class="btn primary" :disabled="saving">{{ resetTarget ? '确认重置' : '确认开通' }}</button>
          <button type="button" class="btn" @click="open = false">取消</button>
        </div>
      </form>
    </ElDialog>
  </div>
</template>

<style scoped>
.visitor-actions { display: flex; flex-wrap: wrap; gap: 8px; }
.pin-choice { display: flex; flex-wrap: wrap; gap: 12px; border: 1px solid var(--line); border-radius: 10px; padding: 10px 14px; }
.issued-pin { padding: 9px 16px; border-radius: 10px; background: var(--soft); color: var(--blue); font: 600 25px/1.4 ui-monospace, monospace; letter-spacing: .2em; }
</style>
