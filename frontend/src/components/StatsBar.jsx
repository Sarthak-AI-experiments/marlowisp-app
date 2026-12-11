import { useEffect, useRef, useState } from 'react'

function useCountUp(value, duration = 1200) {
  const [display, setDisplay] = useState(value)
  const fromRef = useRef(value)
  useEffect(() => {
    const from = fromRef.current
    if (from === value) return
    const start = performance.now()
    let raf
    const tick = (now) => {
      const t = Math.min(1, (now - start) / duration)
      const eased = 1 - Math.pow(1 - t, 3)
      setDisplay(Math.round(from + (value - from) * eased))
      if (t < 1) raf = requestAnimationFrame(tick)
      else fromRef.current = value
    }
    raf = requestAnimationFrame(tick)
    return () => cancelAnimationFrame(raf)
  }, [value, duration])
  return display
}

function Stat({ label, value, prefix = '', suffix = '', accent, floater }) {
  const display = useCountUp(value)
  const [pulse, setPulse] = useState(false)
  const prev = useRef(value)
  useEffect(() => {
    if (value > prev.current) {
      setPulse(true)
      const t = setTimeout(() => setPulse(false), 1400)
      prev.current = value
      return () => clearTimeout(t)
    }
    prev.current = value
  }, [value])

  return (
    <div className={`stat ${pulse ? 'stat-pulse' : ''}`} style={{ '--stat-accent': accent }}>
      <span className="stat-value">
        {prefix}{display.toLocaleString()}{suffix}
      </span>
      <span className="stat-label">{label}</span>
      {pulse && floater && <span className="stat-floater">{floater}</span>}
    </div>
  )
}

export default function StatsBar({ stats }) {
  return (
    <div className="stats-bar">
      <Stat label="Appointments recovered" value={stats.appointmentsRecovered} accent="#34D399" floater="+1" />
      <Stat label="Revenue recovered" value={stats.revenueRecovered} prefix="$" accent="#3B82F6" floater="+$350" />
      <Stat label="Calls made" value={stats.totalCalls} accent="#6366F1" />
      <Stat label="Success rate" value={stats.successRate} suffix="%" accent="#A855F7" />
    </div>
  )
}
