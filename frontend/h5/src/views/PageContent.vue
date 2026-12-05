<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, ref } from 'vue';
import { object, rows, text, type Body } from '../../../shared/contracts.ts';
import { copyText, phoneHref } from '../platform.ts';
import HomePosters from './HomePosters.vue';

const props = defineProps<{ section: 'home' | 'catalog' | 'cases' | 'contact' | 'directory'; body: Body; preview?: boolean }>();
const contact = computed(() => object(props.body.business_contact));
const hasContact = computed(() => Boolean(contact.value.qr_asset_url || contact.value.wechat_id || contact.value.phone || contact.value.email));
const emptyContact = computed(() => props.preview ? '此草稿没有填写联系方式' : '暂无已发布的联系方式');
// 目录封面只由草稿预览渲染，使用预览响应提供的授权原图。
const catalogCover = computed(() => text(props.body.cover_asset_url));
const cards = [
  { title: '配方研发与打样', eyebrow: '研发与共创', headline: '产品想法，变成样品',
    points: ['专属配方', '快速打样', '功效检测', '优化迭代'], tone: 'blue',
    icon: ['M10 2v6L6 16a4 4 0 0 0 4 6h4a4 4 0 0 0 4-6l-4-8V2', 'M8.5 2h7', 'M7 15h10'] },
  { title: '品牌与包装支持', eyebrow: '品牌与产品', headline: '梳理品牌，提升颜值',
    points: ['产品规划', '视觉设计', '系列开发', '备案支持'], tone: 'mint',
    icon: ['m12 2 9 5-9 5L3 7z', 'm3 12 9 5 9-5', 'm3 17 9 5 9-5'] },
  { title: '专家与品质支持', eyebrow: '专家背书', headline: '医科大学团队，医研共创',
    points: ['专家站台', '配方研发', '品质把控', '原料定制'], tone: 'blue',
    icon: ['M12 3 5 6v5c0 4.3 2.9 7.6 7 9 4.1-1.4 7-4.7 7-9V6z', 'm8.7 11.3 2.2 2.2 4.4-4.6'] },
] as const;
const dialog = ref<'contact' | 'card' | null>(null);
const selectedCard = ref<(typeof cards)[number] | null>(null);
const dialogTitle = computed(() => selectedCard.value?.title ?? '联系商务合作');
const closeButton = ref<HTMLButtonElement | null>(null);
const fallback = ref('');
const notice = ref('');
let trigger: HTMLElement | null = null;

/** 打开弹层时移动焦点，关闭后回到选中的服务或联系入口。 */
function open(kind: 'contact' | 'card', event: MouseEvent) {
  trigger = event.currentTarget as HTMLElement;
  dialog.value = kind;
  fallback.value = '';
  notice.value = '';
  void nextTick(() => closeButton.value?.focus());
}
function openCard(card: (typeof cards)[number], event: MouseEvent) {
  selectedCard.value = card;
  open('card', event);
}
function close() {
  dialog.value = null;
  selectedCard.value = null;
  trigger?.focus();
}
function keys(event: KeyboardEvent) {
  if (event.key === 'Escape' && dialog.value) close();
}
async function copy(value: string) {
  if (await copyText(value)) notice.value = '已复制微信号';
  else fallback.value = value;
}
onMounted(() => window.addEventListener('keydown', keys));
onBeforeUnmount(() => window.removeEventListener('keydown', keys));
</script>

