<script setup lang="ts">
import { computed } from 'vue';
import { text, type PublicItem } from '../../../shared/contracts.ts';

// Preview.vue supplies the saved draft and its authorized media URLs.
const props = defineProps<{ item: PublicItem }>();
const brand = computed(() => text(props.item.body.brand_name, '品牌案例'));
const name = computed(() => text(props.item.body.product_name, brand.value));
const image = computed(() => text(props.item.body.image_asset_url));
</script>

<template>
  <article class="detail-view">
    <header class="detail-header"><span class="detail-spacer"></span><span>案例详情</span><span class="detail-spacer"></span></header>
    <img v-if="image" :src="image" :alt="name" class="detail-photo">
    <section class="detail-info">
      <div class="detail-label">{{ brand }}</div>
      <h1>{{ name }}</h1>
      <dl class="detail-fields">
        <div><dt>案例亮点</dt><dd>{{ text(item.body.highlight, '—') }}</dd></div>
        <div v-if="item.body.description"><dt>案例说明</dt><dd>{{ text(item.body.description) }}</dd></div>
        <div v-if="item.body.series"><dt>所属系列</dt><dd>{{ text(item.body.series) }}</dd></div>
        <div v-if="item.body.case_no"><dt>案例编号</dt><dd>{{ text(item.body.case_no) }}</dd></div>
      </dl>
    </section>
  </article>
</template>
