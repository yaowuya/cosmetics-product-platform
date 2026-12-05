<script setup lang="ts">
import { openTab } from '../platform.ts';
defineProps<{current:'home'|'hot'|'catalog'|'contact'}>();
const links=[{key:'home',href:'/',label:'首页'}, {key:'hot',href:'/hot-new',label:'热门新品'}, {key:'catalog',href:'/catalog',label:'产品目录'}, {key:'contact',href:'/contact',label:'联系我们'}] as const;
</script>
<template>
 <nav class="bottom-nav" aria-label="主导航"><a v-for="link in links" :key="link.key" :href="link.href" :class="{'mobile-current':current===link.key}" :aria-current="current===link.key?'page':undefined" @click="openTab($event,link.href,current===link.key)"><span class="mobile-nav-icon">
 <svg v-if="link.key==='home'" viewBox="0 0 24 24" aria-hidden="true"><path d="m3 10 9-7 9 7v10a1 1 0 0 1-1 1h-6v-7h-4v7H4a1 1 0 0 1-1-1z"/></svg>
 <svg v-else-if="link.key==='hot'" viewBox="0 0 24 24" aria-hidden="true"><path d="M12 23q-3.35 0-5.675-2.325T4 15q0-2.4 1.325-4.425T8.5 7.1q.35-.3.738-.062T9.5 7.9q-.25 1.7.475 2.938T12 12.25q-.35-2.3.3-4.275t2.4-3.4q.35-.3.725-.05t.3.7q-.2 1.25.35 2.275t1.5 1.9q1.55 1.35 2.325 3.05T20.5 15q0 3.35-2.325 5.675T12 23Z"/></svg>
 <svg v-else-if="link.key==='catalog'" viewBox="0 0 24 24" aria-hidden="true"><rect x="3" y="3" width="7" height="7" rx="1"/><rect x="14" y="3" width="7" height="7" rx="1"/><rect x="3" y="14" width="7" height="7" rx="1"/><rect x="14" y="14" width="7" height="7" rx="1"/></svg>
 <svg v-else viewBox="0 0 24 24" aria-hidden="true"><path d="M21 16v3a2 2 0 0 1-2 2A18 18 0 0 1 3 5a2 2 0 0 1 2-2h3l2 5-3 2a14 14 0 0 0 7 7l2-3z"/></svg>
 </span><span>{{link.label}}</span></a></nav>
</template>
