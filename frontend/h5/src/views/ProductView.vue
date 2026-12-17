<script setup lang="ts">
import { computed, nextTick, onActivated, onDeactivated, ref, shallowRef, watch, watchEffect } from 'vue';
import { text, type PublicItem } from '../../../shared/contracts.ts';
import { getDisplayedProductCodes, getProductTemplate, type FormulaCode } from '../../../shared/product-presentation.ts';
import type { ReadCardCodes } from '../browse.ts';
import { copyText, goBack } from '../platform.ts';
import ProductDetailImage from './ProductDetailImage.vue';

const props = withDefaults(defineProps<{ item: PublicItem; mode: 'card' | 'detail'; preview?: boolean; loadCodes?: ReadCardCodes; showCodes?: boolean }>(), {
  showCodes: true,
});
const body = computed(() => props.item.body);
const display = computed(() => text(body.value.name, '未命名产品'));
const template = computed(() => getProductTemplate(body.value));
const specialTemplate = computed(() => template.value !== 'standard');
// Preview uses the saved draft fields before the public API projects the active card caption.
const cardBenefit = computed(() => text(props.preview && specialTemplate.value ? body.value.benefit : body.value.short_benefit).trim());
const cover = computed(() => text(body.value.cover_asset_url));
const dedicatedCover = computed(() => text(body.value.detail_cover_asset_url));
const squareDetailPhoto = computed(() => template.value === 'medical' && !dedicatedCover.value);
const longImages = computed(() => {
  const urls = body.value.detail_asset_urls;
  const originals = Array.isArray(urls) ? urls : [body.value.detail_asset_url];
  return originals.map(url => text(url)).filter(Boolean);
});
const square = computed(() => {
  const published = props.preview ? '' : text(body.value.catalog_image_url);
  if (published) return published;
  const legacy = text(body.value.thumbnail_asset_url);
  // Older API responses can alias the detail cover under the thumbnail field.
  return legacy === cover.value && !(props.preview && specialTemplate.value) ? '' : legacy;
});
const generatedSquare = computed(() => {
  const generated = body.value.catalog_thumbnail_url;
  if (typeof generated !== 'string') return '';
  const match = /^\/api\/public\/media\/([1-9]\d{0,18})\/catalog-thumbnail$/.exec(generated);
  if (!match || match[0] !== generated) return '';
  const id = match[1];
  // The generated-only route may return a placeholder-triggering 404, never the detail cover.
  return id.length < 19 || id <= '9223372036854775807' ? generated : '';
});
const thumbnail = computed(() => {
  if (props.preview) return '';
  if (!square.value) return generatedSquare.value;
  const src = text(body.value.cover_thumbnail_url);
  // Historical backends also used this field for a derivative of the wide cover.
  return square.value === body.value.catalog_image_url && src === `${square.value}/thumbnail` ? src : '';
});
const detailPhoto = computed(() => {
  // 外贸只在下方展示海报，不请求已保留的旧封面，也不用目录方图补位。
  if (template.value === 'export') return '';
  if (template.value === 'standard') return cover.value;
  if (dedicatedCover.value) return dedicatedCover.value;
  // 二类缺少独立封面时只复用目录方图，不使用草稿保留的通用封面。
  return props.preview ? text(body.value.thumbnail_asset_url) : text(body.value.catalog_image_url) || generatedSquare.value;
});

const failedImages = ref<string[]>([]);
const cardPhoto = computed(() => [thumbnail.value, square.value].find(src => src && !failedImages.value.includes(src)) ?? '');
const fieldOrder = {
  standard: [['benefit', '功效'], ['ingredients', '核心成分'], ['highlights', '产品亮点'],
    ['formula_codes', '配方编号'], ['production_status', '是否生产过']],
  medical: [['benefit', '功效'], ['structure', '结构组成'], ['applicable_scope', '适用范围'],
    ['registration_no', '医疗器械注册证编号'], ['dosage_form', '剂型']],
  export: [['benefit', '功效'], ['formula_codes', '配方编码'], ['ingredients', '核心成分'], ['description', '产品描述']],
} as const;
const fields = computed(() => fieldOrder[template.value]);
const codes = computed(() => getDisplayedProductCodes(body.value));
// 护肤、冻干目录的卡片不展示编号，也不为编号读取产品详情。
const codesVisible = computed(() => props.showCodes);
const card = ref<HTMLElement | null>(null);
const tabActive = ref(true);
const cardDetail = shallowRef<{ id: string; load: ReadCardCodes; codes: FormulaCode[] }>();
const resolvedCodes = computed(() => cardDetail.value?.id === props.item.id && cardDetail.value.load === props.loadCodes
  ? cardDetail.value.codes : undefined);
