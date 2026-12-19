<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref } from 'vue'
import { isSyncActive } from '@shared/domain'
import AppIcon from '../components/AppIcon.vue'
import FolderFilter, { type Scope } from '../components/FolderFilter.vue'
import MessageTable from '../components/MessageTable.vue'
import { useDebounced } from '../composables/useDebounced'
import { useAccountsStore } from '../stores/accounts'
import { useSyncStore } from '../stores/sync'

const accounts = useAccountsStore()
const sync = useSyncStore()
const scope = ref<Scope>({ accountId: null, folderId: null })
const search = ref('')
const unreadOnly = ref(false)
const appliedSearch = useDebounced(search)
const searchBox = ref<HTMLInputElement>()

const filters = computed(() => ({ ...scope.value, search: appliedSearch.value, unreadOnly: unreadOnly.value }))
const filtered = computed(() => Boolean(appliedSearch.value || unreadOnly.value))

function onKeydown(e: KeyboardEvent) {
  if (e.ctrlKey && !e.altKey && !e.shiftKey && e.key.toLowerCase() === 'f') {
    e.preventDefault()
    searchBox.value?.select()
  }
}
onMounted(() => window.addEventListener('keydown', onKeydown))
onBeforeUnmount(() => window.removeEventListener('keydown', onKeydown))
</script>

<template>
  <div class="page">
    <section class="panel flex-1">
      <div class="page-toolbar">
        <input ref="searchBox" v-model="search" type="search" class="input input-sm w-72" maxlength="200" placeholder="Search sender or subject (Ctrl+F)" aria-label="Search sender or subject" />
        <FolderFilter v-model="scope" />
        <label class="flex cursor-pointer items-center gap-1.5 text-sm"><input v-model="unreadOnly" type="checkbox" class="checkbox checkbox-xs" /> Unread only</label>
        <div class="flex-1" />
        <button v-if="scope.folderId" class="btn btn-sm" :disabled="isSyncActive(sync.jobs[scope.folderId])" @click="sync.start(scope.folderId)"><AppIcon name="sync" /> Synchronise folder</button>
      </div>
      <MessageTable class="min-h-0 flex-1" :filters="filters">
        <template #empty>
          <template v-if="filtered || accounts.synced.length">No messages match.</template>
          <template v-else>Nothing synchronised yet. <RouterLink to="/accounts" class="link">{{ accounts.accounts.length ? 'Choose a folder to synchronise' : 'Add an account' }}</RouterLink></template>
        </template>
      </MessageTable>
    </section>
  </div>
</template>
