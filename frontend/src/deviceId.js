/**
 * Stable-ish device fingerprint — hashes a bundle of browser signals into one ID.
 * Survives email swaps and incognito far better than a cookie, so the backend can
 * cap calls per device, not just per email. Not unbeatable (nothing client-side is),
 * but it raises the cost of farming the demo with throwaway inboxes.
 */
async function sha256Hex(str) {
  const buf = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(str))
  return [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, '0')).join('')
}

function canvasSignal() {
  try {
    const c = document.createElement('canvas')
    const ctx = c.getContext('2d')
    ctx.textBaseline = 'top'
    ctx.font = "14px 'Arial'"
    ctx.fillStyle = '#069'
    ctx.fillText('App-Aria-fp', 2, 2)
    ctx.fillStyle = 'rgba(102,204,0,0.7)'
    ctx.fillText('App-Aria-fp', 4, 4)
    return c.toDataURL()
  } catch {
    return 'no-canvas'
  }
}

let cached = null

export async function getDeviceId() {
  if (cached) return cached
  const signals = [
    navigator.userAgent,
    navigator.language,
    (navigator.languages || []).join(','),
    navigator.hardwareConcurrency || '',
    navigator.deviceMemory || '',
    navigator.platform || '',
    screen.width + 'x' + screen.height + 'x' + screen.colorDepth,
    new Date().getTimezoneOffset(),
    Intl.DateTimeFormat().resolvedOptions().timeZone || '',
    canvasSignal(),
  ].join('|')
  cached = (await sha256Hex(signals)).slice(0, 32)
  return cached
}