const cardCodes = computed(() => codes.value.length ? codes.value : resolvedCodes.value ?? []);

onActivated(() => { tabActive.value = true; });
onDeactivated(() => { tabActive.value = false; });

/** 旧版 WebView 没有 IntersectionObserver 时，通过目录滚动容器检测同一可见区域。 */
function watchCardVisibility(anchor: HTMLElement, visible: () => void): () => void {
  if (typeof IntersectionObserver === 'function') {
    const observer = new IntersectionObserver(([entry]) => { if (entry?.isIntersecting) visible(); });
    observer.observe(anchor);
    return () => observer.disconnect();
  }
  const scroller = anchor.closest('.catalog-results');
  let frame = 0;
  function queueCheck() {
    if (frame) return;
    frame = requestAnimationFrame(() => {
      frame = 0;
      const bounds = anchor.getBoundingClientRect();
      const clip = scroller?.getBoundingClientRect();
      if (bounds.height && bounds.bottom > Math.max(0, clip?.top ?? 0)
        && bounds.top < Math.min(window.innerHeight, clip?.bottom ?? window.innerHeight)) visible();
    });
  }
  scroller?.addEventListener('scroll', queueCheck, { passive: true });
  window.addEventListener('resize', queueCheck);
  queueCheck();
  return () => {
    cancelAnimationFrame(frame);
    scroller?.removeEventListener('scroll', queueCheck);
    window.removeEventListener('resize', queueCheck);
  };
}

/** 卡片可见时才调用目录的共享读取器；隐藏编号的板块不读取详情。 */
watchEffect(onCleanup => {
  const anchor = card.value;
  const load = props.loadCodes;
  const id = props.item.id;
  if (!codesVisible.value || !anchor || !load || props.preview || !tabActive.value || codes.value.length || resolvedCodes.value) return;
  let current = true;
  const stop = watchCardVisibility(anchor, () => {
    if (!current) return;
    stop();
    void load(id).then(received => {
      if (current && received) cardDetail.value = { id, load, codes: received };
    });
  });
  onCleanup(() => { current = false; stop(); });
}, { flush: 'post' });
const copyFallback = ref<{ code: string; label: string; trigger: HTMLElement | null } | null>(null);
const copyInput = ref<HTMLTextAreaElement | null>(null);
const notice = ref('');

/** Each action passes just the selected code to the clipboard and to the manual fallback. */
async function copy(code: string, label: string, event: Event) {
  const trigger = event.currentTarget instanceof HTMLElement ? event.currentTarget : null;
  notice.value = '';
  if (await copyText(code)) {
    notice.value = `${label}已复制`;
    return;
  }
  copyFallback.value = { code, label, trigger };
  await nextTick();
  copyInput.value?.focus();
  copyInput.value?.select();
}

function closeCopyFallback() {
  const trigger = copyFallback.value?.trigger;
  copyFallback.value = null;
  trigger?.focus();
}

watch([thumbnail, square], () => { failedImages.value = []; });

