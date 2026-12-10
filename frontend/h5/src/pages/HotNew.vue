<script setup lang="ts">
import { VisitorGate } from '../visitor-access.ts';
import { usePublishedPage } from '../use-published-page.ts';
import HomePosters from '../views/HomePosters.vue';
import ShowcaseNav from '../views/ShowcaseNav.vue';
const {body,loading,error,retry}=usePublishedPage('home');
</script>
<template>
 <VisitorGate><div class="mobile-page"><main class="mobile-main"><p v-if="loading" class="h5-empty" role="status">正在加载海报…</p><div v-else-if="error" class="h5-empty" role="alert">{{error}} <component :is="'button'" class="h5-soft" type="button" @click="retry">重试</component></div><HomePosters v-else :sources="body.poster_asset_urls"/></main><ShowcaseNav current="hot"/></div>
 </VisitorGate>
</template>
