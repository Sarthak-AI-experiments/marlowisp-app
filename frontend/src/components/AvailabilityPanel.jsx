import { useEffect, useState } from 'react'
import {
  blockSlot, createAvailability, deleteAvailability,
  getAvailabilities, getBlockedCount, getSlots, unblockAllSlots,
} from '../api.js'

const DAYS = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday']
const SHORT = (d) => d.slice(0, 3)

/** refreshKey: bump from outside (e.g. a booking landed) to re-fetch the live slot list. */
export default function AvailabilityPanel({ refreshKey = 0 }) {
  const [beginTime, setBeginTime] = useState('09:00')
  const [endTime, setEndTime] = useState('17:00')
  const [days, setDays] = useState(['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday'])
  const [saved, setSaved] = useState([])        // [{ day, beginTime, endTime }]
  const [nextSlots, setNextSlots] = useState([])
  const [blockedCount, setBlockedCount] = useState(0)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')

  const refresh = () => {
    getAvailabilities().then((d) => setSaved(d.availabilities)).catch(() => {})
    getSlots(40).then((d) => setNextSlots(d.slots)).catch(() => {})
    getBlockedCount().then((d) => setBlockedCount(d.blockedCount)).catch(() => {})
  }
  useEffect(refresh, [refreshKey])

  const toggleDay = (day) =>
    setDays((prev) => (prev.includes(day) ? prev.filter((d) => d !== day) : [...prev, day]))

  const valid = days.length > 0 && beginTime < endTime

  const submit = async (e) => {
    e.preventDefault()
    if (!valid) { setError(beginTime < endTime ? 'Pick at least one day.' : 'Close time must be after open time.'); return }
    setBusy(true); setError('')
    try {
      await createAvailability({ beginTime, endTime, daysOfWeek: days })
      refresh()
    } catch (err) { setError(err.message) } finally { setBusy(false) }
  }

  const removeDay = async (day) => {
    setSaved((prev) => prev.filter((a) => a.day !== day)) // optimistic
    try { await deleteAvailability(day) } finally { refresh() }
  }

  const removeSlot = async (startTime) => {
    setNextSlots((prev) => prev.filter((s) => s.startTime !== startTime))
    try { await blockSlot(startTime) } finally { refresh() }
  }

  const restoreSlots = async () => { try { await unblockAllSlots() } finally { refresh() } }

  return (
    <section className="panel panel-availability">
      <h2>Schedule</h2>
      <p className="panel-sub">Set the hours you're open — Aria books patients inside them.</p>

      <form onSubmit={submit}>
        <div className="row">
          <label>Open<input type="time" value={beginTime} onChange={(e) => setBeginTime(e.target.value)} /></label>
          <label>Close<input type="time" value={endTime} onChange={(e) => setEndTime(e.target.value)} /></label>
        </div>
        <p className="field-hint">Apply these hours to:</p>
        <div className="day-grid">
          {DAYS.map((day) => (
            <button type="button" key={day}
                    className={`day-pill ${days.includes(day) ? 'active' : ''}`}
                    onClick={() => toggleDay(day)}>
              {SHORT(day)}
            </button>
          ))}
        </div>
        <button className="btn btn-ghost" disabled={busy || !valid}>
          {busy ? 'Saving…' : 'Set open hours'}
        </button>
        {error && <p className="error">{error}</p>}
      </form>

      {saved.length > 0 && (
        <div className="hours-chips">
          {saved.map((a) => (
            <span className="hours-chip" key={a.day}>
              <strong>{SHORT(a.day)}</strong> {a.beginTime}–{a.endTime}
              <button className="hours-chip-x" onClick={() => removeDay(a.day)} title={`Close ${a.day}`}>×</button>
            </span>
          ))}
        </div>
      )}

      {(nextSlots.length > 0 || blockedCount > 0) && (
        <>
          <div className="slots-head">
            <h3 className="panel-h3">Next open slots</h3>
            {blockedCount > 0 && (
              <button className="slots-restore" onClick={restoreSlots}>restore {blockedCount} removed</button>
            )}
          </div>
          <ul className="slot-list soft-scroll">
            {nextSlots.map((s) => (
              <li key={s.startTime}>
                <span>{s.slot}</span>
                <button className="slot-x" onClick={() => removeSlot(s.startTime)}
                        title="Remove this slot. Aria won't offer it">×</button>
              </li>
            ))}
            {nextSlots.length === 0 && <p className="empty">No open slots yet — set your hours above.</p>}
          </ul>
        </>
      )}
    </section>
  )
}