/** An independent square may fall back to its original. A generated-only image leaves the placeholder. */
function onCardImageError(event: Event) {
  const image = event.currentTarget as HTMLImageElement;
  if (image.isConnected && image.getAttribute('src') === cardPhoto.value) failedImages.value.push(cardPhoto.value);
}
</script>
<template>
  <component :is="preview ? 'div' : 'a'" v-if="mode === 'card'" ref="card" class="product-card"
    :href="preview ? undefined : `/products?id=${item.id}`">
    <img v-if="cardPhoto" :key="cardPhoto" class="product-thumb" :src="cardPhoto" alt="" loading="lazy" @error="onCardImageError">
    <span v-else class="product-thumb no-image" aria-hidden="true"></span>
    <div class="product-copy">
      <strong>{{ display }}</strong>
      <p v-if="cardBenefit">{{ cardBenefit }}</p>
      <span v-if="codesVisible && cardCodes.length" class="product-code">
        <span class="product-code-number">{{ cardCodes[0].code }}</span><span v-if="cardCodes.length > 1"> +{{ cardCodes.length - 1 }}</span>
      </span>
    </div>
  </component>
  <article v-else class="detail-view">
    <header class="detail-header">
      <component :is="'button'" v-if="!preview" class="mobile-icon" type="button" aria-label="返回产品目录" @click="goBack('/catalog')">‹</component>
      <span v-else class="detail-spacer"></span><span>产品详情</span><span class="detail-spacer"></span>
    </header>
    <img v-if="detailPhoto" :src="detailPhoto" fetchpriority="high" decoding="async" :alt="display" class="detail-photo" :class="{ 'packaging-photo': squareDetailPhoto }">
    <div v-else-if="squareDetailPhoto" class="detail-photo packaging-photo no-image" aria-hidden="true"></div>
    <section class="detail-info">
      <span class="detail-label">产品名称</span><h1>{{ display }}</h1>
      <dl class="detail-fields" :class="{ 'medical-fields': template === 'medical' }">
        <div v-for="[key, label] in fields" :key="key" :class="{ 'multi-code-field': key === 'formula_codes' && codes.length > 1 }">
          <dt>{{ label }}</dt>
          <dd v-if="key === 'formula_codes' || key === 'registration_no'">
            <div v-for="(entry, index) in codes" :key="index" class="code-row">
              <span><span v-if="entry.label">（{{ entry.label }}）</span><strong>{{ entry.code }}</strong></span>
              <component :is="'button'" type="button" class="h5-soft" :aria-label="`复制${label} ${entry.code}`"
                @click="copy(entry.code, label, $event)">复制</component>
            </div>
            <template v-if="!codes.length">—</template>
          </dd>
          <dd v-else-if="key === 'production_status'"><span class="h5-pill">{{ text(body.production_status, '待确认') }}</span></dd>
          <dd v-else>{{ text(body[key], '—') }}</dd>
        </div>
      </dl>
      <p v-if="notice" class="copy-notice" role="status">{{ notice }}</p>
    </section>
    <div v-if="longImages.length" :class="{ 'product-posters': specialTemplate }">
      <h2 v-if="specialTemplate">产品海报</h2>
      <ProductDetailImage v-for="(src, index) in longImages" :key="`${index}:${src}`" :src="src" :preview="preview"
        :alt="`${display} · ${specialTemplate ? '产品海报' : '产品详情长图'}${longImages.length > 1 ? ` ${index + 1}` : ''}`"/>
    </div>
    <div v-if="copyFallback" class="h5-overlay" role="dialog" aria-modal="true" :aria-label="`复制${copyFallback.label}`"
      @click.self="closeCopyFallback" @keydown.esc="closeCopyFallback">
      <section class="h5-dialog">
        <h2>复制内容</h2><p>可长按选择{{ copyFallback.label }}。</p>
        <component :is="'textarea'" ref="copyInput" :value="copyFallback.code" readonly :aria-label="`待复制的${copyFallback.label}`"/>
        <component :is="'button'" type="button" class="h5-soft" @click="closeCopyFallback">完成</component>
      </section>
    </div>
  </article>
</template>

<style scoped>
img.product-thumb { background: var(--surface-container-lowest); }
.detail-photo.packaging-photo { aspect-ratio: 1; object-fit: contain; }
.detail-fields.medical-fields > div { grid-template-columns: 108px minmax(0, 1fr); }
.detail-fields > .multi-code-field { grid-template-columns: minmax(0, 1fr); gap: 4px; }
.code-row { display: flex; align-items: center; justify-content: space-between; gap: 6px; min-height: 36px; }
.code-row > span { min-width: 0; }
.code-row .h5-soft { flex: none; margin: 0; }
.multi-code-field .code-row { min-height: 42px; border-top: 1px solid var(--outline-variant); }
.copy-notice { margin-top: var(--space-sm); color: var(--secondary); }
.product-posters { background: var(--surface-container-low); border-top: 1px solid var(--outline-variant); }
.product-posters h2 { font-size: 14px; font-weight: 600; padding: var(--space-md) var(--page-margin); }
.product-posters > :deep(.detail-long-slot + .detail-long-slot) { margin-top: var(--space-sm); }
</style>
