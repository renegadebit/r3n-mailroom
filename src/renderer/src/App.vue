<script setup lang="ts">
import { onMounted, ref } from 'vue'
import { errorMessage } from './api'
import AppShell from './layouts/AppShell.vue'
import { useAccountsStore } from './stores/accounts'
import { useAppStore } from './stores/app'
import { useCleanupStore } from './stores/cleanup'
import { useSyncStore } from './stores/sync'

const app = useAppStore()
const accounts = useAccountsStore()
const sync = useSyncStore()
const cleanup = useCleanupStore()
const state = ref<'loading' | 'ready' | 'error'>('loading')
const error = ref('')

async function boot() {
  state.value = 'loading'
  try {
    await Promise.all([app.load(), accounts.load(), sync.init(), cleanup.init()])
    state.value = 'ready'
  } catch (err) {
    error.value = errorMessage(err)
    state.value = 'error'
  }
}

onMounted(boot)
</script>

<template>
  <AppShell v-if="state === 'ready'" />
  <div v-else-if="state === 'error'" class="flex h-screen items-center justify-center p-8">
    <div role="alert" class="alert alert-error max-w-xl">
      <div>
        <div class="font-semibold">R3N Mailroom failed to start</div>
        <div class="text-sm">{{ error }}</div>
      </div>
      <button class="btn btn-sm" @click="boot">Retry</button>
    </div>
  </div>
  <div v-else class="flex h-screen items-center justify-center">
    <span class="loading loading-spinner" />
  </div>
</template>
