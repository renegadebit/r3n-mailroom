import { onBeforeUnmount, ref, watch, type Ref } from 'vue'

/** Follows `source` once it has stopped changing, so typing does not query on every key. */
export function useDebounced(source: Ref<string>, delayMs = 200): Readonly<Ref<string>> {
  const settled = ref(source.value)
  let timer: ReturnType<typeof setTimeout> | undefined
  watch(source, (value) => {
    clearTimeout(timer)
    timer = setTimeout(() => (settled.value = value.trim()), delayMs)
  })
  onBeforeUnmount(() => clearTimeout(timer))
  return settled
}
