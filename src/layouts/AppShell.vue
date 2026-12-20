<script setup lang="ts">
import { computed } from 'vue'
import { useRoute } from 'vue-router'
import { Activity, Cable, Globe, LayoutDashboard, ListFilter, LogOut, Monitor, Moon, Network, RefreshCw, ScrollText, Settings, Sun, Waypoints } from 'lucide-vue-next'
import { useAppStore } from '../stores/app'

const store = useAppStore()
const route = useRoute()

const nav = [
  { id: 'overview', label: '总览', short: '总览', icon: LayoutDashboard, group: '监控' },
  { id: 'proxies', label: '代理与节点', short: '代理', icon: Network, group: '监控' },
  { id: 'connections', label: '实时连接', short: '连接', icon: Waypoints, group: '监控' },
  { id: 'rules', label: '路由规则', short: '规则', icon: ListFilter, group: '网络' },
  { id: 'dns', label: 'DNS', short: 'DNS', icon: Globe, group: '网络' },
  { id: 'network', label: '网络与系统', short: '网络', icon: Cable, group: '网络' },
  { id: 'logs', label: '运行日志', short: '日志', icon: ScrollText, group: '系统' },
  { id: 'settings', label: '设置与维护', short: '设置', icon: Settings, group: '系统' },
]
const groups = computed(() => {
  const out: { name: string; items: typeof nav }[] = []
  for (const item of nav) {
    const last = out[out.length - 1]
    if (last && last.name === item.group) last.items.push(item)
    else out.push({ name: item.group, items: [item] })
  }
  return out
})
const meta = computed(() => route.meta as { title?: string; subtitle?: string; eyebrow?: string })
const themeIcon = computed(() => store.themeMode === 'system' ? Monitor : store.themeMode === 'light' ? Sun : Moon)
const themeTitle = computed(() => `外观：${store.themeMode === 'system' ? '跟随系统' : store.themeMode === 'light' ? '浅色' : '深色'}（点击切换）`)

async function logout() {
  await store.logout()
  store.toast('已退出登录。', 'info')
}
</script>

<template>
  <div class="app-frame">
    <aside class="side-rail">
      <div class="rail-glow"></div>
      <RouterLink to="/overview" class="rail-brand">
        <span class="brand-mark"><Activity :size="22" :stroke-width="2.4" /></span>
        <span><strong>Honk</strong><small>DASHBOARD</small></span>
      </RouterLink>

      <nav class="rail-nav" aria-label="主导航">
        <template v-for="group in groups" :key="group.name">
          <div class="rail-label">{{ group.name }}</div>
          <RouterLink v-for="item in group.items" :key="item.id" :to="`/${item.id}`" class="rail-item" :class="{ active: route.name === item.id }" :data-nav="item.id">
            <component :is="item.icon" :size="17" :stroke-width="1.9" /><span>{{ item.label }}</span>
            <i v-if="item.id === 'overview'" class="rail-live"></i>
          </RouterLink>
        </template>
      </nav>

      <div class="rail-foot">
        <div class="rail-status">
          <div class="rail-status-top"><span class="dot good pulse"></span><b>Native API</b><span>已连接</span></div>
          <div class="rail-status-info">
            <span>{{ store.engineVersion || 'Honk' }}</span>
            <span>{{ store.capabilities ? Object.keys(store.resources).length + ' 项能力' : '能力检测中' }}</span>
          </div>
        </div>
        <button class="rail-logout" type="button" @click="logout"><LogOut :size="15" /><span>退出登录</span></button>
      </div>
    </aside>

    <div class="work-area">
      <header class="work-head">
        <div class="work-title">
          <span class="work-eyebrow">HONK / {{ meta.eyebrow || 'OVERVIEW' }}</span>
          <h1>{{ meta.title || '总览' }}</h1>
          <p v-if="meta.subtitle">{{ meta.subtitle }}</p>
        </div>
        <div class="work-actions">
          <span class="connection-pill"><span class="dot good"></span><span>原生 API 已连接</span></span>
          <button class="icon-btn" type="button" title="刷新当前页面" aria-label="刷新当前页面" @click="store.requestRefresh()"><RefreshCw :size="16" /></button>
          <button id="theme-toggle" class="icon-btn theme-toggle" type="button" :title="themeTitle" :aria-label="themeTitle" @click="store.cycleTheme()"><component :is="themeIcon" :size="16" /></button>
        </div>
      </header>
      <main class="view-stage">
        <slot />
      </main>
      <footer class="work-foot"><span>Honk Dashboard v2.0</span><span>Capability-driven · Native API</span></footer>
    </div>

    <nav class="mobile-dock" aria-label="移动端导航">
      <RouterLink v-for="item in nav" :key="item.id" :to="`/${item.id}`" class="dock-item" :class="{ active: route.name === item.id }" :data-nav="item.id">
        <component :is="item.icon" :size="18" :stroke-width="1.9" /><span>{{ item.short }}</span>
      </RouterLink>
    </nav>
  </div>
</template>
