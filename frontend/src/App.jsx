import { useState } from 'react'
import { saveSession } from './api.js'
import CommandCenter from './components/CommandCenter.jsx'
import Intro from './components/Intro.jsx'
import ParticleField from './components/ParticleField.jsx'

export default function App() {
  const [view, setView] = useState('intro')

  // session died (expired/invalid) → drop it and send them back to re-verify
  const reverify = () => {
    saveSession('')
    try { sessionStorage.removeItem('aria_session') } catch { /* ignore */ }
    setView('intro')
  }

  return (
    <>
      <ParticleField />
      {view === 'intro'
        ? <Intro onEnter={() => setView('center')} />
        : <CommandCenter onReplayIntro={() => setView('intro')} onReverify={reverify} />}
    </>
  )
}
