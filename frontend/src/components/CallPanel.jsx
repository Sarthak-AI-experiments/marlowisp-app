import { useEffect, useState } from 'react'
import { triggerCall } from '../api.js'

const SCENARIOS = [
  { id: 'recall', label: 'Recall Outreach' },
  { id: 'no-show', label: 'No-Show Recovery' },
  { id: 'confirmation', label: 'Appointment Confirmation' },
]

export default function CallPanel({ activeCall, onCallStarted }) {
  const [patientName, setPatientName] = useState('')
  const [phone, setPhone] = useState('')
  const [practiceName, setPracticeName] = useState('')
  const [scenario, setScenario] = useState('recall')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [elapsed, setElapsed] = useState(0)

  useEffect(() => {
    if (!activeCall) {
      setElapsed(0)
      return
    }
    const timer = setInterval(() => setElapsed((s) => s + 1), 1000)
    return () => clearInterval(timer)
  }, [activeCall])

  const launch = async (e) => {
    e.preventDefault()
    setBusy(true)
    setError('')
    try {
      const result = await triggerCall({ phone, patientName, practiceName, scenario })
      onCallStarted({ callId: result.callId, status: 'queued', patientName, phone, scenario })
    } catch (err) {
      setError(err.message)
    } finally {
      setBusy(false)
    }
  }

  const mmss = `${String(Math.floor(elapsed / 60)).padStart(2, '0')}:${String(elapsed % 60).padStart(2, '0')}`

  return (
    <section className="panel panel-call">
      <h2>Active Call Monitor</h2>
      {activeCall ? (
        <div className="active-call">
          <div className="pulse-ring" />
          <p className="call-status">{activeCall.status}</p>
          <p className="call-patient">{activeCall.patientName}</p>
          <p className="call-meta">{activeCall.phone} · {activeCall.scenario}</p>
          <p className="call-timer">{mmss}</p>
        </div>
      ) : (
        <form onSubmit={launch} className="call-form">
          <input
            placeholder="Patient name"
            value={patientName}
            onChange={(e) => setPatientName(e.target.value)}
            required
          />
          <input
            placeholder="Phone number  e.g. +13105551234"
            value={phone}
            onChange={(e) => setPhone(e.target.value)}
            required
          />
          <input
            placeholder="Practice name (optional)"
            value={practiceName}
            onChange={(e) => setPracticeName(e.target.value)}
          />
          <div className="scenario-row">
            {SCENARIOS.map((s) => (
              <button
                type="button"
                key={s.id}
                className={`scenario-pill ${scenario === s.id ? 'active' : ''}`}
                onClick={() => setScenario(s.id)}
              >
                {s.label}
              </button>
            ))}
          </div>
          <button className="btn btn-primary" disabled={busy}>
            {busy ? 'Dialing…' : '📞 Call Now'}
          </button>
          {error && <p className="error">{error}</p>}
        </form>
      )}
    </section>
  )
}
