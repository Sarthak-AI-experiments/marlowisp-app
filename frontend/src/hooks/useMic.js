import { useCallback, useRef, useState } from 'react'

/** Live microphone capture → Web Audio analyser the orb and waveform render from. */
export default function useMic() {
  const [active, setActive] = useState(false)
  const [analyser, setAnalyser] = useState(null)
  const ctxRef = useRef(null)
  const streamRef = useRef(null)

  const start = useCallback(async () => {
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true })
      const ctx = new (window.AudioContext || window.webkitAudioContext)()
      const source = ctx.createMediaStreamSource(stream)
      const node = ctx.createAnalyser()
      node.fftSize = 512
      node.smoothingTimeConstant = 0.75
      source.connect(node)
      ctxRef.current = ctx
      streamRef.current = stream
      setAnalyser(node)
      setActive(true)
    } catch {
      setActive(false)
    }
  }, [])

  const stop = useCallback(() => {
    streamRef.current?.getTracks().forEach((t) => t.stop())
    ctxRef.current?.close()
    streamRef.current = null
    ctxRef.current = null
    setAnalyser(null)
    setActive(false)
  }, [])

  return { active, analyser, start, stop }
}
