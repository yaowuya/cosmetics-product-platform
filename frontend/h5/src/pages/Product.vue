<script setup lang="ts">
import { onBeforeUnmount, onMounted, ref } from 'vue';
import { queryValue } from '../browse.ts';
import { useOpeningGet } from '../use-published-page.ts';
import { VisitorGate } from '../visitor-access.ts';
import { message, type PublicItem } from '../../../shared/contracts.ts';
import ProductView from '../views/ProductView.vue';

const item = ref<PublicItem | null>(null);
const error = ref('');
const openingGet = useOpeningGet();
let pending: AbortController | undefined;

async function load() {
  error.value = '';
  const id = queryValue('id');
  if (!/^[1-9]\d{0,18}$/.test(id)) {
    error.value = '内容不存在';
    return;
  }
  const request = new AbortController();
  pending = request;
  try {
    const detail = await openingGet<PublicItem>(`/api/public/products/${id}`, request.signal);
    if (!request.signal.aborted) item.value = detail ?? null;
  } catch (cause) {
    if (!request.signal.aborted) error.value = message(cause);
  } finally {
    if (pending === request) pending = undefined;
  }
}

function cancelLoad() {
  pending?.abort();
  pending = undefined;
}

// The access gate discards earlier reads on pagehide, and the cached page does not mount again.
function restore(event: PageTransitionEvent) {
  if (event.persisted && !item.value && !error.value && !pending) void load();
}

onMounted(() => {
  window.addEventListener('pagehide', cancelLoad);
  window.addEventListener('pageshow', restore);
  void load();
});
onBeforeUnmount(() => {
  window.removeEventListener('pagehide', cancelLoad);
  window.removeEventListener('pageshow', restore);
  cancelLoad();
});
</script>
<template>
 <VisitorGate><main class="mobile-detail"><ProductView v-if="item" :item="item" mode="detail"/><div v-else class="h5-empty" :role="error?'alert':'status'">{{error||'正在加载产品…'}} <a v-if="error" href="/catalog" class="h5-soft">返回产品目录</a></div></main>
 </VisitorGate>
</template>
