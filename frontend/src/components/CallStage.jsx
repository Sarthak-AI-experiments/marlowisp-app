import { useEffect, useRef, useState } from 'react'
import { loadSession, triggerCall } from '../api.js'
import useVapiWeb from '../hooks/useVapiWeb.js'
import Notice from './Notice.jsx'
import Orb from './Orb.jsx'
import Waveform from './Waveform.jsx'

const SCENARIOS = [
  { id: 'recall', label: 'Recall' },
  { id: 'no-show', label: 'No-Show' },
  { id: 'confirmation', label: 'Confirmation' },
]

const RESULT_COPY = {
  booked: { tone: 'ok', icon: '✓', title: 'Appointment scheduled' },
  confirmed: { tone: 'ok', icon: '✓', title: 'Appointment confirmed' },
  callback: { tone: 'warn', icon: '↺', title: 'Callback requested' },
  declined: { tone: 'warn', icon: '—', title: 'Patient declined' },
  no_answer: { tone: 'warn', icon: '✕', title: 'No answer' },
  completed: { tone: 'ok', icon: '✓', title: 'Call completed' },
}

/** The hero: Aria's orb, voice waveform, pre-call setup, talk + phone actions, live transcript. */
export default function CallStage({ health, activeCall, transcript, justBooked, lastResult,
                                    onDismissResult, onCallStarted, onLocalTranscript, onConversationStart,
                                    onReverify }) {
  const verified = Boolean(loadSession())
  const web = useVapiWeb({
    onTranscript: onLocalTranscript,
  })
  const [patientName, setPatientName] = useState('')
  const [phone, setPhone] = useState('')
  const [scenario, setScenario] = useState('recall')
  const [busy, setBusy] = useState(false)
  const [notice, setNotice] = useState(null)   // { message, status, kind, retryAfter }
  const [callsLeft, setCallsLeft] = useState(null)
  const [elapsed, setElapsed] = useState(0)
  const [showJoin, setShowJoin] = useState(false)
  const consoleRef = useRef(null)

  const phoneCalling = Boolean(activeCall)
  const webActive = web.status === 'active'
  const webConnecting = web.status === 'connecting'
  const calling = phoneCalling || webActive
  const ready = patientName.trim().length > 0
  const orbState = justBooked ? 'success' : calling || webConnecting ? 'calling' : 'idle'

  useEffect(() => {
    if (!calling) { setElapsed(0); return }
    const timer = setInterval(() => setElapsed((s) => s + 1), 1000)
    return () => clearInterval(timer)
  }, [calling])

  useEffect(() => {
    consoleRef.current?.scrollTo({ top: consoleRef.current.scrollHeight, behavior: 'smooth' })
  }, [transcript])

  // if connecting stalls (common on mobile networks), offer a manual re-trigger
  useEffect(() => {
    if (!webConnecting) { setShowJoin(false); return }
    const t = setTimeout(() => setShowJoin(true), 5000)
    return () => clearTimeout(t)
  }, [webConnecting])

  const launchPhone = async (e) => {
    e.preventDefault()
    setBusy(true)
    setNotice(null)
    try {
      const result = await triggerCall({ phone, patientName, practiceName: '', scenario, session: loadSession() })
      onCallStarted({ callId: result.callId, status: 'queued', patientName, phone, scenario })
      if (typeof result.callsRemaining === 'number') setCallsLeft(result.callsRemaining)
    } catch (err) {
      setNotice({ message: err.message, status: err.status, kind: err.kind, retryAfter: err.retryAfter })
    } finally {
      setBusy(false)
    }
  }

  const startWebTalk = () => {
    setNotice(null)
    onConversationStart?.()
    // the hook exchanges the session token for config + the freshest practice name
    web.start({
      practiceName: health?.practiceName || 'Bright Smile Dental',
      patientName: patientName.trim(),
      scenario,
    })
  }

  const mmss = `${String(Math.floor(elapsed / 60)).padStart(2, '0')}:${String(elapsed % 60).padStart(2, '0')}`

  return (
    <section className="hero">
      <div className="stage-left">
      <div className="hero-orb">
        <Orb state={orbState} levelRef={webActive ? web.volumeRef : null} size={300} />
        {(calling || webConnecting) && (
          <div className="hero-call-meta">
            <span className="hero-status">
              {webConnecting ? 'connecting' : webActive ? 'live conversation' : activeCall.status}
            </span>
            <span className="hero-patient">{webActive || webConnecting ? patientName || 'Aria' : activeCall.patientName}</span>
            {calling && <span className="hero-timer">{mmss}</span>}
          </div>
        )}
      </div>

      {!calling && !webConnecting && (
        <p className="hero-tagline">Aria books your patients. You just listen.</p>
      )}

      <div className="hero-wave">
        <Waveform active={calling} height={52} />
      </div>

      <div className="hero-controls">
        {webConnecting ? (
          <div className="controls-state" key="connecting">
            <button className="btn btn-talk btn-loading" disabled>
              <span className="spinner" />
              Connecting to Aria…
            </button>
            {showJoin && (
              <button className="btn btn-join" onClick={startWebTalk}>
                Taking a while? Tap to join the call
              </button>
            )}
          </div>
        ) : webActive ? (
          <div className="controls-state" key="active">
            <button className="btn btn-end" onClick={web.stop}>
              <span className="live-dot" />
              End conversation
            </button>
          </div>
        ) : phoneCalling ? (
          <div className="controls-state" key="phone">
            <div className="phone-live">
              <span className="spinner spinner-blue" />
              {activeCall.patientName ? `Calling ${activeCall.patientName}'s phone…` : 'Call in progress…'}
            </div>
          </div>
        ) : (
          <div className="controls-state" key="idle">
            {/* Everything Aria needs, captured before the call */}
            <div className="setup-row">
              <input
                className="setup-name"
                placeholder="Patient name"
                value={patientName}
                onChange={(e) => setPatientName(e.target.value)}
              />
              <div className="scenario-row">
                {SCENARIOS.map((s) => (
                  <button type="button" key={s.id}
                          className={`scenario-pill ${scenario === s.id ? 'active' : ''}`}
                          onClick={() => setScenario(s.id)}>
                    {s.label}
                  </button>
                ))}
              </div>
            </div>

            <button className="btn btn-talk" onClick={startWebTalk}
                    disabled={!ready || !verified}
                    title={ready ? 'Start a live voice conversation in the browser' : 'Enter the patient name first'}>
              <svg viewBox="0 0 24 24" width="17" height="17" fill="currentColor">
                <path d="M12 14a3 3 0 0 0 3-3V5a3 3 0 0 0-6 0v6a3 3 0 0 0 3 3zm5-3a5 5 0 0 1-10 0H5a7 7 0 0 0 6 6.92V21h2v-3.08A7 7 0 0 0 19 11h-2z"/>
              </svg>
              {ready ? 'Talk to Aria' : 'Enter a name to talk to Aria'}
            </button>

            <Notice notice={web.notice} onAction={onReverify} onDismiss={web.clearNotice} />

            <div className="stage-divider"><span>or call a real phone</span></div>

            <form onSubmit={launchPhone} className="phone-row">
              <input placeholder="+1 phone number" value={phone}
                     onChange={(e) => setPhone(e.target.value)} required />
              <button className="btn btn-call" disabled={busy || !ready}>
                {busy && <span className="spinner" />}
                {busy ? 'Dialing…' : 'Call their phone'}
              </button>
            </form>

            <Notice notice={notice} onAction={onReverify} onDismiss={() => setNotice(null)} />
            {callsLeft != null && callsLeft <= 3 && !notice && (
              <p className="calls-left">
                {callsLeft === 0
                  ? 'No calls left today. Aria resets tomorrow.'
                  : `${callsLeft} call${callsLeft === 1 ? '' : 's'} left today.`}
              </p>
            )}
          </div>
        )}
      </div>
      </div>

      <div className="stage-right">
      <h2 className="conv-title">Live conversation</h2>
      {lastResult && !calling && (() => {
        const copy = RESULT_COPY[lastResult.outcome] || RESULT_COPY.completed
        const mins = Math.floor((lastResult.durationSeconds || 0) / 60)
        const secs = (lastResult.durationSeconds || 0) % 60
        return (
          <div className={`call-result ${copy.tone}`}>
            <div className="call-result-icon">{copy.icon}</div>
            <div className="call-result-body">
              <div className="call-result-title">{copy.title}</div>
              <div className="call-result-sub">{lastResult.summary || `Call with ${lastResult.patientName} ended.`}</div>
              <div className="call-result-meta">
                {lastResult.patientName} · {mins}m {secs}s · saved to call history
                {lastResult.recordingUrl && (
                  <> · <a href={lastResult.recordingUrl} target="_blank" rel="noreferrer">recording</a></>
                )}
              </div>
            </div>
            <button className="call-result-x" onClick={onDismissResult} title="Dismiss">×</button>
          </div>
        )
      })()}

      {transcript.length > 0 ? (
        <div className="transcript" ref={consoleRef}>
          {transcript.map((line, i) => (
            <div key={i} className={`tr-line tr-${line.role} ${i === transcript.length - 1 ? 'tr-latest' : ''}`}>
              <span className="tr-who">{line.role === 'aria' ? 'Aria' : 'Patient'}</span>
              <span className="tr-text">{line.text}</span>
            </div>
          ))}
        </div>
      ) : (
        <div className="conv-empty">
          <span className="conv-empty-dot" />
          <p>Every word appears here live, as Aria speaks.</p>
          <small>Start a conversation or call a patient to see it in action.</small>
        </div>
      )}
      </div>
    </section>
  )
}
