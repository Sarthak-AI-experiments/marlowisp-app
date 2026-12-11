import { useEffect, useReducer, useRef, useState } from 'react'
import { AnimatePresence, motion } from 'framer-motion'
import { confirmCode, getIntroData, requestCode, savePracticeName, saveSession } from '../api.js'
import useMusic from '../hooks/useMusic.js'
import useNarration from '../hooks/useNarration.js'
import ContactModal from './ContactModal.jsx'
import Orb from './Orb.jsx'
import Waveform from './Waveform.jsx'
import ReplayCall from './intro/ReplayCall.jsx'

/**
 * The story — a film that yields to you.
 * Scenes auto-play; moving the cursor pauses, stillness resumes. Aria's orb
 * never unmounts: one living character travels and rescales between scenes.
 *
 * 0 silence · 1 awakening · 2 conversation · 3 the call · 4 the scale · 5 the proof · 6 the invitation
 */
// fallback pacing, used only when the narration can't speak (muted / pre-gesture);
// otherwise Aria's voice IS the clock — a scene moves on when she finishes its line
// 0 silence · 1 meet · 2 conversation · 3 call · 4 scale · 5 proof · 6 trust · 7 build-mine · 8 invitation
const AUTO_MS = [4600, 4800, 7400, null, 8200, 8200, 7000, 6600, null]
const VOICE_PAD_MS = 450
const LAST_SCENE = 8
const IDLE_RESUME_MS = 4200

const TYPE_TEXT = "Glad you stopped in. Your patients are out there. Want to see how I call them back?"

// where Aria lives in each scene: fractions of the viewport + scale + mood
const ORB_BASE = 400
const ORB_STOPS = [
  { fx: 0.5, fy: 0.34, scale: 0.2, state: 'idle', hidden: true }, // silence — she isn't here yet
  { fx: 0.5, fy: 0.34, scale: 0.85, state: 'calling' }, // awakening — centre stage
  { fx: 0.73, fy: 0.52, scale: 1.0, state: 'idle' },    // conversation — at your side
  { fx: 0.5, fy: 0.14, scale: 0.34, state: 'calling' }, // the call — on the line
  { fx: 0.5, fy: 0.15, scale: 0.38, state: 'calling' }, // the scale — above the constellation copy
  { fx: 0.5, fy: 0.1, scale: 0.22, state: 'idle' },     // the proof — watching from above
  { fx: 0.5, fy: 0.13, scale: 0.3, state: 'idle' },     // trust — small, above the cards
  { fx: 0.5, fy: 0.2, scale: 0.5, state: 'success' },   // build-mine — warm, confident
  { fx: 0.5, fy: 0.26, scale: 0.55, state: 'idle' },    // the invitation — leaning in
]

// On phones the 400px orb box is huge relative to the screen, so it floats too
// large and low. Pull it up and shrink it per-scene; centre the conversation orb.
const ORB_STOPS_MOBILE = {
  2: { fx: 0.5, fy: 0.2, scale: 0.5 },   // conversation — centred header, not at the side
  3: { fx: 0.5, fy: 0.13, scale: 0.26 }, // the call — small badge above the card
  4: { fx: 0.5, fy: 0.13, scale: 0.3 },
  5: { fx: 0.5, fy: 0.1, scale: 0.2 },
  6: { fx: 0.5, fy: 0.11, scale: 0.24 },  // trust
  7: { fx: 0.5, fy: 0.18, scale: 0.4 },   // build-mine
  8: { fx: 0.5, fy: 0.2, scale: 0.42 },   // invitation
}

// Apple-feel: only transform + opacity (compositor-only — no blur, no paint),
// ease-out-expo curves, short distances, tight stagger.
const EASE_OUT = [0.16, 1, 0.3, 1]
const sceneVariants = {
  initial: { opacity: 0 },
  enter: {
    opacity: 1,
    transition: { duration: 0.18, staggerChildren: 0.045, delayChildren: 0.02 },
  },
  exit: {
    opacity: 0, y: -10,
    transition: { duration: 0.14, ease: 'easeIn' },
  },
}
const item = {
  initial: { opacity: 0, y: 16, scale: 0.99 },
  enter: {
    opacity: 1, y: 0, scale: 1,
    transition: { duration: 0.5, ease: EASE_OUT },
  },
}

