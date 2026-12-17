export type SpeechLocale = 'te-IN' | 'hi-IN' | 'en-IN'

export class SpeechPlaybackCoordinator {
  private activeStop: (() => void) | null = null

  start(stop: () => void) {
    this.stop()
    this.activeStop = stop
  }

  stop() {
    const stop = this.activeStop
    this.activeStop = null
    stop?.()
  }

  clear(stop: () => void) {
    if (this.activeStop === stop) this.activeStop = null
  }
}

export function detectSpeechLocale(text: string): SpeechLocale | null {
  const telugu = (text.match(/[\u0C00-\u0C7F]/gu) ?? []).length
  const devanagari = (text.match(/[\u0900-\u097F]/gu) ?? []).length
  const latin = (text.match(/[A-Za-z]/gu) ?? []).length
  const scripts = [
    { count: telugu, locale: 'te-IN' as const },
    { count: devanagari, locale: 'hi-IN' as const },
    { count: latin, locale: 'en-IN' as const },
  ].sort((left, right) => right.count - left.count)
  const recognized = telugu + devanagari + latin
  if (!recognized || scripts[0].count / recognized < 0.6 || scripts[0].count === scripts[1].count) return null
  return scripts[0].locale
}

export function selectSpeechVoice(voices: readonly SpeechSynthesisVoice[], locale: SpeechLocale): SpeechSynthesisVoice | null {
  const prefix = locale.slice(0, 2).toLowerCase()
  const matching = voices.filter((voice) => voice.lang.toLowerCase().startsWith(`${prefix}-`))
  if (!matching.length) return null
  return matching.find((voice) => voice.lang.toLowerCase() === locale.toLowerCase()) ?? matching[0]
}
