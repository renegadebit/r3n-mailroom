<script setup lang="ts">
import { onBeforeUnmount, onMounted } from 'vue'
import { useRouter } from 'vue-router'
import AppIcon from '../components/AppIcon.vue'
import ToastHost from '../components/ToastHost.vue'
import { NAV_ITEMS } from '../router'
import { useAppStore } from '../stores/app'
import { useCleanupStore } from '../stores/cleanup'
import { describeSync, useSyncStore } from '../stores/sync'

const app = useAppStore()
const sync = useSyncStore()
const cleanup = useCleanupStore()
const router = useRouter()

function cycleTheme() {
  const order = ['system', 'light', 'dark'] as const
  void app.setTheme(order[(order.indexOf(app.theme) + 1) % order.length]!)
}

/** Global shortcuts: Ctrl+B toggles the sidebar, Alt+1…7 jumps to a section. */
function onKeydown(e: KeyboardEvent) {
  if (e.ctrlKey && !e.altKey && !e.shiftKey && e.key.toLowerCase() === 'b') {
    e.preventDefault()
    void app.toggleSidebar()
  } else if (e.altKey && !e.ctrlKey && /^[1-9]$/.test(e.key)) {
    const item = NAV_ITEMS[Number(e.key) - 1]
    if (item) {
      e.preventDefault()
      void router.push(item.path)
    }
  }
}

onMounted(() => window.addEventListener('keydown', onKeydown))
onBeforeUnmount(() => window.removeEventListener('keydown', onKeydown))
</script>

<template>
  <div class="flex h-screen w-screen gap-1.5 overflow-hidden p-1.5" data-testid="app-shell">
    <aside class="panel sidebar shrink-0" :class="app.sidebarCollapsed ? 'w-13' : 'w-52'">
      <div class="flex h-12 shrink-0 items-center gap-1.5 px-2">
        <button class="btn btn-ghost btn-sm btn-square" title="Toggle sidebar (Ctrl+B)" @click="app.toggleSidebar()">
          <AppIcon name="menu" />
        </button>
        <span v-if="!app.sidebarCollapsed" class="truncate font-bold tracking-tight">R3N <span class="text-brand">Mailroom</span></span>
      </div>
      <nav class="flex-1 overflow-y-auto py-1">
        <ul class="menu w-full gap-0.5 px-1.5">
          <li v-for="(item, i) in NAV_ITEMS" :key="item.name">
            <RouterLink
              :to="item.path"
              active-class="menu-active"
              exact-active-class="menu-active"
              :class="{ 'justify-center px-0': app.sidebarCollapsed }"
              :title="`${item.title} (Alt+${i + 1})`"
            >
              <AppIcon :name="item.icon" :size="18" />
              <span v-if="!app.sidebarCollapsed">{{ item.title }}</span>
            </RouterLink>
          </li>
        </ul>
      </nav>
    </aside>

    <div class="flex min-w-0 flex-1 flex-col">
      <header class="flex h-10 shrink-0 items-center gap-3 pr-1 pl-3">
        <h1 class="truncate text-[15px] font-semibold">{{ $route.meta.title }}</h1>
        <div class="flex-1" />
        <div v-if="cleanup.running" class="flex items-center gap-2 text-sm whitespace-nowrap text-base-content/70" role="status">
          <span class="tabular-nums">{{ cleanup.running.kind === 'apply' ? 'Moving' : 'Putting back' }} {{ cleanup.running.processed.toLocaleString('en-GB') }} of {{ cleanup.running.total.toLocaleString('en-GB') }}</span>
          <progress class="progress progress-primary w-28" :value="cleanup.running.processed" :max="cleanup.running.total" aria-label="Progress moving email" />
          <button class="btn btn-ghost btn-xs" @click="cleanup.stop()">Stop</button>
        </div>
        <div v-else-if="sync.running" class="flex min-w-0 items-center gap-2 text-sm text-base-content/70" role="status">
          <span class="truncate" :title="`${sync.running.accountName} · ${sync.running.folderPath}`">{{ sync.running.folderPath }}</span>
          <span class="whitespace-nowrap tabular-nums">{{ describeSync(sync.running) }}</span>
          <progress
            class="progress progress-primary w-28"
            v-bind="sync.running.total ? { value: sync.running.processed, max: sync.running.total } : {}"
            aria-label="Synchronisation progress"
          />
          <span v-if="sync.active.length > 1" class="whitespace-nowrap">+{{ sync.active.length - 1 }} waiting</span>
          <button class="btn btn-ghost btn-xs" @click="sync.cancel(sync.running.folderId)">Cancel</button>
        </div>
        <button class="btn btn-ghost btn-sm btn-square" :title="`Theme: ${app.theme}`" @click="cycleTheme">
          <AppIcon :name="app.theme === 'dark' ? 'moon' : 'sun'" />
        </button>
      </header>
      <main class="min-h-0 flex-1 overflow-hidden">
        <RouterView />
      </main>
    </div>
    <ToastHost />
  </div>
</template>
