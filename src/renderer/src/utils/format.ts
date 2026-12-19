export const formatCount = (n: number | null): string => (n === null ? '–' : n.toLocaleString('en-GB'))

export function formatSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`
  const units = ['KB', 'MB', 'GB', 'TB']
  let value = bytes / 1024
  let unit = 0
  while (value >= 1024 && unit < units.length - 1) {
    value /= 1024
    unit++
  }
  return `${value < 10 ? value.toFixed(1) : Math.round(value).toLocaleString('en-GB')} ${units[unit]}`
}

const pad = (n: number) => String(n).padStart(2, '0')

/** Local time as `2025-06-02 14:05`: aligns in columns and sorts by eye. */
export function formatDateTime(iso: string | null): string {
  if (!iso) return '–'
  const d = new Date(iso)
  return `${formatDate(iso)} ${pad(d.getHours())}:${pad(d.getMinutes())}`
}

export function formatDate(iso: string): string {
  const d = new Date(iso)
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`
}
