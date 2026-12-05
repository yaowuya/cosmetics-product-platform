<script setup lang="ts">
import { computed, nextTick, ref, watch } from 'vue';
import { text, type PublicItem } from '../../../shared/contracts.ts';
import { getFormulaCodes, getProductTemplate } from '../../../shared/product-presentation.ts';
import { copyText, goBack } from '../platform.ts';
import ProductDetailImage from './ProductDetailImage.vue';

const props = defineProps<{ item: PublicItem; mode: 'card' | 'detail'; preview?: boolean }>();
const body = computed(() => props.item.body);
const display = computed(() => text(body.value.name, '未命名产品'));
const template = computed(() => getProductTemplate(body.value));
const specialTemplate = computed(() => template.value !== 'standard');
// Preview uses the saved draft fields before the public API projects the active card caption.
const cardBenefit = computed(() => text(props.preview && specialTemplate.value ? body.value.benefit : body.value.short_benefit).trim());
const cover = computed(() => text(body.value.cover_asset_url));
const dedicatedCover = computed(() => text(body.value.detail_cover_asset_url));
const squareDetailPhoto = computed(() => specialTemplate.value && !dedicatedCover.value);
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
  if (!specialTemplate.value) return cover.value;
  if (dedicatedCover.value) return dedicatedCover.value;
  // A typed draft can retain an inactive standard cover. Reuse only its catalog square when the active cover is absent.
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
const codes = computed(() => {
  if (template.value === 'standard') return getFormulaCodes(body.value);
  const code = template.value === 'medical' ? text(body.value.registration_no) : text(body.value.formula_no);
  return code ? [{ code, label: undefined }] : [];
});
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
  <component :is="preview ? 'div' : 'a'" v-if="mode === 'card'" class="product-card"
    :href="preview ? undefined : `/products?id=${item.id}`">
    <img v-if="cardPhoto" :key="cardPhoto" class="product-thumb" :src="cardPhoto" alt="" loading="lazy" @error="onCardImageError">
    <span v-else class="product-thumb no-image" aria-hidden="true"></span>
    <div class="product-copy"><strong>{{ display }}</strong><p v-if="cardBenefit">{{ cardBenefit }}</p></div>
  </component>
  <article v-else class="detail-view">
    <header class="detail-header">
      <component :is="'button'" v-if="!preview" class="mobile-icon" type="button" aria-label="返回产品目录" @click="goBack('/catalog')">‹</component>
      <span v-else class="detail-spacer"></span><span>产品详情</span><span class="detail-spacer"></span>
    </header>
    <img v-if="detailPhoto" :src="detailPhoto" :alt="display" class="detail-photo" :class="{ 'packaging-photo': squareDetailPhoto }">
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
img.product-thumb { object-fit: contain; background: #fff; }
.detail-photo.packaging-photo { aspect-ratio: 1; object-fit: contain; }
.detail-fields.medical-fields > div { grid-template-columns: 108px minmax(0, 1fr); }
.detail-fields > .multi-code-field { grid-template-columns: minmax(0, 1fr); gap: 4px; }
.code-row { display: flex; align-items: center; justify-content: space-between; gap: 6px; min-height: 36px; }
.code-row > span { min-width: 0; }
.code-row .h5-soft { flex: none; margin: 0; }
.multi-code-field .code-row { min-height: 42px; border-top: 1px solid var(--h5-line); }
.copy-notice { margin-top: 8px; }
.product-posters { background: var(--h5-soft); border-top: 1px solid var(--h5-line); }
.product-posters h2 { font-size: 14px; font-weight: 500; padding: 14px 18px; }
.product-posters > :deep(.detail-long-slot + .detail-long-slot) { margin-top: 8px; }
</style>
