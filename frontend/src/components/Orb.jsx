import { useEffect, useRef } from 'react'

const PALETTES = {
  idle:      ['#0A84FF', '#BF5AF2'],
  listening: ['#32D5FF', '#0A84FF'],
  calling:   ['#7D5FFF', '#FF375F'],
  success:   ['#30D158', '#0A84FF'],
}

function hexToRgb(hex) {
  const n = parseInt(hex.slice(1), 16)
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255]
}
function lerp(a, b, t) { return a + (b - a) * t }
function mix(c1, c2, t) {
  return `rgb(${Math.round(lerp(c1[0], c2[0], t))},${Math.round(lerp(c1[1], c2[1], t))},${Math.round(lerp(c1[2], c2[2], t))})`
}

/**
 * The living Aria orb. Breathes when idle, ripples and quickens on calls,
 * reacts to real audio when an analyser (live mic) is attached, flashes
 * green on a booking. Pure canvas — no WebGL needed, 60fps on laptops.
 */
export default function Orb({ state = 'idle', analyser = null, levelRef = null, size = 280 }) {
  const canvasRef = useRef(null)
  const stateRef = useRef(state)
  const analyserRef = useRef(analyser)
  const extLevelRef = useRef(levelRef)
  stateRef.current = state
  analyserRef.current = analyser
  extLevelRef.current = levelRef

  useEffect(() => {
    const canvas = canvasRef.current
    const ctx = canvas.getContext('2d')
    const dpr = Math.min(window.devicePixelRatio || 1, 2)
    canvas.width = size * dpr
    canvas.height = size * dpr
    ctx.scale(dpr, dpr)

    const data = new Uint8Array(256)
    let raf
    let t = 0
    let level = 0
    let ripples = []
    let lastRipple = 0
    // current colors ease toward the target palette so state changes glide
    let cur1 = hexToRgb(PALETTES.idle[0])
    let cur2 = hexToRgb(PALETTES.idle[1])

    const sparks = Array.from({ length: 14 }, (_, i) => ({
      angle: (i / 14) * Math.PI * 2,
      dist: 0.62 + (i % 5) * 0.07,
      speed: 0.0004 + (i % 3) * 0.00025,
      r: 1 + (i % 3),
    }))

    const draw = (now) => {
      t = now
      const s = stateRef.current
      const cx = size / 2
      const cy = size / 2

      // audio level priority: web-call volume → live mic → synthetic talk-rhythm
      let target = 0
      const an = analyserRef.current
      const ext = extLevelRef.current
      if (ext && ext.current > 0.01) {
        target = Math.min(1, ext.current * 1.6)
      } else if (an) {
        an.getByteTimeDomainData(data)
        let sum = 0
        for (let i = 0; i < data.length; i++) {
          const v = (data[i] - 128) / 128
          sum += v * v
        }
        target = Math.min(1, Math.sqrt(sum / data.length) * 4.5)
      } else if (s === 'calling') {
        target = 0.22 + 0.18 * Math.abs(Math.sin(t * 0.0035)) + 0.12 * Math.abs(Math.sin(t * 0.0011))
      } else if (s === 'success') {
        target = 0.5
      }
      level += (target - level) * 0.12

      const [p1, p2] = PALETTES[s] || PALETTES.idle
      const t1 = hexToRgb(p1)
      const t2 = hexToRgb(p2)
      for (let i = 0; i < 3; i++) {
        cur1[i] = lerp(cur1[i], t1[i], 0.04)
        cur2[i] = lerp(cur2[i], t2[i], 0.04)
      }
      const c1 = mix(cur1, cur1, 0)
      const c2 = mix(cur2, cur2, 0)

      ctx.clearRect(0, 0, size, size)

      const breathSpeed = s === 'calling' || s === 'listening' ? 0.0028 : 0.0011
      const breath = 1 + 0.045 * Math.sin(t * breathSpeed)
      const r = size * 0.205 * breath * (1 + level * 0.45)

      // expanding voice ripples
      if ((s === 'calling' || s === 'listening' || level > 0.3) && t - lastRipple > 520) {
        ripples.push({ r, a: 0.45 })
        lastRipple = t
      }
      ripples = ripples.filter((rp) => rp.a > 0.015 && rp.r < size / 2)
      for (const rp of ripples) {
        rp.r += 1.4
        rp.a *= 0.965
        ctx.beginPath()
        ctx.arc(cx, cy, rp.r, 0, Math.PI * 2)
        ctx.strokeStyle = `rgba(${cur1[0]},${cur1[1]},${cur1[2]},${rp.a})`
        ctx.lineWidth = 1.4
        ctx.stroke()
      }

      // atmospheric glow
      const glow = ctx.createRadialGradient(cx, cy, r * 0.15, cx, cy, size * 0.5)
      glow.addColorStop(0, `rgba(${cur1[0]},${cur1[1]},${cur1[2]},${0.5 + level * 0.3})`)
      glow.addColorStop(0.45, `rgba(${cur2[0]},${cur2[1]},${cur2[2]},0.14)`)
      glow.addColorStop(1, 'rgba(0,0,0,0)')
      ctx.fillStyle = glow
      ctx.fillRect(0, 0, size, size)

      // orbiting sparks — signals, not decoration
      for (const sp of sparks) {
        const a = sp.angle + t * sp.speed
        const d = size * 0.5 * sp.dist * (1 + 0.03 * Math.sin(t * 0.001 + sp.angle * 7))
        const x = cx + Math.cos(a) * d * 0.55
        const y = cy + Math.sin(a) * d * 0.55
        ctx.beginPath()
        ctx.arc(x, y, sp.r * (0.7 + level * 0.8), 0, Math.PI * 2)
        ctx.fillStyle = `rgba(${cur1[0]},${cur1[1]},${cur1[2]},${0.25 + level * 0.4})`
        ctx.fill()
      }

      // the breathing blob — organic wobble, audio-modulated
      ctx.beginPath()
      const POINTS = 72
      for (let i = 0; i <= POINTS; i++) {
        const a = (i / POINTS) * Math.PI * 2
        const wob =
          1 +
          0.045 * Math.sin(a * 3 + t * 0.0019) +
          0.035 * Math.sin(a * 5 - t * 0.0027) +
          level * 0.13 * Math.sin(a * 9 + t * 0.012)
        const x = cx + Math.cos(a) * r * wob
        const y = cy + Math.sin(a) * r * wob
        i === 0 ? ctx.moveTo(x, y) : ctx.lineTo(x, y)
      }
      ctx.closePath()
      const body = ctx.createRadialGradient(cx - r * 0.35, cy - r * 0.4, r * 0.05, cx, cy, r * 1.35)
      body.addColorStop(0, 'rgba(255,255,255,0.95)')
      body.addColorStop(0.22, c1)
      body.addColorStop(1, c2)
      ctx.fillStyle = body
      ctx.shadowColor = c1
      ctx.shadowBlur = 30 + level * 50
      ctx.fill()
      ctx.shadowBlur = 0

      raf = requestAnimationFrame(draw)
    }
    raf = requestAnimationFrame(draw)
    return () => cancelAnimationFrame(raf)
  }, [size])

  return <canvas ref={canvasRef} style={{ width: size, height: size, display: 'block' }} />
}
