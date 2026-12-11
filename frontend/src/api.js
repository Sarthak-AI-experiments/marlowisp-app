import { getDeviceId } from './deviceId.js'

// dev talks to the local backend; production builds are same-origin behind nginx
export const API_URL = import.meta.env.VITE_API_URL ?? (import.meta.env.DEV ? 'http://localhost:3000' : '')

async function request(path, options = {}) {
  const resp = await fetch(`${API_URL}${path}`, {
    headers: { 'Content-Type': 'application/json' },
    ...options,
  })
  const data = await resp.json().catch(() => ({}))
  if (!resp.ok) {
    // detail is a string for simple errors, or { message, retryAfter, kind } for limits
    const d = data.detail
    const obj = d && typeof d === 'object' ? d : {}
    const err = new Error(obj.message || (typeof d === 'string' ? d : `Request failed (${resp.status})`))
    err.status = resp.status        // 400 input · 401 re-verify · 429 rate-limited · 502 upstream
    err.retryAfter = obj.retryAfter // seconds, for cooldowns
    err.kind = obj.kind             // 'daily' for hard caps
    throw err
  }
  return data
}

export const getHealth = () => request('/health')
export const getCalls = () => request('/calls')
export const getAppointments = () => request('/appointments')
export const getStats = () => request('/stats')
export const getAvailabilities = () => request('/admin/slots')
export const getSlots = (limit = 5) => request(`/slots?limit=${limit}`)
export const createAvailability = (body) =>
  request('/admin/slots', { method: 'POST', body: JSON.stringify(body) })
export const deleteAvailability = (id) =>
  request(`/admin/slots/${id}`, { method: 'DELETE' })
export const triggerCall = async (body) =>
  request('/call', { method: 'POST', body: JSON.stringify({ ...body, deviceId: await getDeviceId() }) })
export const blockSlot = (startTime) =>
  request('/admin/blocked-slots', { method: 'POST', body: JSON.stringify({ startTime }) })
export const unblockAllSlots = () =>
  request('/admin/blocked-slots', { method: 'DELETE' })
export const getBlockedCount = () => request('/blocked-count')
export const submitContact = (body) =>
  request('/contact', { method: 'POST', body: JSON.stringify(body) })
export const getIntroData = () => request('/intro-data')
export const savePracticeName = (practiceName) =>
  request('/admin/practice-name', { method: 'POST', body: JSON.stringify({ practiceName }) })

// ── email verification + web-call session (deviceId caps demo farming) ──
export const requestCode = async (email, practiceName) =>
  request('/verify/request', { method: 'POST', body: JSON.stringify({ email, practiceName, deviceId: await getDeviceId() }) })
export const confirmCode = (email, code) =>
  request('/verify/confirm', { method: 'POST', body: JSON.stringify({ email, code }) })
export const getVapiSession = async (session, scenario, patientName) =>
  request('/session/vapi', { method: 'POST', body: JSON.stringify({ session, scenario, patientName, deviceId: await getDeviceId() }) })

// session token persists for the browser tab so the dashboard can place calls
export const saveSession = (token) => { try { sessionStorage.setItem('aria_session', token) } catch {} }
export const loadSession = () => { try { return sessionStorage.getItem('aria_session') || '' } catch { return '' } }
