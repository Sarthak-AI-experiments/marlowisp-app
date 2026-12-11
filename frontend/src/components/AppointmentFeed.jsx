export default function AppointmentFeed({ appointments }) {
  return (
    <section className="panel panel-feed">
      <h2>Booked by Aria</h2>
      <p className="panel-sub">Appointments land here the second the patient says yes.</p>
      {appointments.length === 0 && <p className="empty">Waiting for the first booking…</p>}
      <ul className="feed-list">
        {appointments.map((a) => (
          <li key={a.id} className="feed-item">
            <div className="feed-icon">✓</div>
            <div className="feed-body">
              <strong>{a.patientName}</strong>
              <p>{a.slot}</p>
              <small>
                {new Date(a.bookedAt).toLocaleString([], { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' })}
                <span className={`tag ${a.status === 'synced' ? 'tag-green' : 'tag-blue'}`}>{a.status}</span>
              </small>
            </div>
            <span className="feed-value">+$350</span>
          </li>
        ))}
      </ul>
    </section>
  )
}
