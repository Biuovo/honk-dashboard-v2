import { createRouter, createWebHashHistory } from 'vue-router'
import OverviewView from '../views/OverviewView.vue'

export const router = createRouter({
  history: createWebHashHistory(),
  routes: [
    { path: '/', redirect: '/overview' },
    { path: '/overview', name: 'overview', component: OverviewView, meta: { title: '总览', subtitle: '运行状态、流量与资源', eyebrow: 'Overview' } },
    { path: '/proxies', name: 'proxies', component: () => import('../views/ProxiesView.vue'), meta: { title: '代理', subtitle: '策略组、节点与延迟', eyebrow: 'Proxies' } },
    { path: '/connections', name: 'connections', component: () => import('../views/ConnectionsView.vue'), meta: { title: '连接', subtitle: '实时会话与流量去向', eyebrow: 'Connections' } },
    { path: '/rules', name: 'rules', component: () => import('../views/RulesView.vue'), meta: { title: '规则', subtitle: '路由规则、DNS 策略与模拟追踪', eyebrow: 'Rules' } },
    { path: '/dns', name: 'dns', component: () => import('../views/DnsView.vue'), meta: { title: 'DNS', subtitle: '查询诊断、缓存与解析日志', eyebrow: 'DNS' } },
    { path: '/network', name: 'network', component: () => import('../views/NetworkView.vue'), meta: { title: '网络与系统', subtitle: 'Datapath、eBPF 与系统资源', eyebrow: 'Network' } },
    { path: '/logs', name: 'logs', component: () => import('../views/LogsView.vue'), meta: { title: '日志', subtitle: '原生日志流与运行时诊断', eyebrow: 'Logs' } },
    { path: '/settings', name: 'settings', component: () => import('../views/SettingsView.vue'), meta: { title: '设置', subtitle: '外观、连接、配置与维护', eyebrow: 'Settings' } },
    { path: '/:pathMatch(.*)*', redirect: '/overview' },
  ],
  scrollBehavior() { return { top: 0 } },
})

router.afterEach((to) => {
  const title = typeof to.meta.title === 'string' ? to.meta.title : 'Dashboard'
  document.title = `${title} · Honk Dashboard`
})
