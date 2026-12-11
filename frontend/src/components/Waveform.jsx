import { useEffect, useRef } from 'react'

/**
 * Voice waveform. Renders real audio when an analyser (live mic) is attached,
 * a synthetic speech rhythm during an active call, and a heartbeat-flatline
 * when silent — the build brief's "silence visualised".
 */
export default function Waveform({ analyser = null, active = false, height = 64 }) {
  const ref = useRef(null)
  const analyserRef = useRef(analyser)
  const activeRef = useRef(active)
  analyserRef.current = analyser
  activeRef.current = active

  useEffect(() => {
    const canvas = ref.current
    const ctx = canvas.getContext('2d')
    const dpr = Math.min(window.devicePixelRatio || 1, 2)
    let raf
    const data = new Uint8Array(512)

    const resize = () => {
      canvas.width = canvas.offsetWidth * dpr
      canvas.height = height * dpr
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0)
    }
    resize()
    window.addEventListener('resize', resize)

    const BARS = 56
    const heights = new Float32Array(BARS)

    const draw = (t) => {
      const w = canvas.offsetWidth
      const mid = height / 2
      ctx.clearRect(0, 0, w, height)
      const an = analyserRef.current
      const isActive = activeRef.current

      for (let i = 0; i < BARS; i++) {
        let target = 1 // flatline baseline
        if (an) {
          an.getByteTimeDomainData(data)
          const slice = Math.floor((i / BARS) * data.length)
          target = Math.abs(data[slice] - 128) / 128 * mid * 1.8 + 1
        } else if (isActive) {
          target =
            (0.25 + 0.75 * Math.abs(Math.sin(t * 0.004 + i * 0.55) * Math.sin(t * 0.0013 + i * 0.2))) *
            mid * (0.55 + 0.45 * Math.abs(Math.sin(t * 0.0008 + i)))
        } else {
          // flatline with a periodic heartbeat blip near the centre
          const beat = Math.exp(-Math.pow(((t * 0.06) % (w * 1.4)) - (i / BARS) * w, 2) / 180)
          target = 1 + beat * 7
        }
        heights[i] += (target - heights[i]) * 0.25
      }

      const grad = ctx.createLinearGradient(0, 0, w, 0)
      grad.addColorStop(0, 'rgba(59,130,246,0.15)')
      grad.addColorStop(0.5, an || isActive ? 'rgba(99,102,241,0.95)' : 'rgba(99,102,241,0.45)')
      grad.addColorStop(1, 'rgba(59,130,246,0.15)')
      ctx.fillStyle = grad

      const bw = w / BARS
      for (let i = 0; i < BARS; i++) {
        const h = Math.max(1.5, heights[i])
        const x = i * bw + bw * 0.25
        ctx.beginPath()
        ctx.roundRect(x, mid - h / 2, bw * 0.5, h, 2)
        ctx.fill()
      }
      raf = requestAnimationFrame(draw)
    }
    raf = requestAnimationFrame(draw)
    return () => {
      cancelAnimationFrame(raf)
      window.removeEventListener('resize', resize)
    }
  }, [height])

  return <canvas ref={ref} style={{ width: '100%', height, display: 'block' }} />
}
