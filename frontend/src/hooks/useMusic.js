import { useEffect, useRef } from 'react'
import { getAudioCtx } from '../audio/ctx.js'

/**
 * Background score for the story — Apple-ad style.
 * Loops public/music/story.mp3 through a Web Audio gain node: sample-accurate
 * DUCKING under Aria's narration, swells between lines, clean fade-out on the
 * handoff. If the file doesn't exist, everything quietly no-ops.
 */
const BASE_VOL = 0.24  // bed level (+3.5 dB over the original 0.16)
const DUCK_VOL = 0.075 // under narration — same relative duck depth

export default function useMusic(enabled) {
  const audioRef = useRef(null)
  const gainRef = useRef(null)
  const availableRef = useRef(true)
  const unlockedRef = useRef(false)
  const mutedRef = useRef(false)
  const enabledRef = useRef(enabled)
  enabledRef.current = enabled

  const rampTo = (target, seconds = 0.7) => {
    const ctx = getAudioCtx()
    const gain = gainRef.current
    if (!ctx || !gain) return
    const t = ctx.currentTime
    gain.gain.cancelScheduledValues(t)
    gain.gain.setValueAtTime(gain.gain.value, t)  // anchor at current level
    if (target <= 0.0001) {
      // setTargetAtTime only APPROACHES its target, so it never truly silences —
      // a linear ramp to a hard zero is what actually stops the music on mute
      gain.gain.linearRampToValueAtTime(0.0001, t + seconds)
      gain.gain.setValueAtTime(0, t + seconds + 0.01)
    } else {
      gain.gain.setTargetAtTime(target, t, seconds / 3)
    }
  }

  const start = () => {
    if (!enabledRef.current || mutedRef.current || !availableRef.current) return
    const ctx = getAudioCtx()
    if (!ctx) return
    if (ctx.state === 'suspended') {
      // resume() is async — start once the context is actually awake
      ctx.resume().then(() => { if (ctx.state === 'running') start() }).catch(() => {})
      return
    }
    let audio = audioRef.current
    if (!audio) {
      audio = new Audio('/music/story.mp3')
      audio.loop = true
      audio.crossOrigin = 'anonymous'
      audio.onerror = () => { availableRef.current = false }
      audioRef.current = audio
      const source = ctx.createMediaElementSource(audio)
      const gain = ctx.createGain()
      gain.gain.value = 0
      source.connect(gain)
      gain.connect(ctx.destination)
      gainRef.current = gain
      window.__ariaMusic = { el: audio, gain } // diagnosability
    }
    audio.play().then(() => {
      unlockedRef.current = true
      rampTo(BASE_VOL, 1.6)
    }).catch((e) => { window.__ariaMusicErr = String(e) /* pre-gesture — unlock retries */ })
  }

  // any natural interaction starts the score — no special button to hunt for
  useEffect(() => {
    const unlock = () => { if (!unlockedRef.current) start() }
    const evs = ['pointerdown', 'pointermove', 'mousemove', 'keydown', 'wheel', 'touchstart', 'scroll']
    evs.forEach((e) => window.addEventListener(e, unlock, { passive: true }))
    return () => {
      evs.forEach((e) => window.removeEventListener(e, unlock))
      audioRef.current?.pause()
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  return {
    duck: () => rampTo(DUCK_VOL, 0.35),
    unduck: () => { if (!mutedRef.current && audioRef.current?.paused) start(); else rampTo(BASE_VOL, 1.0) },
    fadeOut: () => {
      rampTo(0, 1.3)
      // pause once silent so it can't quietly resume on a later unduck
      setTimeout(() => audioRef.current?.pause(), 1400)
    },
    setMuted: (m) => {
      mutedRef.current = m
      if (m) {
        // graceful fade-out, then actually PAUSE the element so no audio keeps
        // flowing at residual gain (the old ramp-only mute left it whispering)
        rampTo(0, 1.3)
        setTimeout(() => { if (mutedRef.current) audioRef.current?.pause() }, 1400)
      } else {
        start()  // re-plays + swells the gain back to BASE_VOL
      }
    },
  }
}
