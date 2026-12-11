import { useEffect, useRef, useState } from 'react'
import { io } from 'socket.io-client'
import { API_URL, getCalls, getHealth } from '../api.js'
import AvailabilityPanel from './AvailabilityPanel.jsx'
import CallLog from './CallLog.jsx'
import CallStage from './CallStage.jsx'
import ContactModal from './ContactModal.jsx'

export default function CommandCenter({ onReplayIntro, onReverify }) {
  const [contactOpen, setContactOpen] = useState(false)
  const [calls, setCalls] = useState([])
  const [activeCall, setActiveCall] = useState(null)
  const [transcript, setTranscript] = useState([])
  const [health, setHealth] = useState(null)
  const [justBooked, setJustBooked] = useState(false)
  const [lastResult, setLastResult] = useState(null)
  const [slotsVersion, setSlotsVersion] = useState(0) // bump → schedule panel re-fetches live slots
  const bookedTimer = useRef(null)

  // single append path for SDK + socket lines. The transcriber emits utterances
  // in fragments ("Hi." / "May I speak with Sarthak?"), so consecutive lines from
  // the same speaker merge into one block; exact repeats are dropped.
  const appendTranscript = (line) => {
    if (!line?.text) return
    setTranscript((prev) => {
      const last = prev[prev.length - 1]
      if (last && last.role === line.role) {
        if (last.text === line.text || last.text.endsWith(line.text)) return prev
        return [...prev.slice(0, -1), { ...last, text: `${last.text} ${line.text}` }]
      }
      return [...prev.slice(-60), line]
    })
  }

  useEffect(() => {
    getHealth().then(setHealth).catch(() => setHealth(null))
    getCalls().then((d) => setCalls(d.calls)).catch(() => {})

    const socket = io(API_URL || window.location.origin)
    socket.on('call_update', (payload) => {
      if (payload.status === 'ended') {
        setActiveCall(null)
      } else {
        setActiveCall((prev) => ({ ...prev, ...payload }))
        if (['queued', 'ringing'].includes(payload.status)) {
          setTranscript([])
          setLastResult(null)
        }
      }
    })
    socket.on('transcript_line', appendTranscript)
    socket.on('appointment_booked', () => {
      setJustBooked(true)
      setSlotsVersion((v) => v + 1)
      clearTimeout(bookedTimer.current)
      bookedTimer.current = setTimeout(() => setJustBooked(false), 3000)
    })
    socket.on('call_logged', (call) => {
      setCalls((prev) => [call, ...prev])
      setLastResult(call)
      setSlotsVersion((v) => v + 1)
    })
    return () => {
      socket.disconnect()
      clearTimeout(bookedTimer.current)
    }
  }, [])

  return (
    <div className="center">
      <header className="topbar topbar-center">
        <img className="brand-logo" src="/logo.png" alt="Acme Voice"
             onClick={onReplayIntro} title="Replay intro" />
        <button className="story-contact topbar-contact" onClick={() => setContactOpen(true)}>
          Build mine
        </button>
      </header>

      <CallStage
        health={health}
        activeCall={activeCall}
        transcript={transcript}
        justBooked={justBooked}
        lastResult={lastResult}
        onDismissResult={() => setLastResult(null)}
        onCallStarted={setActiveCall}
        onLocalTranscript={appendTranscript}
        onConversationStart={() => { setTranscript([]); setLastResult(null) }}
        onReverify={onReverify}
      />

      <div className="grid-bottom">
        <AvailabilityPanel refreshKey={slotsVersion} />
        <CallLog calls={calls} latestId={lastResult?.id} />
      </div>

      <ContactModal open={contactOpen} onClose={() => setContactOpen(false)} />
    </div>
  )
}