function useTypewriter(text, speed = 24, startDelay = 250) {
  const [displayed, setDisplayed] = useState('')
  const [done, setDone] = useState(false)
  useEffect(() => {
    setDisplayed('')
    setDone(false)
    let i = 0
    let interval
    const t = setTimeout(() => {
      interval = setInterval(() => {
        i += 1
        setDisplayed(text.slice(0, i))
        if (i >= text.length) {
          clearInterval(interval)
          setDone(true)
        }
      }, speed)
    }, startDelay)
    return () => { clearTimeout(t); clearInterval(interval) }
  }, [text, speed, startDelay])
  return { displayed, done }
}

function useCountUp(target, active, duration = 1100) {
  const [value, setValue] = useState(0)
  useEffect(() => {
    if (!active) return
    let raf
    const start = performance.now()
    const tick = (now) => {
      const t = Math.min(1, (now - start) / duration)
      setValue(Math.round(target * (1 - Math.pow(1 - t, 3))))
      if (t < 1) raf = requestAnimationFrame(tick)
    }
    raf = requestAnimationFrame(tick)
    return () => cancelAnimationFrame(raf)
  }, [target, active, duration])
  return value
}

function Conversation({ onPill, onEnter }) {
  const { displayed, done } = useTypewriter(TYPE_TEXT)
  const pill = (label, scene) => (
    <button className="story-pill" onClick={() => onPill(scene)}>{label}</button>
  )
  return (
    <div className="story-hero">
      <div className="story-hero-copy">
        <motion.p className="story-blur-label" variants={item}>
          Hey there, meet Aria,<br />
          Acme's adaptive voice agent for dental practices
        </motion.p>
        <motion.p className="story-type" variants={item}>
          {displayed}
          {!done && <span className="story-cursor" />}
        </motion.p>
        <motion.div className="story-pills in" variants={item}>
          {pill('Watch a real call', 3)}
          {pill('One call becomes hundreds', 4)}
          {pill('The numbers', 5)}
          {pill('Set up my practice', 6)}
          <button className="story-pill story-pill-outline" onClick={onEnter}>
            Talk to me live, open the Command Center
            <svg viewBox="0 0 24 24" width="12" height="12" fill="none" stroke="currentColor" strokeWidth="2.4">
              <path d="M7 17L17 7M9 7h8v8" />
            </svg>
          </button>
        </motion.div>
      </div>
      <div className="story-hero-orb" />
    </div>
  )
}

function Proof({ active }) {
  const noShows = useCountUp(45, active)
  const revenue = useCountUp(50, active)
  const weeks = useCountUp(6, active, 1000)
  const cells = [
    [`${noShows}%`, 'fewer no-shows', 'Every missed visit gets a warm call the same day, so most patients simply rebook.'],
    [`$${revenue}K+`, 'recovered per year', 'An average practice leaves six figures on the recall list. Aria works through it nightly.'],
    [`${weeks}`, 'weeks to go live', 'No new software to learn. Aria books straight into the schedule you already run.'],
  ]
  return (
    <div className="proof">
      {cells.map(([num, label, copy]) => (
        <motion.div className="proof-item" key={label} variants={item}>
          <span className="proof-num">{num}</span>
          <span className="proof-label">{label}</span>
          <p>{copy}</p>
        </motion.div>
      ))}
    </div>
  )
}

function ScaleCounters({ stats }) {
  const recovered = useCountUp(stats.appointmentsRecovered, true, 1500)
  const revenue = useCountUp(stats.revenueRecovered, true, 1500)
  return (
    <div className="scale-counters">
      <span><strong>{recovered}</strong> appointments recovered</span>
      <span><strong>${revenue.toLocaleString()}</strong> back on the books</span>
    </div>
  )
}

// ?clean=1 → hide the nav controls (mute, Contact, CTA) and scene dots for a
// chrome-free screen recording; the story still auto-plays normally.
const CLEAN = typeof window !== 'undefined' && new URLSearchParams(window.location.search).has('clean')

