/**
 * Pre-flight microphone check for the Talk-to-Aria call.
 *
 * Two jobs:
 *  1. Pick the REAL physical input — never the OS "default" or a virtual driver
 *     (Microsoft Teams / Zoom / Krisp / BlackHole / Loopback install virtual
 *     devices that the system default can silently point at, starving the call).
 *  2. Capture ~1.2s and measure the peak level. If the granted mic is delivering
 *     silence, fail loudly here instead of letting the call sit there mute.
 *
 * Returns { ok, deviceId, label } on success, or { ok:false, reason } with a
 * human-facing message.
 */

const VIRTUAL_HINT = /virtual|teams|zoom|krisp|blackhole|loopback|aggregate|soundflower|vb-?cable|obs/i
const SILENCE_PEAK = 2          // amplitude on 0..128; real speech/room noise clears this easily
const SAMPLE_MS = 1200

const IS_MOBILE = typeof navigator !== 'undefined' && /iphone|ipad|ipod|android|mobile/i.test(navigator.userAgent)

/**
 * "Mic is blocked" recovery steps are entirely browser-specific — the old copy
 * always said 'Tap "aA" (Safari)', which is meaningless in Chrome. Detect the
 * real browser/OS and hand back the steps that actually unblock it there.
 */
export function micBlockedHelp() {
  const ua = typeof navigator !== 'undefined' ? navigator.userAgent : ''
  const isIOS = /iphone|ipad|ipod/i.test(ua) ||
    (typeof navigator !== 'undefined' && navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1)
  const isAndroid = /android/i.test(ua)
  // On iOS every browser is WebKit, but mic recovery differs by app.
  const isIOSChrome = isIOS && /CriOS/i.test(ua)
  const isIOSOtherWebkit = isIOS && /CriOS|FxiOS|EdgiOS|OPiOS/i.test(ua) // non-Safari iOS browsers

  if (isIOSChrome || isIOSOtherWebkit) {
    // iOS gates the mic at the app level first — if Chrome itself lacks the
    // permission, no in-page prompt ever appears.
    return 'Microphone access was blocked. Open iOS Settings → Chrome → Microphone and turn it on (or just use Safari), then reload and try again.'
  }
  if (isIOS) {
    return 'Microphone access was blocked. Tap “aA” in the address bar → Website Settings → Microphone → Allow, then reload and try again.'
  }
  if (isAndroid) {
    return 'Microphone access was blocked. Tap the lock icon in the address bar → Permissions → Microphone → Allow, then reload and try again.'
  }
  // desktop Chrome/Edge/Firefox/Safari all expose it via the address-bar icon
  return 'Microphone access was blocked. Click the lock (or camera) icon in the address bar → allow the microphone, then reload and try again.'
}

/**
 * Mobile path: phones don't have hijacking virtual drivers, and the desktop
 * dance (exact-device + silence probe + stop-stream) breaks the permission
 * prompt — iOS/Android tie the mic prompt to the live user gesture, so a probe
 * that stops its stream means Vapi's later getUserMedia never re-prompts and the
 * call sits muted. So here we do ONE plain getUserMedia to surface the native
 * prompt, hand the live stream straight to the caller, and let Vapi adopt it.
 */
async function mobilePreflight() {
  if (!navigator.mediaDevices?.getUserMedia) {
    return { ok: false, reason: 'This browser can’t use the microphone. Try Safari or Chrome.' }
  }
  try {
    const stream = await navigator.mediaDevices.getUserMedia({ audio: true })
    return { ok: true, stream, label: stream.getAudioTracks()[0]?.label || 'microphone' }
  } catch (e) {
    const denied = /NotAllowed|Permission|denied/i.test(String(e?.name || e))
    return {
      ok: false,
      reason: denied
        ? micBlockedHelp()
        : 'Couldn’t open the microphone. Make sure no other app is using it, then try again.',
    }
  }
}

function pickRealInput(devices) {
  const inputs = devices.filter((d) => d.kind === 'audioinput' && d.deviceId && d.deviceId !== 'default' && d.deviceId !== 'communications')
  // prefer a built-in / non-virtual device; fall back to the first real one
  const physical = inputs.find((d) => /built-?in|macbook|internal/i.test(d.label) && !VIRTUAL_HINT.test(d.label))
  const nonVirtual = inputs.find((d) => !VIRTUAL_HINT.test(d.label))
  return physical || nonVirtual || inputs[0] || null
}

export async function micPreflight() {
  if (IS_MOBILE) return mobilePreflight()

  if (!navigator.mediaDevices?.getUserMedia) {
    return { ok: false, reason: 'This browser can’t access the microphone. Try Chrome or Safari.' }
  }

  let devices = await navigator.mediaDevices.enumerateDevices()
  // labels are hidden until permission is granted — a throwaway grant reveals them
  if (!devices.some((d) => d.kind === 'audioinput' && d.label)) {
    try {
      const probe = await navigator.mediaDevices.getUserMedia({ audio: true })
      probe.getTracks().forEach((t) => t.stop())
      devices = await navigator.mediaDevices.enumerateDevices()
    } catch (e) {
      const denied = /NotAllowed|Permission|denied/i.test(String(e?.name || e))
      return {
        ok: false,
        reason: denied
          ? micBlockedHelp()
          : 'No microphone found. Check your Mac’s Sound settings and try again.',
      }
    }
  }

  const chosen = pickRealInput(devices)
  // exact: the real device only — no silent fallback to a hijacked default
  const constraints = chosen
    ? { audio: { deviceId: { exact: chosen.deviceId }, echoCancellation: true, noiseSuppression: true } }
    : { audio: true }

  let stream
  try {
    stream = await navigator.mediaDevices.getUserMedia(constraints)
  } catch (e) {
    return { ok: false, reason: 'Couldn’t open the microphone. If Microsoft Teams or Zoom is running, quit it and try again.' }
  }

  const track = stream.getAudioTracks()[0]
  const label = track?.label || chosen?.label || 'microphone'

  // measure peak level
  let peak = 0
  try {
    const Ctx = window.AudioContext || window.webkitAudioContext
    const ctx = new Ctx()
    const src = ctx.createMediaStreamSource(stream)
    const an = ctx.createAnalyser()
    an.fftSize = 512
    src.connect(an)
    const buf = new Uint8Array(an.fftSize)
    const t0 = performance.now()
    await new Promise((res) => {
      const loop = () => {
        an.getByteTimeDomainData(buf)
        for (const v of buf) peak = Math.max(peak, Math.abs(v - 128))
        if (performance.now() - t0 < SAMPLE_MS) requestAnimationFrame(loop)
        else res()
      }
      loop()
    })
    ctx.close()
  } finally {
    stream.getTracks().forEach((t) => t.stop()) // release so Vapi can claim it fresh
  }

  if (track?.muted) {
    return { ok: false, reason: `“${label}” is muted by macOS. Check System Settings → Sound → Input.` }
  }
  if (peak < SILENCE_PEAK) {
    return {
      ok: false,
      reason: `“${label}” isn’t picking up any sound. If Microsoft Teams or Zoom is running, quit it; or pick a different input in System Settings → Sound.`,
    }
  }

  return { ok: true, deviceId: chosen?.deviceId, label }
}
