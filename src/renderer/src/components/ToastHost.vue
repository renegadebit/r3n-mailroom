<script setup lang="ts">
import { useNotifications } from '../stores/notifications'
const notifications = useNotifications()
const alertClass = { success: 'alert-success', error: 'alert-error', info: 'alert-info', warning: 'alert-warning' } as const
</script>

<template>
  <div class="toast toast-end toast-bottom z-50">
    <div
      v-for="t in notifications.toasts"
      :key="t.id"
      role="alert"
      class="alert alert-soft py-2 text-sm shadow"
      :class="alertClass[t.kind]"
    >
      <span class="max-w-md whitespace-pre-line">{{ t.message }}</span>
      <button v-if="t.action" class="btn btn-sm" @click="t.action.run(); notifications.dismiss(t.id)">{{ t.action.label }}</button>
      <button class="btn btn-ghost btn-xs" @click="notifications.dismiss(t.id)">✕</button>
    </div>
  </div>
</template>
