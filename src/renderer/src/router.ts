import { createRouter, createWebHashHistory, type RouteRecordRaw } from 'vue-router'
import type { IconName } from './components/AppIcon.vue'

export interface NavItem {
  name: string
  path: string
  title: string
  icon: IconName
}

export const NAV_ITEMS: NavItem[] = [
  { name: 'dashboard', path: '/', title: 'Dashboard', icon: 'dashboard' },
  { name: 'inbox', path: '/inbox', title: 'Inbox', icon: 'inbox' },
  { name: 'cleanup', path: '/cleanup', title: 'Cleanup Queue', icon: 'cleanup' },
  { name: 'senders', path: '/senders', title: 'Senders', icon: 'senders' },
  { name: 'rules', path: '/rules', title: 'Rules', icon: 'rules' },
  { name: 'accounts', path: '/accounts', title: 'Accounts', icon: 'accounts' },
  { name: 'settings', path: '/settings', title: 'Settings', icon: 'settings' }
]

const views: Record<string, RouteRecordRaw['component']> = {
  dashboard: () => import('./views/DashboardView.vue'),
  inbox: () => import('./views/InboxView.vue'),
  cleanup: () => import('./views/CleanupView.vue'),
  senders: () => import('./views/SendersView.vue'),
  rules: () => import('./views/RulesView.vue'),
  accounts: () => import('./views/AccountsView.vue'),
  settings: () => import('./views/SettingsView.vue')
}

export const router = createRouter({
  // Hash history works with file:// in packaged builds.
  history: createWebHashHistory(),
  routes: [
    ...NAV_ITEMS.map((item) => ({
      path: item.path,
      name: item.name,
      component: views[item.name]!,
      meta: { title: item.title }
    })),
    { path: '/:pathMatch(.*)*', redirect: '/' }
  ]
})

router.afterEach((to) => {
  document.title = to.meta.title ? `${String(to.meta.title)} · R3N Mailroom` : 'R3N Mailroom'
})
