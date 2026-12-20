<script setup lang="ts">
import { onMounted } from 'vue'
import { useAppStore } from './stores/app'
import LoginView from './views/LoginView.vue'
import AppShell from './layouts/AppShell.vue'
import ToastHost from './components/ToastHost.vue'

const store = useAppStore()
onMounted(() => { void store.boot() })
</script>

<template>
  <div v-if="!store.ready" class="boot-screen">
    <div class="boot-mark"><span></span></div>
    <p>正在连接 Honk…</p>
  </div>
  <LoginView v-else-if="!store.authenticated" />
  <AppShell v-else>
    <router-view v-slot="{ Component }">
      <component :is="Component" :key="$route.name" />
    </router-view>
  </AppShell>
  <ToastHost />
</template>
