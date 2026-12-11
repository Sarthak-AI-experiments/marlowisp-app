import { useEffect, useRef, useState } from 'react'
import { getAudioCtx } from '../audio/ctx.js'

/**
 * Aria narrates the story — one clip per scene (public/voice/sceneN.mp3),
 * played through the Web Audio API so every start, stop, jump and mute rides
 * a sample-accurate gain ramp. No pops, no zipper noise.
 *
 * All clips are pre-fetched and decoded up front; the AudioContext unlocks on
 * the first user gesture and the current scene's line starts immediately.
 */
const SCENE_COUNT = 9
const FADE_IN = 0.15
const FADE_OUT = 0.25

export default function useNarration(scene, enabled, { onStarted, onEnded } = {}) {
  const buffersRef = useRef(new Map())
  const currentRef = useRef(null) // { source, gain, stopped }
  const sceneRef = useRef(scene)
  const enabledRef = useRef(enabled)
  const unlockedRef = useRef(false)
  const [muted, setMuted] = useState(false)
  const mutedRef = useRef(false)
  const cbRef = useRef({ onStarted, onEnded })
  sceneRef.current = scene
  enabledRef.current = enabled
  mutedRef.current = muted
  cbRef.current = { onStarted, onEnded }

  // decode all clips up front — playback is then instant and gapless
  useEffect(() => {
    const ctx = getAudioCtx()
    if (!ctx) return
    for (let n = 0; n < SCENE_COUNT; n++) {
      fetch(`/voice/scene${n}.mp3`)
        .then((r) => (r.ok ? r.arrayBuffer() : Promise.reject()))
        .then((buf) => ctx.decodeAudioData(buf))
        .then((decoded) => buffersRef.current.set(n, decoded))
        .catch(() => { /* missing clip → that scene simply stays silent */ })
    }
  }, [])

  const stopCurrent = (fade = FADE_OUT) => {
    const cur = currentRef.current
    if (!cur) return
    cur.stopped = true
    currentRef.current = null
    const ctx = getAudioCtx()
    const t = ctx.currentTime
    cur.gain.gain.cancelScheduledValues(t)
    cur.gain.gain.setTargetAtTime(0, t, fade / 3)
    try { cur.source.stop(t + fade) } catch { /* already stopped */ }
  }

  const playScene = (n) => {
    if (mutedRef.current || !enabledRef.current) return
    const ctx = getAudioCtx()
    if (!ctx) return
    if (ctx.state === 'suspended') {
      // resume() is async — play once it actually finishes waking
      ctx.resume().then(() => {
        if (ctx.state === 'running' && sceneRef.current === n) playScene(n)
      }).catch(() => {})
      return
    }
    unlockedRef.current = true
    stopCurrent()
    const buf = buffersRef.current.get(n)
    if (!buf) {
      // not decoded yet — retry briefly so early scenes still speak
      setTimeout(() => { if (sceneRef.current === n) playScene(n) }, 250)
      return
    }
    const source = ctx.createBufferSource()
    source.buffer = buf
    const gain = ctx.createGain()
    const t = ctx.currentTime
    gain.gain.setValueAtTime(0.0001, t)
    gain.gain.linearRampToValueAtTime(1, t + FADE_IN)
    source.connect(gain)
    gain.connect(ctx.destination)
    const entry = { source, gain, stopped: false }
    currentRef.current = entry
    source.onended = () => {
      if (!entry.stopped) cbRef.current.onEnded?.(n)
    }
    source.start()
    window.__ariaLastPlayed = n // diagnosability
    cbRef.current.onStarted?.(n)
  }

  useEffect(() => {
    playScene(scene)
    return () => stopCurrent()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [scene, enabled])

  // whenever the context wakes (even from a resume() that resolved late, e.g.
  // a wheel-first visitor), speak the current line if nothing is playing
  useEffect(() => {
    const ctx = getAudioCtx()
    if (!ctx) return
    const onState = () => {
      if (ctx.state === 'running' && !currentRef.current && !mutedRef.current && enabledRef.current) {
        playScene(sceneRef.current)
      }
    }
    ctx.addEventListener('statechange', onState)
    return () => ctx.removeEventListener('statechange', onState)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  // any natural interaction unlocks audio + speaks the current line — no button needed
  useEffect(() => {
    const unlock = () => {
      if (unlockedRef.current || mutedRef.current) return
      playScene(sceneRef.current)
    }
    const evs = ['pointerdown', 'pointermove', 'mousemove', 'keydown', 'wheel', 'touchstart', 'scroll']
    evs.forEach((e) => window.addEventListener(e, unlock, { passive: true }))
    return () => evs.forEach((e) => window.removeEventListener(e, unlock))
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  const toggleMuted = () => {
    setMuted((m) => {
      const next = !m
      if (next) stopCurrent()
      else { mutedRef.current = false; playScene(sceneRef.current) }
      return next
    })
  }

  const stop = () => stopCurrent(0.5)

  return { muted, toggleMuted, stop }
}
