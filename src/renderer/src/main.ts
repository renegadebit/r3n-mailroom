import { createApp } from 'vue'
import { createPinia } from 'pinia'
import App from './App.vue'
import { IpcCallError, call } from './api'
import { router } from './router'
import { useNotifications } from './stores/notifications'
import '@fontsource-variable/geist'
import './styles.css'

const app = createApp(App)
const pinia = createPinia()
app.use(pinia)
app.use(router)

/**
 * Unexpected errors go to the log file (message and stack only) and are shown as a toast.
 * Errors the main process already reported (IpcCallError) are not logged twice.
 */
function report(source: string, err: unknown) {
  console.error(err)
  if (!(err instanceof IpcCallError)) {
    const e = err instanceof Error ? err : new Error(String(err))
    void call('app:logError', { source, message: e.message.slice(0, 2000), stack: e.stack?.slice(0, 8000) ?? null }).catch(() => {})
  }
}

app.config.errorHandler = (err, _instance, info) => {
  report(`Vue (${info})`, err)
  useNotifications(pinia).error(err)
}
window.addEventListener('unhandledrejection', (event) => {
  report('Unhandled promise rejection', event.reason)
  useNotifications(pinia).error(event.reason)
})
window.addEventListener('error', (event) => report('Window error', event.error ?? event.message))

app.mount('#app')
