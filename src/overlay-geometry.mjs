// Electron screen coordinates, work areas and window bounds are all in DIP.
export const overlayMinimum = { width: 260, height: 220 }
const clamp = (value, min, max) => Math.max(min, Math.min(max, value))

export function fitOverlay(bounds, area) {
  const width = clamp(bounds.width, overlayMinimum.width, area.width)
  const height = clamp(bounds.height, overlayMinimum.height, area.height)
  return {
    x: clamp(bounds.x, area.x, area.x + area.width - width),
    y: clamp(bounds.y, area.y, area.y + area.height - height),
    width, height,
  }
}

// Use total displacement from pointerdown, keeping the opposite edges stationary
// even when the pointer overshoots the minimum size and then reverses.
export function resizeOverlay(start, edge, dx, dy, area) {
  const { x, y, width, height } = start
  const right = x + width
  const bottom = y + height
  const left = edge.includes('w') ? clamp(x + dx, area.x, right - overlayMinimum.width) : x
  const top = edge.includes('n') ? clamp(y + dy, area.y, bottom - overlayMinimum.height) : y
  const endX = edge.includes('e') ? clamp(right + dx, x + overlayMinimum.width, area.x + area.width) : right
  const endY = edge.includes('s') ? clamp(bottom + dy, y + overlayMinimum.height, area.y + area.height) : bottom
  return { x: left, y: top, width: endX - left, height: endY - top }
}

export function detailBounds(host, area, anchorY, { gallery, walkthrough } = {}) {
  const gap = 8
  const right = area.x + area.width
  const bottom = area.y + area.height
  const spaces = [
    right - host.x - host.width - gap, host.x - area.x - gap,
    bottom - host.y - host.height - gap, host.y - area.y - gap,
  ]
  let width = Math.min(gallery || walkthrough ? 416 : 304, area.width)
  let height = Math.min(gallery ? (walkthrough ? 552 : 414) : walkthrough ? 396 : 164, area.height)
  let side = spaces.findIndex((space, i) => space >= (i < 2 ? width : height))
  if (side < 0) {
    // Use a narrower, scrollable panel before allowing overlap on a full work area.
    const room = spaces.map((space, i) => space / (i < 2 ? 220 : 116))
    side = room.indexOf(Math.max(...room))
    if (side < 2) width = Math.min(width, Math.max(220, spaces[side]))
    else height = Math.min(height, Math.max(116, spaces[side]))
  }
  const x = side === 0 ? host.x + host.width + gap : side === 1 ? host.x - width - gap : host.x
  const y = side === 2 ? host.y + host.height + gap : side === 3 ? host.y - height - gap
    : host.y + clamp(anchorY, 0, host.height) - height / 2
  return {
    x: clamp(x, area.x, right - width),
    y: Math.round(clamp(y, area.y, bottom - height)),
    width, height,
  }
}
