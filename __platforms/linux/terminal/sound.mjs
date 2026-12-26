/**
 * Plays 0.3 s of nothing and answers with how far it got, in seconds. The volume
 * stays up: at zero Chromium uses a pretend output, which never stalls.
 */
export const PROBE = `(async () => {
  const size = 26460, wav = new DataView(new ArrayBuffer(44 + size))
  const word = (at, text) => [...text].forEach((c, i) => wav.setUint8(at + i, c.charCodeAt(0)))
  word(0, 'RIFF'); wav.setUint32(4, 36 + size, true); word(8, 'WAVEfmt '); wav.setUint32(16, 16, true)
  wav.setUint16(20, 1, true); wav.setUint16(22, 1, true); wav.setUint32(24, 44100, true)
  wav.setUint32(28, 88200, true); wav.setUint16(32, 2, true); wav.setUint16(34, 16, true)
  word(36, 'data'); wav.setUint32(40, size, true)
  const url = URL.createObjectURL(new Blob([wav], { type: 'audio/wav' }))
  const audio = new Audio(url)
  audio.play().catch(() => {})
  // An output that was asleep needs a moment.
  for (let waited = 0; waited < 3000 && audio.currentTime <= 0.05; waited += 100) await new Promise(done => setTimeout(done, 100))
  const at = audio.currentTime
  audio.pause()
  URL.revokeObjectURL(url)
  return at
})()`

export const judge = at => ({ state: at > 0.05 ? 'ok' : 'stalled' })
