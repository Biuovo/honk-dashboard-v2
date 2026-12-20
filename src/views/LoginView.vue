<script setup lang="ts">
import { ref } from 'vue'
import { Activity, ArrowRight, Eye, EyeOff, Gauge, Globe, LockKeyhole, ShieldCheck, Sparkles, Waypoints } from 'lucide-vue-next'
import { useAppStore } from '../stores/app'
import { ApiError, errorText } from '../api/client'

const store = useAppStore()
const username = ref('admin')
const password = ref('')
const showPassword = ref(false)
const busy = ref(false)
const error = ref('')

async function submit() {
  if (busy.value) return
  error.value = ''
  if (!username.value.trim() || !password.value) { error.value = '请输入 Honk 管理员用户名和密码。'; return }
  busy.value = true
  try {
    await store.login(username.value.trim(), password.value)
    store.toast('已连接到 Honk。', 'ok')
  } catch (e) {
    error.value = e instanceof ApiError && (e.status === 401 || e.code === 'invalid_credentials') ? '管理员用户名或密码不正确，请重新输入。' : errorText(e)
  } finally { busy.value = false }
}
</script>

<template>
  <div class="login-page">
    <div class="login-ambient a"></div>
    <div class="login-ambient b"></div>
    <main class="login-wrap">
      <section class="login-story">
        <div class="login-brand">
          <span class="brand-mark"><Activity :size="23" :stroke-width="2.4" /></span>
          <div><strong>Honk</strong><small>DASHBOARD</small></div>
        </div>
        <div class="login-copy">
          <span class="login-kicker"><Sparkles :size="13" /> CONTROL PLANE · v2</span>
          <h1>看清每一次<br /><em>连接与去向。</em></h1>
          <p>为 Honk 打造的现代管理面板。实时流量、节点状态、规则追踪和系统观测，集中在一个清晰的工作台里。</p>
        </div>
        <div class="login-features">
          <div><span><Gauge :size="17" /></span><div><b>实时可观测</b><small>流量、内存、出站与延迟</small></div></div>
          <div><span><Waypoints :size="17" /></span><div><b>原生控制</b><small>节点切换、测速与配置校验</small></div></div>
          <div><span><ShieldCheck :size="17" /></span><div><b>能力驱动</b><small>只展示 Honk 真正支持的接口</small></div></div>
        </div>
        <div class="login-footnote"><Globe :size="13" /> OpenWrt · Honk Native API</div>
      </section>

      <section class="login-box panel">
        <div class="login-box-head">
          <span class="login-lock"><LockKeyhole :size="19" /></span>
          <div><h2>登录控制台</h2><p>使用 Honk 管理员账号。密码只用于向后端换取会话令牌，不会保存。</p></div>
        </div>
        <form class="login-form" @submit.prevent="submit">
          <label class="field">
            <span class="label">管理员用户名</span>
            <input id="login-username" v-model="username" class="input input-lg" autocomplete="username" placeholder="admin" />
          </label>
          <label class="field">
            <span class="label">管理员密码</span>
            <div class="password-wrap">
              <input id="login-password" v-model="password" class="input input-lg" :type="showPassword ? 'text' : 'password'" autocomplete="current-password" placeholder="输入密码" />
              <button type="button" class="eye" :aria-label="showPassword ? '隐藏密码' : '显示密码'" @click="showPassword = !showPassword"><EyeOff v-if="showPassword" :size="16" /><Eye v-else :size="16" /></button>
            </div>
          </label>
          <div v-if="error" id="login-error" class="login-error" role="alert">{{ error }}</div>
          <button id="login-submit" class="btn btn-primary btn-lg login-submit" type="submit" :disabled="busy">
            <span v-if="busy" class="spinner"></span>{{ busy ? '正在登录…' : '进入控制台' }}<ArrowRight v-if="!busy" :size="17" />
          </button>
        </form>
        <div class="login-box-foot">
          <span class="dot good"></span>
          <span>连接的是 Honk 原生 API，不是 Clash API。</span>
          <code>native_api</code>
        </div>
      </section>
    </main>
  </div>
</template>
