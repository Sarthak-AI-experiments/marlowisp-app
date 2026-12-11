import { useEffect, useRef, useState } from 'react'
import Vapi from '@vapi-ai/web'
import { getVapiSession, loadSession } from '../api.js'
import { micPreflight } from './micPreflight.js'

/**
 * In-browser voice conversation with Aria — Vapi Web SDK over WebRTC.
 * No phone needed: the visitor's mic goes to Aria, her voice plays back,
 * volumeRef tracks her speech level each frame (drives the orb), and final
 * transcript lines stream through onTranscript.
 */
export default function useVapiWeb({ onTranscript, onCallEnd }) {
  const vapiRef = useRef(null)
  const volumeRef = useRef(0)
  const statusRef = useRef('idle')
  const [status, setStatus] = useState('idle') // idle | connecting | active
  const [notice, setNotice] = useState(null)   // { message, kind, retryAfter, status }
  const cbRef = useRef({ onTranscript, onCallEnd })
  cbRef.current = { onTranscript, onCallEnd }
  const setError = (message, extra = {}) => setNotice(message ? { message, ...extra } : null)

  const moveTo = (s) => {
    statusRef.current = s
    setStatus(s)
  }

  useEffect(() => () => vapiRef.current?.stop(), [])

  const start = async (variableValues = {}) => {
    setError('')
    moveTo('connecting')

    // exchange the verified-email session for the Vapi web config + quota check.
    // (the public key is no longer handed out freely; this gates the web path.)
    const token = loadSession()
    if (!token) {
      setError('Please verify your email first to talk to Aria.')
      moveTo('idle')
      return
    }
    let vapiToken, assistantId, overrides
    try {
      const cfg = await getVapiSession(token, variableValues.scenario, variableValues.patientName)
      vapiToken = cfg.vapiToken  // origin-locked, short-lived JWT (not the raw public key)
      assistantId = cfg.vapiAssistantId
      overrides = cfg.assistantOverrides  // per-scenario first message + system prompt
    } catch (e) {
      setError(e.message || 'Your session expired — verify your email again.',
               { status: e.status, kind: e.kind, retryAfter: e.retryAfter })
      moveTo('idle')
      return
    }

    // pre-flight: pick the real built-in mic (not a Teams/Zoom virtual default)
    // and confirm it's actually delivering sound before we dial.
    const mic = await micPreflight()
    if (!mic.ok) {
      setError(mic.reason)
      moveTo('idle')
      return
    }

    try {
      const vapi = new Vapi(vapiToken)
      vapiRef.current = vapi
      vapi.on('call-start', () => {
        setError('')
        moveTo('active')
      })
      vapi.on('call-end', () => {
        moveTo('idle')
        volumeRef.current = 0
        setError('')
        cbRef.current.onCallEnd?.()
      })
      vapi.on('volume-level', (v) => { volumeRef.current = v })
      vapi.on('message', (m) => {
        if (m.type === 'transcript' && m.transcriptType === 'final') {
          cbRef.current.onTranscript?.({
            role: m.role === 'assistant' ? 'aria' : 'patient',
            text: m.transcript,
          })
        }
      })
      vapi.on('error', (e) => {
        const msg = String(e?.error?.msg || e?.errorMsg || e?.message || '')
        // The SDK emits an error when the room closes after a normal hang-up —
        // that's not a failure, and neither is anything after the call is over.
        const benign = /meeting (has )?ended|eject|ended due to/i.test(msg)
        if (!benign && statusRef.current !== 'idle') {
          setError(msg || 'Could not reach Aria — check the connection and try again')
        }
        moveTo('idle')
        volumeRef.current = 0
      })
      // Mobile: the preflight already opened the mic with the live user gesture
      // and handed us the stream — keep it open just past start() so Vapi adopts
      // the granted permission instead of re-prompting (which mobile won't do
      // outside a gesture). Desktop: prime the chosen real device by exact id so
      // the SDK grabs it instead of a hijacked default.
      if (mic.stream) {
        setTimeout(() => mic.stream.getTracks().forEach((t) => t.stop()), 1500)
      } else if (mic.deviceId) {
        try {
          const primed = await navigator.mediaDevices.getUserMedia({
            audio: { deviceId: { exact: mic.deviceId } },
          })
          primed.getTracks().forEach((t) => t.stop())
        } catch { /* fall back to system default capture */ }
      }
      // overrides carry the per-scenario first message + system prompt; fall back
      // to plain variableValues if the backend didn't send them
      await vapi.start(assistantId, overrides || { variableValues })
    } catch (e) {
      moveTo('idle')
      setError(e?.message || 'Could not start the conversation')
    }
  }

  const stop = () => vapiRef.current?.stop()

  return { status, notice, clearNotice: () => setNotice(null), volumeRef, start, stop }
}
