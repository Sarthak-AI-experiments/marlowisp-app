import { useState } from 'react'

const OUTCOME_COLORS = {
  booked: 'tag-green',
  confirmed: 'tag-green',
  callback: 'tag-amber',
  declined: 'tag-red',
  no_answer: 'tag-grey',
  completed: 'tag-grey',
}

export default function CallLog({ calls, latestId }) {
  const [expanded, setExpanded] = useState(null)

  return (
    <section className="panel panel-log">
      <h2>Call History</h2>
      <div className="log-scroll soft-scroll">
      <table>
        <thead>
          <tr>
            <th>Time</th><th>Patient</th><th>Phone</th><th>Scenario</th>
            <th>Outcome</th><th>Duration</th><th>Summary</th>
          </tr>
        </thead>
        <tbody>
          {calls.map((c) => (
            <tr key={c.id} className={c.id === latestId ? 'row-new' : ''}
                onClick={() => setExpanded(expanded === c.id ? null : c.id)}>
              <td>{new Date(c.timestamp).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}</td>
              <td className="td-strong">{c.patientName}</td>
              <td>{c.phone}</td>
              <td>{c.scenario}</td>
              <td><span className={`tag ${OUTCOME_COLORS[c.outcome] || 'tag-grey'}`}>{c.outcome.replace('_', ' ')}</span></td>
              <td>{c.durationSeconds ? `${Math.floor(c.durationSeconds / 60)}m ${c.durationSeconds % 60}s` : '—'}</td>
              <td className="summary-cell">
                {expanded === c.id ? c.summary : `${(c.summary || '').slice(0, 64)}${(c.summary || '').length > 64 ? '…' : ''}`}
                {c.recordingUrl && (
                  <a href={c.recordingUrl} target="_blank" rel="noreferrer" onClick={(e) => e.stopPropagation()}> ▶ recording</a>
                )}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
      </div>
    </section>
  )
}
