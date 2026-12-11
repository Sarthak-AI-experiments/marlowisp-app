import { useEffect, useRef, useState } from 'react'
import { getAudioCtx } from '../../audio/ctx.js'

const FALLBACK_CHAR_MS = 34   // used only if a line's clip can't load
const LINE_GAP_MS = 420

/**
 * Scene 3 — the scripted demo call, now VOICED: each line plays a pre-rendered
 * ElevenLabs clip (Aria = Sarah voice, patient = a distinct voice) through the
 * shared Web Audio context, and the typewriter is paced to the clip's real
 * duration so the words appear as they're spoken. Falls back to silent typing
 * if audio is muted or a clip is missing. Fills the calendar green on booking.
 *
 * `muted` mirrors the story's mute toggle so the call respects it.
 */
export default function ReplayCall({ replay, muted = false, onDone }) {
  const [lines, setLines] = useState([])
  const [typing, setTyping] = useState('')
  const [typingRole, setTypingRole] = useState('aria')
  const [booked, setBooked] = useState(false)
  const consoleRef = useRef(null)
  const buffersRef = useRef(new Map())

  // pre-decode the five line clips
  useEffect(() => {
    const ctx = getAudioCtx()
    if (!ctx) return
    replay.lines.forEach((_, i) => {
      fetch(`/voice/replay/line${i}.mp3`)
        .then((r) => (r.ok ? r.arrayBuffer() : Promise.reject()))
        .then((b) => ctx.decodeAudioData(b))
        .then((buf) => buffersRef.current.set(i, buf))
        .catch(() => { /* line stays silent, types at fallback speed */ })
    })
  }, [replay])

  useEffect(() => {
    let cancelled = false
    const timers = []
    let src = null
    const t = (fn, ms) => { const id = setTimeout(fn, ms); timers.push(id); return id }

    const typeLine = (line, durationMs, after) => {
      setTypingRole(line.role)
      const total = line.text.length
      const charMs = Math.max(12, durationMs / Math.max(1, total))
      let pos = 0
      const tick = () => {
        if (cancelled) return
        pos += 1
        setTyping(line.text.slice(0, pos))
        if (pos < total) t(tick, charMs)
        else { setLines((p) => [...p, line]); setTyping(''); after() }
      }
      tick()
    }

    const playLine = (idx) => {
      if (cancelled) return
      if (idx >= replay.lines.length) {
        setBooked(true)
        t(() => onDone?.(), 2000)
        return
      }
      const line = replay.lines[idx]
      const next = () => t(() => playLine(idx + 1), LINE_GAP_MS)
      const ctx = getAudioCtx()
      const buf = buffersRef.current.get(idx)

      if (!muted && ctx && buf && ctx.state === 'running') {
        // speak the clip; type synced to its real length
        const gain = ctx.createGain()
        gain.gain.value = 1
        src = ctx.createBufferSource()
        src.buffer = buf
        src.connect(gain); gain.connect(ctx.destination)
        src.start()
        typeLine(line, buf.duration * 1000, next)
      } else {
        typeLine(line, line.text.length * FALLBACK_CHAR_MS, next)
      }
    }

    t(() => playLine(0), 500)
    return () => { cancelled = true; timers.forEach(clearTimeout); try { src && src.stop() } catch { /* already stopped */ } }
  }, [replay, muted])

  useEffect(() => {
    consoleRef.current?.scrollTo({ top: consoleRef.current.scrollHeight, behavior: 'smooth' })
  }, [lines, typing])

  return (
    <div className="replay">
      <div className="replay-card">
        <div className="replay-head">
          <span className="replay-avatar">{(replay.patientName || 'P')[0]}</span>
          <div>
            <strong>{replay.patientName}</strong>
            <small>recall outreach</small>
          </div>
          <span className="replay-live">● REC</span>
        </div>
        <div className="replay-lines" ref={consoleRef}>
          {lines.map((l, i) => (
            <div key={i} className={`tr-line tr-${l.role}`}>
              <span className="tr-who">{l.role === 'aria' ? 'Aria' : 'Patient'}</span>
              <span className="tr-text">{l.text}</span>
            </div>
          ))}
          {typing && (
            <div className={`tr-line tr-${typingRole}`}>
              <span className="tr-who">{typingRole === 'aria' ? 'Aria' : 'Patient'}</span>
              <span className="tr-text">{typing}<span className="replay-caret">▋</span></span>
            </div>
          )}
        </div>
      </div>

      <div className={`replay-calendar ${booked ? 'booked' : ''}`}>
        <span className="replay-cal-icon">{booked ? '✓' : '·'}</span>
        <div>
          <strong>{replay.bookedSlot}</strong>
          <small>{booked ? 'Booked. Synced. Done.' : 'waiting…'}</small>
        </div>
      </div>
    </div>
  )
}
