export function formatDateTime(ts) {
  if (!Number.isFinite(ts)) return ''
  return new Date(ts).toLocaleString('zh-CN', {
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  })
}
export function formatClock(ts) {
  if (!Number.isFinite(ts)) return ''
  return new Date(ts).toLocaleTimeString('zh-CN', { hour12: false })
}
