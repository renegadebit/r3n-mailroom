import { defineStore } from 'pinia'
import { ref } from 'vue'
import { errorMessage } from '../api'

export interface Toast {
  id: number
  kind: 'success' | 'error' | 'info' | 'warning'
  message: string
  action?: ToastAction
}

export interface ToastAction {
  label: string
  run: () => void
}

export interface ToastOptions {
  action?: ToastAction
}

export const useNotifications = defineStore('notifications', () => {
  const toasts = ref<Toast[]>([])
  let nextId = 1

  function push(kind: Toast['kind'], message: string, options: ToastOptions = {}, timeoutMs = kind === 'error' || options.action ? 8000 : 3500) {
    const id = nextId++
    toasts.value.push({ id, kind, message, action: options.action })
    setTimeout(() => dismiss(id), timeoutMs)
  }
  function dismiss(id: number) {
    toasts.value = toasts.value.filter((t) => t.id !== id)
  }

  return {
    toasts,
    dismiss,
    success: (m: string, options?: ToastOptions) => push('success', m, options),
    info: (m: string, options?: ToastOptions) => push('info', m, options),
    warning: (m: string, options?: ToastOptions) => push('warning', m, options),
    error: (err: unknown) => push('error', errorMessage(err))
  }
})
