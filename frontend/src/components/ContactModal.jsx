import { useEffect, useState } from 'react'
import { AnimatePresence, motion } from 'framer-motion'
import { submitContact } from '../api.js'

const EASE = [0.16, 1, 0.3, 1]

/**
 * Apple-style contact modal: frosted backdrop, a card that springs in, submits
 * to our own /contact (stored + emailed to the team). Closes on backdrop click,
 * the × , or Escape. Lands on a clean success state.
 */
export default function ContactModal({ open, onClose }) {
  const [form, setForm] = useState({ name: '', email: '', company: '', message: '' })
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [done, setDone] = useState(false)

  useEffect(() => {
    if (!open) return
    const onKey = (e) => { if (e.key === 'Escape') onClose() }
    window.addEventListener('keydown', onKey)
    document.body.style.overflow = 'hidden'
    return () => { window.removeEventListener('keydown', onKey); document.body.style.overflow = '' }
  }, [open, onClose])

  // reset shortly after close so reopening is fresh
  useEffect(() => {
    if (open) return
    const t = setTimeout(() => { setDone(false); setError(''); setForm({ name: '', email: '', company: '', message: '' }) }, 400)
    return () => clearTimeout(t)
  }, [open])

  const set = (k) => (e) => setForm((f) => ({ ...f, [k]: e.target.value }))

  const submit = async (e) => {
    e.preventDefault()
    setBusy(true); setError('')
    try {
      await submitContact(form)
      setDone(true)
    } catch (err) {
      setError(err.message || 'Something went wrong. Please try again.')
    } finally {
      setBusy(false)
    }
  }

  const ready = form.name.trim() && /^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(form.email.trim())

  return (
    <AnimatePresence>
      {open && (
        <motion.div className="cm-backdrop"
          initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }}
          transition={{ duration: 0.25 }} onClick={onClose}>
          <motion.div className="cm-card" onClick={(e) => e.stopPropagation()}
            initial={{ opacity: 0, y: 24, scale: 0.96 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, y: 16, scale: 0.97 }}
            transition={{ duration: 0.4, ease: EASE }}>
            <button className="cm-x" onClick={onClose} aria-label="Close">×</button>

            {done ? (
              <motion.div className="cm-done"
                initial={{ opacity: 0 }} animate={{ opacity: 1 }} transition={{ duration: 0.4 }}>
                <motion.div className="cm-done-ring"
                  initial={{ scale: 0.6, opacity: 0 }} animate={{ scale: 1, opacity: 1 }}
                  transition={{ type: 'spring', stiffness: 260, damping: 18, delay: 0.05 }}>
                  <svg viewBox="0 0 52 52" width="52" height="52" aria-hidden>
                    <motion.path d="M15 27 l8 8 l15 -17" fill="none" stroke="#fff" strokeWidth="3.4"
                      strokeLinecap="round" strokeLinejoin="round"
                      initial={{ pathLength: 0 }} animate={{ pathLength: 1 }}
                      transition={{ duration: 0.4, ease: EASE, delay: 0.25 }} />
                  </svg>
                </motion.div>
                <h3>You're on the list</h3>
                <p>Thanks. Our team will reach out about building your agent.</p>
                <button className="btn btn-enter" onClick={onClose}>Done</button>
              </motion.div>
            ) : (
              <>
                <h3 className="cm-title">Let's build yours.</h3>
                <p className="cm-sub">Tell us about your practice or business — we'll design an agent like Aria for you.</p>
                <form className="cm-form" onSubmit={submit}>
                  <div className="cm-row">
                    <input placeholder="Your name" value={form.name} onChange={set('name')} autoFocus />
                    <input placeholder="Work email" type="email" value={form.email} onChange={set('email')} />
                  </div>
                  <input placeholder="Company / practice (optional)" value={form.company} onChange={set('company')} />
                  <textarea placeholder="What would you want your agent to do?" rows={3}
                            value={form.message} onChange={set('message')} />
                  {error && <p className="error">{error}</p>}
                  <button className="btn btn-enter" type="submit" disabled={busy || !ready}>
                    {busy ? 'Sending…' : 'Send'}
                  </button>
                </form>
              </>
            )}
          </motion.div>
        </motion.div>
      )}
    </AnimatePresence>
  )
}
