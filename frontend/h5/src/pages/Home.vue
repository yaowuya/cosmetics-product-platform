<script setup lang="ts">
import { VisitorGate } from '../visitor-access.ts';
import { boardIconPaths } from '../../../shared/board-icons.ts';
import { requestCatalogBoard } from '../browse.ts';
import { bases, brandRows, hero, metrics, productLines } from '../home-content.ts';
import { openTab } from '../platform.ts';
import ShowcaseNav from '../views/ShowcaseNav.vue';

/** 品类卡片只登记真实开始的 tab 切换，避免把被节流的点击留到下一次目录激活。 */
function openCatalog(event: MouseEvent, board?: string) {
  openTab(event, '/catalog', false, () => { if (board) requestCatalogBoard(board); });
}
</script>
<template>
 <VisitorGate>
  <div class="mobile-page">
    <main class="mobile-main home-page" aria-label="首页">
      <section class="home-hero" aria-label="核心定位与产品套组">
        <div class="home-hero-copy">
          <h1><span v-for="line in hero.titleLines" :key="line">{{ line }}</span></h1>
          <p>{{ hero.subtitle }}</p>
        </div>
        <img class="home-hero-image" :src="hero.image" :alt="hero.imageAlt" fetchpriority="high" decoding="async">
      </section>

      <section class="home-metrics" aria-label="核心实力指标">
        <div v-for="metric in metrics" :key="metric.label" class="home-metric">
          <strong>{{ metric.value }}</strong><span>{{ metric.label }}</span>
        </div>
      </section>

      <section class="home-bases" aria-label="微肽集团">
        <header class="home-section-head">
          <div class="home-section-title">
            <h2>微肽集团</h2><span class="home-section-en">WEITAI GROUP</span>
          </div>
          <span class="home-pill">4 大基地</span>
        </header>
        <div class="home-bases-grid">
          <article v-for="base in bases" :key="base.name" class="home-base-card">
            <img :src="base.image" :alt="`${base.name} — ${base.address}`" loading="lazy" decoding="async">
            <div class="home-base-copy"><strong>{{ base.name }}</strong><span>{{ base.address }}</span></div>
          </article>
        </div>
      </section>

      <section class="home-lines" aria-label="四大品类">
        <header class="home-section-head">
          <h2>四大品类</h2>
          <a href="/catalog" @click="openCatalog">全部品类</a>
        </header>
        <a v-for="line in productLines" :key="line.name" class="home-line-card" :href="line.href" @click="openCatalog($event, line.board)">
          <span class="home-line-icon" :data-tone="line.tone">
            <svg viewBox="0 0 24 24" aria-hidden="true"><path v-for="(d, index) in boardIconPaths(line.board)" :key="index" :d="d" /></svg>
          </span>
          <span class="home-line-copy"><strong>{{ line.name }}</strong><span>{{ line.description }}</span></span>
          <svg class="home-line-arrow" viewBox="0 0 24 24" aria-hidden="true"><path d="m9 6 6 6-6 6" /></svg>
        </a>
      </section>

      <section class="home-brands" aria-label="部分合作品牌">
        <header class="home-section-head"><h2>部分合作品牌</h2></header>
        <div class="home-brand-wall">
          <div v-for="(row, index) in brandRows" :key="index" class="home-brand-row" :data-count="row.length">
            <span v-for="brand in row" :key="brand.image" class="home-brand-cell">
              <img :src="brand.image" :alt="brand.alt" loading="lazy" decoding="async">
            </span>
          </div>
        </div>
      </section>
    </main>
    <ShowcaseNav current="home" />
  </div>

 </VisitorGate>
</template>
