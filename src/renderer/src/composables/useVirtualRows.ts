import { computed, onBeforeUnmount, onMounted, ref, watch, type Ref } from 'vue'

/**
 * Windowed rendering for long tables: only rows near the viewport are rendered, with
 * spacer rows above and below keeping the scrollbar honest. Rows are assumed to share
 * one height, measured from the first rendered row. Below `threshold` rows everything
 * renders normally.
 */
export function useVirtualRows(scroller: Ref<HTMLElement | undefined>, count: Ref<number>, options: { estimate?: number; overscan?: number; threshold?: number } = {}) {
  const overscan = options.overscan ?? 12
  const threshold = options.threshold ?? 150
  const rowHeight = ref(options.estimate ?? 41)
  const scrollTop = ref(0)
  const viewport = ref(800)
  const enabled = computed(() => count.value > threshold)

  const start = computed(() => (enabled.value ? Math.max(0, Math.floor(scrollTop.value / rowHeight.value) - overscan) : 0))
  const end = computed(() =>
    enabled.value ? Math.min(count.value, Math.ceil((scrollTop.value + viewport.value) / rowHeight.value) + overscan) : count.value
  )
  const topPad = computed(() => start.value * rowHeight.value)
  const bottomPad = computed(() => Math.max(0, (count.value - end.value) * rowHeight.value))

  function onScroll() {
    const el = scroller.value
    if (!el) return
    scrollTop.value = el.scrollTop
    viewport.value = el.clientHeight
  }

  /** Measure the real row height once rows exist (call after render). */
  function measure(row: HTMLElement | null | undefined) {
    const h = row?.getBoundingClientRect().height
    if (h && Math.abs(h - rowHeight.value) > 0.5) rowHeight.value = h
  }

  /** Scroll so that row `index` is visible. */
  function ensureVisible(index: number, headerHeight = 40) {
    const el = scroller.value
    if (!el) return
    const top = index * rowHeight.value
    const bottom = top + rowHeight.value
    if (top < el.scrollTop) el.scrollTop = Math.max(0, top - rowHeight.value)
    else if (bottom + headerHeight > el.scrollTop + el.clientHeight) el.scrollTop = bottom + headerHeight - el.clientHeight + rowHeight.value
  }

  let observer: ResizeObserver | undefined
  onMounted(() => {
    onScroll()
    observer = new ResizeObserver(onScroll)
    if (scroller.value) observer.observe(scroller.value)
  })
  onBeforeUnmount(() => observer?.disconnect())
  watch(scroller, (el, old) => {
    if (old) observer?.unobserve(old)
    if (el) observer?.observe(el)
  })

  return { enabled, start, end, topPad, bottomPad, rowHeight, onScroll, measure, ensureVisible }
}