<template>
  <HomePosters v-if="section === 'home'" :sources="body.poster_asset_urls" :preview="preview" />
  <div v-else-if="section === 'catalog' && (catalogCover || body.slogan_top || body.slogan_bottom)" class="catalog-cover">
    <img v-if="catalogCover" :src="catalogCover" alt="产品目录封面">
    <div v-if="!body.image_has_text" class="catalog-cover-copy"><p>{{ text(body.slogan_top) }}</p><strong>{{ text(body.slogan_bottom) }}</strong></div>
  </div>
  <header v-else-if="section === 'cases'" class="cases-hero">
    <img v-if="body.background_asset_url" :src="text(body.background_asset_url)" alt="">
    <div><h1>{{ text(body.title, '品牌案例') }}</h1><p v-if="body.intro">{{ text(body.intro) }}</p></div>
  </header>
  <section v-else-if="section === 'directory'" class="directory-preview">
    <h2>产品目录</h2>
    <p v-if="!rows(body.nodes).length" class="h5-empty">暂无目录</p>
    <div v-for="node in rows(body.nodes)" :key="text(node.id)" :style="{ paddingLeft: node.level === 'board' ? '0' : node.level === 'category' ? '16px' : '32px' }">
      <strong>{{ text(node.name, '未命名') }}</strong><small v-if="node.enabled === false"> · 已停用</small>
    </div>
  </section>
  <section v-else-if="section === 'contact'" class="contact-page">
    <header class="contact-header">
      <div><h1>服务与合作</h1><p>从产品想法，到成品落地</p></div>
      <span class="contact-badge">全链路智造</span>
    </header>

    <div class="contact-content">
      <section class="contact-service-list" aria-label="服务能力">
        <article v-for="card in cards" :key="card.title" class="contact-service">
          <header class="contact-service-header">
            <div><span class="contact-service-label">{{ card.eyebrow }}</span><h2>{{ card.headline }}</h2></div>
            <span class="contact-service-visual" :data-tone="card.tone">
              <svg viewBox="0 0 24 24" aria-hidden="true"><path v-for="path in card.icon" :key="path" :d="path" /></svg>
            </span>
          </header>
          <ul class="contact-points">
            <li v-for="point in card.points" :key="point">{{ point }}</li>
          </ul>
          <component :is="'button'" type="button" class="contact-service-caption" @click="openCard(card, $event)">
            <span>{{ card.title }}</span>
            <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 12h15m-6-6 6 6-6 6" /></svg>
          </component>
        </article>
      </section>

      <section class="contact-business">
        <header><h2>聊聊你的产品想法</h2><p>配方打样、生产合作、品牌开发，欢迎沟通。</p></header>
        <div class="contact-business-card">
          <img v-if="contact.qr_asset_url" class="contact-qr-image" :src="text(contact.qr_asset_url)" alt="商务联系二维码">
          <div v-else class="contact-qr-placeholder">
            <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 4h6v6H4zM14 4h6v6h-6zM4 14h6v6H4zM14 14h2v2h-2zM18 14h2v2h-2zM14 18h2v2h-2zM18 18h2v2h-2z" /></svg>
            <span>企业微信</span>
          </div>
          <div class="contact-business-copy">
            <h3>{{ contact.qr_asset_url ? '欢迎咨询' : '商务合作对接' }}</h3>
            <ul v-if="contact.qr_asset_url" class="contact-points contact-business-points">
              <li>扫码关注公众号</li>
              <li>解锁更多新品资讯</li>
            </ul>
            <p v-else-if="hasContact">欢迎沟通配方方案与样品寄送</p>
            <p v-else>{{ emptyContact }}</p>
            <!-- 公开页只展示二维码与公众号说明；草稿预览保留联系弹层入口，便于编辑核对渠道。 -->
            <component v-if="preview" :is="'button'" type="button" class="contact-primary" @click="open('contact', $event)">预约配方师沟通</component>
          </div>
        </div>
      </section>
    </div>

    <div v-if="dialog" class="h5-overlay" role="dialog" aria-modal="true" :aria-label="dialogTitle" @click.self="close">
      <section class="h5-dialog">
        <div class="h5-section-head">
          <h2>{{ dialogTitle }}</h2>
          <component :is="'button'" ref="closeButton" type="button" class="mobile-icon dialog-close" aria-label="关闭弹层" @click="close">×</component>
        </div>
        <div v-if="selectedCard" class="contact-service-preview" :data-tone="selectedCard.tone">
          <span class="contact-service-label">{{ selectedCard.eyebrow }}</span>
          <h3>{{ selectedCard.headline }}</h3>
          <ul class="contact-points">
            <li v-for="point in selectedCard.points" :key="point">{{ point }}</li>
          </ul>
        </div>
        <template v-else>
          <template v-if="contact.qr_asset_url">
            <img class="qr-image" :src="text(contact.qr_asset_url)" alt="长按保存商务二维码">
            <a class="h5-soft" :href="text(contact.qr_asset_url)" download="contact-code">保存二维码</a>
            <p>扫码关注公众号，解锁更多新品资讯，欢迎咨询。</p>
          </template>
          <p v-if="contact.wechat_id">微信号：{{ text(contact.wechat_id) }} <component :is="'button'" type="button" class="h5-soft" @click="copy(text(contact.wechat_id))">复制</component></p>
          <p v-if="contact.phone">电话：<a :href="phoneHref(text(contact.phone))">{{ text(contact.phone) }}</a></p>
          <p v-if="contact.email">邮箱：<a :href="`mailto:${text(contact.email)}`">{{ text(contact.email) }}</a></p>
          <p v-if="!hasContact" class="contact-note">{{ emptyContact }}</p>
          <input v-if="fallback" :value="fallback" readonly aria-label="手动复制微信号">
          <p v-if="notice" role="status">{{ notice }}</p>
        </template>
      </section>
    </div>
  </section>
</template>
