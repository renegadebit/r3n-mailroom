<script setup lang="ts">
import { computed } from 'vue'
import { useAccountsStore } from '../stores/accounts'

export interface Scope {
  accountId: number | null
  folderId: number | null
}

/** Picks everything, one account, or one synchronised folder. */
const scope = defineModel<Scope>({ required: true })
const accounts = useAccountsStore()

const value = computed({
  get: () => (scope.value.folderId ? `f${scope.value.folderId}` : scope.value.accountId ? `a${scope.value.accountId}` : ''),
  set: (v) => {
    const id = Number(v.slice(1))
    scope.value = { accountId: v.startsWith('a') ? id : null, folderId: v.startsWith('f') ? id : null }
  }
})
</script>

<template>
  <select v-model="value" class="select select-sm w-60" aria-label="Account or folder">
    <option value="">All synchronised folders</option>
    <optgroup v-for="g in accounts.synced" :key="g.account.id" :label="g.account.name">
      <option :value="`a${g.account.id}`">{{ g.account.name }}: all folders</option>
      <option v-for="f in g.folders" :key="f.id" :value="`f${f.id}`">{{ f.path }}</option>
    </optgroup>
  </select>
</template>