export default function Intro({ onEnter }) {
  const [scene, setScene] = useState(0)
  // Apple-ad opening: 'brand' (powered-by card) → 'moving' (logo glides to nav) → 'film'
  const [phase, setPhase] = useState('brand')
  const [paused, setPaused] = useState(false)
  const [data, setData] = useState(null)
  const [practice, setPractice] = useState('')
  const [leaving, setLeaving] = useState(false)
  // invite flow: 'practice' → 'email' → 'code'
  const [step, setStep] = useState('practice')
  const [email, setEmail] = useState('')
  const [code, setCode] = useState('')
  const [authBusy, setAuthBusy] = useState(false)
  const [authError, setAuthError] = useState('')
  const [resendIn, setResendIn] = useState(0)
  const [contactOpen, setContactOpen] = useState(false)
  const [, bumpResize] = useReducer((x) => x + 1, 0)
  const sceneRef = useRef(0)
  const pausedRef = useRef(false)
  const pendingAdvance = useRef(null)
  const idleTimer = useRef(null)
  const lastMouse = useRef({ x: null, y: null })
  const wheelAccum = useRef(0)
  const wheelLock = useRef(0)
  sceneRef.current = scene
  pausedRef.current = paused
  const voiceStartedRef = useRef(false)
  const music = useMusic(!leaving)
  // scene 3 (the call replay) voices itself line-by-line, so the per-scene
  // narration clip is suppressed there to avoid two voices talking at once
  const narration = useNarration(scene, !leaving && phase === 'film' && scene !== 3, {
    onStarted: (n) => {
      if (n === sceneRef.current) voiceStartedRef.current = true
      music.duck() // the score steps back while Aria speaks
    },
    onEnded: (n) => {
      music.unduck()
      // the line is finished — this scene's moment is over (replay + invite own their endings)
      if (n !== sceneRef.current || n === 3 || n === LAST_SCENE) return
      setTimeout(() => {
        if (sceneRef.current !== n) return
        if (pausedRef.current) pendingAdvance.current = n + 1
        else go(n + 1)
      }, VOICE_PAD_MS)
    },
  })

  // the call scene voices itself, so duck the music bed under it (the per-line
  // narration ducking doesn't fire here); restore when the scene changes.
  // On the final invitation scene (practice-name entry) the score fades out — the
  // story's told, and the moment hands over to the visitor.
  useEffect(() => {
    if (scene === LAST_SCENE) music.fadeOut()
    else if (scene === 3) music.duck()
    else music.unduck()
  }, [scene, music])

  useEffect(() => {
    getIntroData().then(setData).catch(() => setData(null))
    window.addEventListener('resize', bumpResize)
    // brand card holds, logo travels to the nav, then the film begins
    const t1 = setTimeout(() => setPhase('moving'), 2100)
    const t2 = setTimeout(() => setPhase('film'), 2950)
    return () => {
      window.removeEventListener('resize', bumpResize)
      clearTimeout(t1); clearTimeout(t2)
    }
  }, [])

  // resend cooldown countdown
  useEffect(() => {
    if (resendIn <= 0) return
    const t = setInterval(() => setResendIn((s) => (s <= 1 ? 0 : s - 1)), 1000)
    return () => clearInterval(t)
  }, [resendIn])

  // moving the cursor hands control to the visitor; stillness resumes the film
  useEffect(() => {
    const onMove = (e) => {
      const { x, y } = lastMouse.current
      lastMouse.current = { x: e.clientX, y: e.clientY }
      if (x !== null && Math.abs(e.clientX - x) + Math.abs(e.clientY - y) < 3) return
      setPaused(true)
      clearTimeout(idleTimer.current)
      idleTimer.current = setTimeout(() => setPaused(false), IDLE_RESUME_MS)
    }
    window.addEventListener('mousemove', onMove)
    return () => {
      window.removeEventListener('mousemove', onMove)
      clearTimeout(idleTimer.current)
    }
  }, [])

  const go = (n) => {
    if (leaving) return
    setScene(Math.max(0, Math.min(LAST_SCENE, n)))
  }

  // fallback clock: fires only if Aria's voice never started for this scene
  useEffect(() => {
    voiceStartedRef.current = false
    const ms = AUTO_MS[scene]
    if (ms == null || leaving || phase !== 'film') return
    const t = setTimeout(() => {
      if (voiceStartedRef.current) return // the voice owns the pacing
      if (pausedRef.current) { pendingAdvance.current = scene + 1; return }
      go(scene + 1)
    }, ms)
    return () => clearTimeout(t)
  }, [scene, leaving, phase])

  // a scene that finished while paused advances the moment stillness returns
  useEffect(() => {
    if (!paused && pendingAdvance.current != null) {
      const n = pendingAdvance.current
      pendingAdvance.current = null
      go(n)
    }
  }, [paused])

  const replayDone = () => {
    if (pausedRef.current) pendingAdvance.current = 4
    else go(4)
  }

  useEffect(() => {
    const onWheel = (e) => {
      const now = Date.now()
      if (now < wheelLock.current) return
      wheelAccum.current += e.deltaY
      if (Math.abs(wheelAccum.current) > 90) {
        go(sceneRef.current + (wheelAccum.current > 0 ? 1 : -1))
        wheelAccum.current = 0
        wheelLock.current = now + 700
      }
    }
    const onKey = (e) => {
      if (e.target.tagName === 'INPUT') return
      if (['ArrowRight', 'ArrowDown', ' '].includes(e.key)) go(sceneRef.current + 1)
      if (['ArrowLeft', 'ArrowUp'].includes(e.key)) go(sceneRef.current - 1)
    }
    // touch swipe (mobile): up = next scene, down = previous — same lockout as
    // the wheel so one flick moves one scene. Detected during touchMOVE, not
    // touchend: once the browser claims a vertical gesture for scrolling it
    // fires touchcancel and touchend never arrives, but move events keep
    // flowing — so the swipe still registers. Swipes starting on interactive
    // or scrollable elements are left alone.
    let tY = 0, tX = 0, tValid = false, tFired = false
    const onTouchStart = (e) => {
      tValid = !e.target.closest?.('input, textarea, button, form, .replay-lines, .cm-card')
      tFired = false
      tY = e.touches[0].clientY
      tX = e.touches[0].clientX
    }
    const onTouchMove = (e) => {
      if (!tValid || tFired) return
      const now = Date.now()
      if (now < wheelLock.current) { tFired = true; return }
      const dy = e.touches[0].clientY - tY
      const dx = e.touches[0].clientX - tX
      if (Math.abs(dy) > 56 && Math.abs(dy) > Math.abs(dx) * 1.2) {
        tFired = true
        wheelLock.current = now + 700
        go(sceneRef.current + (dy < 0 ? 1 : -1))
      }
    }
    window.addEventListener('wheel', onWheel, { passive: true })
    window.addEventListener('keydown', onKey)
    window.addEventListener('touchstart', onTouchStart, { passive: true })
    window.addEventListener('touchmove', onTouchMove, { passive: true })
    return () => {
      window.removeEventListener('wheel', onWheel)
      window.removeEventListener('keydown', onKey)
      window.removeEventListener('touchstart', onTouchStart)
      window.removeEventListener('touchmove', onTouchMove)
    }
  }, [leaving])

  const enterCenter = () => {
    narration.stop()
    music.fadeOut()
    setLeaving(true)
    setTimeout(onEnter, 900)
  }

  // The ONLY way into the command center is the invite flow — enter practice
  // name + email + verify. The nav CTA and the "talk to me live" pill both route
  // here. We intentionally do NOT shortcut on an existing session: a leftover
  // token (e.g. from earlier testing) must not let anyone in without details.
  const requestEntry = () => {
    go(LAST_SCENE)
    setStep('practice')
  }

  // step 1 → 2: save practice name, move to email
  const submitPractice = async (e) => {
    e?.preventDefault()
    if (!practice.trim()) return
    try { await savePracticeName(practice.trim()) } catch { /* optional */ }
    setAuthError('')
    setStep('email')
  }

  // step 2 → 3: send the code (starts a 30s resend cooldown)
  const submitEmail = async (e) => {
    e?.preventDefault()
    if (resendIn > 0) return
    setAuthError('')
    setAuthBusy(true)
    try {
      await requestCode(email.trim(), practice.trim())
      setStep('code')
      setResendIn(30)
    } catch (err) {
      setAuthError(err.message)
    } finally {
      setAuthBusy(false)
    }
  }

  // step 3: confirm the code → store session → into the command center
  const submitCode = async (e) => {
    e?.preventDefault()
    setAuthError('')
    setAuthBusy(true)
    try {
      const { session } = await confirmCode(email.trim(), code.trim())
      saveSession(session)
      enterCenter()
    } catch (err) {
      setAuthError(err.message)
    } finally {
      setAuthBusy(false)
    }
  }

  const stats = data?.stats
  const isMobile = window.innerWidth <= 640
  const stop = (isMobile && ORB_STOPS_MOBILE[scene])
    ? { ...ORB_STOPS[scene], ...ORB_STOPS_MOBILE[scene] }
    : ORB_STOPS[scene]
  const orbX = window.innerWidth * stop.fx - ORB_BASE / 2
  const orbY = window.innerHeight * stop.fy - ORB_BASE / 2

  return (
    <div className={`intro ${leaving ? 'leaving' : ''} ${scene === 0 ? 'scene-silence' : ''}`}>
      {/* Aria herself — one continuous presence travelling through the story */}
      <motion.div
        className="aria-anchor"
        animate={{
          x: orbX, y: orbY,
          scale: leaving ? 0.4 : stop.hidden ? 0.2 : stop.scale,
          opacity: leaving || stop.hidden ? 0 : 1,
        }}
        transition={{ type: 'spring', stiffness: 200, damping: 28, mass: 0.7 }}
      >
        <Orb state={stop.state} size={ORB_BASE} />
      </motion.div>

      {/* Apple-ad opening — "powered by" + centered logo that glides to the nav */}
      {phase !== 'film' && (
        <div className="brand-card">
          <motion.p
            className="brand-powered"
            initial={{ opacity: 0, y: 10 }}
            animate={{ opacity: phase === 'brand' ? 1 : 0, y: phase === 'brand' ? 0 : -10 }}
            transition={{ duration: 0.5, ease: [0.16, 1, 0.3, 1] }}
          >
            powered by
          </motion.p>
          {phase === 'brand' && (
            <motion.img
              layoutId="aria-brand"
              className="brand-card-logo"
              src="/logo.png" alt="Acme Voice"
              initial={{ opacity: 0, scale: 0.94 }}
              animate={{ opacity: 1, scale: 1 }}
              transition={{ duration: 0.8, ease: [0.16, 1, 0.3, 1] }}
            />
          )}
        </div>
      )}

      <nav className="story-nav">
        <div className="story-nav-logo" onClick={() => go(0)}>
          {phase !== 'brand' && (
            <motion.img
              layoutId="aria-brand"
              src="/logo.png" alt="Acme Voice"
              transition={{ duration: 0.8, ease: [0.16, 1, 0.3, 1] }}
            />
          )}
        </div>
        <div className="story-nav-right" style={{ opacity: CLEAN ? 0 : phase === 'film' ? 1 : 0, transition: 'opacity 0.6s ease', pointerEvents: (CLEAN || phase !== 'film') ? 'none' : 'auto' }}>
          <button className="story-voice"
                  onClick={() => { const next = !narration.muted; narration.toggleMuted(); music.setMuted(next) }}
                  title={narration.muted ? 'Unmute the story' : 'Mute the story'}>
            {narration.muted ? (
              <svg viewBox="0 0 24 24" width="16" height="16" fill="currentColor">
                <path d="M3 10v4h4l5 4V6L7 10H3zm14.6 2l2.7-2.7-1.4-1.4-2.7 2.7-2.7-2.7-1.4 1.4 2.7 2.7-2.7 2.7 1.4 1.4 2.7-2.7 2.7 2.7 1.4-1.4-2.7-2.7z"/>
              </svg>
            ) : (
              <svg viewBox="0 0 24 24" width="16" height="16" fill="currentColor">
                <path d="M3 10v4h4l5 4V6L7 10H3zm13.5 2a3.5 3.5 0 0 0-2-3.15v6.3a3.5 3.5 0 0 0 2-3.15zm-2-7.5v2.06A5.5 5.5 0 0 1 18.5 12a5.5 5.5 0 0 1-4 5.44v2.06A7.5 7.5 0 0 0 20.5 12a7.5 7.5 0 0 0-6-7.5z"/>
              </svg>
            )}
          </button>
          <button className="story-contact" onClick={() => setContactOpen(true)}>Contact</button>
          <button className={`story-nav-cta ${scene === LAST_SCENE ? 'cta-hidden' : ''}`} onClick={requestEntry}>
            Enter the Command Center
          </button>
        </div>
      </nav>

      <div className="intro-dots" style={{ opacity: (CLEAN || phase !== 'film') ? 0 : 1, transition: 'opacity 0.6s ease', pointerEvents: (CLEAN || phase !== 'film') ? 'none' : 'auto' }}>
        <button className="dot-step" onClick={() => go(scene - 1)} disabled={scene === 0} aria-label="Previous scene">
          <svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round"><path d="M18 15l-6-6-6 6"/></svg>
        </button>
        {[0, 1, 2, 3, 4, 5, 6, 7, 8].map((i) => (
          <button key={i} className={`intro-dot ${i === scene ? 'on' : ''}`}
                  onClick={() => go(i)} aria-label={`Scene ${i + 1}`} />
        ))}
        <button className="dot-step" onClick={() => go(scene + 1)} disabled={scene === LAST_SCENE} aria-label="Next scene">
          <svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round"><path d="M6 9l6 6 6-6"/></svg>
        </button>
      </div>

      {phase === 'film' && (
      <AnimatePresence mode="wait">
        <motion.div className="intro-scene" key={scene}
                    variants={sceneVariants} initial="initial" animate="enter" exit="exit">
          {scene === 0 && (
            <div className="silence">
              <motion.div className="silence-line" variants={item}>
                <Waveform active={false} height={44} />
              </motion.div>
              <motion.h1 className="story-headline" variants={item}>
                Your patients are out there.<br />Who's calling them?
              </motion.h1>
              <motion.p className="story-headline-sub" variants={item}>
                Every empty chair is a patient nobody called.
              </motion.p>
            </div>
          )}

          {scene === 1 && (
            <div className="awaken">
              <motion.h1 className="awaken-title" variants={item}>Meet Aria.</motion.h1>
              <motion.p className="awaken-sub" variants={item}>She never sleeps. She never forgets a patient.</motion.p>
            </div>
          )}

          {scene === 2 && <Conversation onPill={go} onEnter={requestEntry} />}

          {scene === 3 && (
            <div className="scene-call">
              <motion.h2 className="scene-kicker" variants={item}>
                {data?.replay?.isReal ? 'A real call. Word for word.' : 'Watch a call happen.'}
              </motion.h2>
              <motion.div variants={item}>
                {data?.replay
                  ? <ReplayCall replay={data.replay} muted={narration.muted} onDone={replayDone} />
                  : <span className="spinner spinner-blue" />}
              </motion.div>
            </div>
          )}

          {scene === 4 && (
            <div className="scene-scale">
              <div className="scale-copy">
                <motion.h2 variants={item}>One call becomes hundreds.</motion.h2>
                <motion.p variants={item}>
                  Aria works the whole recall list. Every night, every no-show, every overdue patient.
                </motion.p>
                {stats && <motion.div variants={item}><ScaleCounters stats={stats} /></motion.div>}
              </div>
            </div>
          )}

          {scene === 5 && (
            <div className="scene-proof">
              <motion.h2 className="scene-kicker" variants={item}>Numbers that stop the scroll.</motion.h2>
              <Proof active />
            </div>
          )}

          {scene === 6 && (
            <div className="scene-trust">
              <motion.h2 className="scene-kicker" variants={item}>Built for real practices</motion.h2>
              <motion.div className="trust-grid" variants={item}>
                <div className="trust-card">
                  <p className="trust-quote">“It booked four hygiene visits the first night, while we were closed.”</p>
                  <span className="trust-by">Office manager · multi-location dental group</span>
                </div>
                <div className="trust-points">
                  <div><span className="trust-dot" /> Books straight into your existing schedule</div>
                  <div><span className="trust-dot" /> Recalls, no-shows, and confirmations, all handled</div>
                  <div><span className="trust-dot" /> Discloses it's an AI, hands off to your team anytime</div>
                  <div><span className="trust-dot" /> Live in weeks, not quarters</div>
                </div>
              </motion.div>
            </div>
          )}

          {scene === 7 && (
            <div className="scene-build">
              <motion.h2 className="invite-title" variants={item}>This is Aria. Yours could be next.</motion.h2>
              <motion.p className="build-sub" variants={item}>
                Acme builds custom AI voice agents for dental, and beyond. Aria is one we made.
              </motion.p>
              <motion.p className="build-sub build-sub-soft" variants={item}>
                Tell us what you'd want yours to do, and we'll build it.
              </motion.p>
            </div>
          )}

          {scene === 8 && (
            <div className="scene-invite">
              <motion.h2 className="invite-title" variants={item}>Now it's your turn.</motion.h2>

              {step === 'practice' && (
                <motion.form className="invite-form" onSubmit={submitPractice} variants={item}>
                  <input
                    autoFocus
                    placeholder="Tell me your practice name"
                    value={practice}
                    onChange={(e) => setPractice(e.target.value)}
                  />
                  <p className={`invite-reply ${practice.trim().length > 2 ? 'show' : ''}`}>
                    Great. Let's get <strong>{practice.trim() || 'your practice'}</strong> set up.
                  </p>
                  <button className="btn btn-enter" type="submit" disabled={!practice.trim()}>Continue</button>
                </motion.form>
              )}

              {step === 'email' && (
                <motion.form className="invite-form" onSubmit={submitEmail}
                             initial={{ opacity: 0, y: 12 }} animate={{ opacity: 1, y: 0 }}>
                  <p className="invite-reply show">Where should I send your access code, {practice.trim()}?</p>
                  <input
                    autoFocus type="email" placeholder="you@practice.com"
                    value={email} onChange={(e) => setEmail(e.target.value)}
                  />
                  {authError && <p className="error">{authError}</p>}
                  <button className="btn btn-enter" type="submit" disabled={authBusy || !email.trim()}>
                    {authBusy ? 'Sending…' : 'Send my code'}
                  </button>
                  <button type="button" className="invite-back" onClick={() => { setStep('practice'); setAuthError('') }}>← back</button>
                </motion.form>
              )}

              {step === 'code' && (
                <motion.form className="invite-form" onSubmit={submitCode}
                             initial={{ opacity: 0, y: 12 }} animate={{ opacity: 1, y: 0 }}>
                  <p className="invite-reply show">Enter the 6-digit code I just emailed to <strong>{email.trim()}</strong>.</p>
                  <input
                    autoFocus inputMode="numeric" maxLength={6} placeholder="••••••"
                    className="invite-code"
                    value={code} onChange={(e) => setCode(e.target.value.replace(/\D/g, ''))}
                  />
                  {authError && <p className="error">{authError}</p>}
                  <button className="btn btn-enter" type="submit" disabled={authBusy || code.length !== 6}>
                    {authBusy ? 'Verifying…' : `Open ${practice.trim()}'s Command Center`}
                  </button>
                  <button type="button" className="invite-back"
                          onClick={() => submitEmail()} disabled={authBusy || resendIn > 0}>
                    {resendIn > 0 ? `resend in ${resendIn}s` : 'resend code'}
                  </button>
                </motion.form>
              )}
            </div>
          )}
        </motion.div>
      </AnimatePresence>
      )}

      <ContactModal open={contactOpen} onClose={() => setContactOpen(false)} />
    </div>
  )
}
