import { useEffect, useState } from 'react'

/**
 * Typed feedback banner — one component, three moods, on-theme:
 *   • cooldown (429 + retryAfter) → amber, live countdown, self-clears
 *   • re-verify (401)             → neutral, an action button
 *   • daily cap (429 + kind:daily)→ quiet final state, no retry
 *   • plain error                 → red
 *
 * Props: notice = { message, status, kind, retryAfter }, onAction, actionLabel, onDismiss
 */
export default function Notice({ notice, onAction, actionLabel, onDismiss }) {
  const [left, setLeft] = useState(notice?.retryAfter || 0)

  useEffect(() => {
    setLeft(notice?.retryAfter || 0)
    if (!notice?.retryAfter) return
    const t = setInterval(() => setLeft((s) => (s <= 1 ? 0 : s - 1)), 1000)
    return () => clearInterval(t)
  }, [notice])

  if (!notice) return null

  const daily = notice.kind === 'daily'
  const cooldown = notice.status === 429 && notice.retryAfter && !daily
  const reverify = notice.status === 401
  const tone = daily ? 'final' : cooldown ? 'wait' : reverify ? 'action' : 'err'
  const icon = { final: '○', wait: '◴', action: '↻', err: '!' }[tone]

  return (
    <div className={`notice notice-${tone}`}>
      <span className="notice-icon">{icon}</span>
      <span className="notice-msg">
        {notice.message}
        {cooldown && left > 0 && <span className="notice-count"> · {left}s</span>}
      </span>
      {reverify && onAction && (
        <button className="notice-action" onClick={onAction}>{actionLabel || 'Verify again'}</button>
      )}
      {onDismiss && !reverify && <button className="notice-x" onClick={onDismiss}>×</button>}
    </div>
  )
}
