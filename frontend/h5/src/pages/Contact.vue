<script setup lang="ts">
import { ref } from 'vue';
import { signOutVisitor, VisitorGate } from '../visitor-access.ts';
import { usePublishedPage } from '../use-published-page.ts';
import PageContent from '../views/PageContent.vue';
import ShowcaseNav from '../views/ShowcaseNav.vue';

const { body, loading, error, retry } = usePublishedPage('contact');
const leaving = ref(false), logoutError = ref('');

async function exit() {
  leaving.value = true;
  logoutError.value = '';
  try { await signOutVisitor(); }
  catch { logoutError.value = '暂时无法退出，请重试。'; }
  finally { leaving.value = false; }
}
</script>

<template>
  <VisitorGate>
    <div class="mobile-page">
      <main class="mobile-main">
        <p v-if="loading" class="h5-empty" role="status">正在加载…</p>
        <div v-else-if="error" class="h5-empty" role="alert">
          {{ error }} <component :is="'button'" class="h5-soft" type="button" @click="retry">重试</component>
        </div>
        <PageContent v-else section="contact" :body="body" />
        <div class="h5-note visitor-exit">
          <p v-if="logoutError" role="alert">{{ logoutError }}</p>
          <component :is="'button'" class="h5-soft" type="button" :disabled="leaving" @click="exit">退出登录</component>
        </div>
      </main>
      <ShowcaseNav current="contact" />
    </div>
  </VisitorGate>
</template>

<style scoped>
.visitor-exit { display: flex; flex-direction: column; align-items: center; gap: 8px; padding-block: 20px; }
</style>
