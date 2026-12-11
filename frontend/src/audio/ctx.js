// One shared AudioContext for the story (narration + music).
// Created lazily; stays 'suspended' until the first user gesture resumes it.
let ctx = null

export function getAudioCtx() {
  if (!ctx) {
    const AC = window.AudioContext || window.webkitAudioContext
    if (!AC) return null
    ctx = new AC()
    window.__ariaCtx = ctx // diagnosability: inspect audio state from devtools
  }
  return ctx
}
