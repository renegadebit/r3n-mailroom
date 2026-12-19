import { computed, ref, watch, type Ref } from 'vue'
import type { Page } from '@shared/domain'
import { useNotifications } from '../stores/notifications'
import { useSyncStore } from '../stores/sync'

export interface PageRequest<S extends string> {
  sort: S
  direction: 'asc' | 'desc'
  limit: number
  offset: number
}

/**
 * Sorting, paging and reloading for a table whose rows come from SQLite a page at a time.
 * Reloads when the filters change (from the first page) and as synchronisation stores messages.
 */
export function usePagedQuery<T, S extends string>(options: {
  fetch: (request: PageRequest<S>) => Promise<Page<T>>
  filters: () => unknown
  pageSize: Ref<number>
  initialSort: S
  /** Columns that read naturally from A to Z start ascending; the rest start with the largest or latest. */
  ascending: readonly S[]
}) {
  const notify = useNotifications()
  const sync = useSyncStore()
  const rows = ref<T[]>([]) as Ref<T[]>
  const total = ref(0)
  const loading = ref(false)
  const loaded = ref(false)
  const sort = ref(options.initialSort) as Ref<S>
  const direction = ref<'asc' | 'desc'>(options.ascending.includes(options.initialSort) ? 'asc' : 'desc')
  const page = ref(0)
  let latest = 0

  const pageCount = computed(() => Math.max(1, Math.ceil(total.value / options.pageSize.value)))
  const firstRow = computed(() => (total.value ? page.value * options.pageSize.value + 1 : 0))
  const lastRow = computed(() => Math.min(total.value, (page.value + 1) * options.pageSize.value))

  async function load() {
    const request = ++latest
    loading.value = true
    try {
      const limit = options.pageSize.value
      const result = await options.fetch({ sort: sort.value, direction: direction.value, limit, offset: page.value * limit })
      if (request !== latest) return // a newer request has replaced this one
      rows.value = result.rows
      total.value = result.total
      loaded.value = true
      // The list shrank below this page.
      if (!result.rows.length && page.value > 0) goTo(0)
    } catch (err) {
      if (request === latest) notify.error(err)
    } finally {
      if (request === latest) loading.value = false
    }
  }

  function goTo(target: number) {
    page.value = Math.max(0, target)
    void load()
  }

  function sortOn(column: S) {
    if (sort.value === column) direction.value = direction.value === 'asc' ? 'desc' : 'asc'
    else {
      sort.value = column
      direction.value = options.ascending.includes(column) ? 'asc' : 'desc'
    }
    goTo(0)
  }

  watch([options.filters, options.pageSize], () => goTo(0), { deep: true, immediate: true })
  watch(() => sync.revision, load)

  return {
    rows,
    total,
    loading,
    loaded,
    sort,
    direction,
    page,
    pageCount,
    firstRow,
    lastRow,
    goTo,
    sortOn,
    ariaSort: (column: S) => (sort.value !== column ? 'none' : direction.value === 'asc' ? 'ascending' : 'descending') as 'none' | 'ascending' | 'descending'
  }
}
