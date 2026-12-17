import assert from 'node:assert/strict'
import { test } from 'node:test'
import { detectSpeechLocale, selectSpeechVoice, SpeechPlaybackCoordinator } from '../../src/speech.ts'

const voice = (lang) => ({ lang, name: lang })

test('response script maps to required speech locale', () => {
  assert.equal(detectSpeechLocale('మీ సందేశం సిద్ధంగా ఉంది'), 'te-IN')
  assert.equal(detectSpeechLocale('आपका संदेश तैयार है'), 'hi-IN')
  assert.equal(detectSpeechLocale('Your message is ready'), 'en-IN')
  assert.equal(detectSpeechLocale('తెలుగు और हिंदी'), null)
  assert.equal(detectSpeechLocale('Please say తెలుగు again.'), 'en-IN')
  assert.equal(detectSpeechLocale('12345'), null)
})

test('voice selection prefers the requested regional voice and never falls back across languages', () => {
  const voices = [voice('en-US'), voice('hi-IN'), voice('te-IN'), voice('en-IN')]
  assert.equal(selectSpeechVoice(voices, 'te-IN'), voices[2])
  assert.equal(selectSpeechVoice(voices, 'hi-IN'), voices[1])
  assert.equal(selectSpeechVoice(voices, 'en-IN'), voices[3])
  assert.equal(selectSpeechVoice([voice('hi-IN'), voice('en-IN')], 'te-IN'), null)
  assert.equal(selectSpeechVoice([], 'hi-IN'), null)
})

test('starting playback stops the previous response and stop control clears current playback', () => {
  const playback = new SpeechPlaybackCoordinator()
  const stopped = []
  const firstStop = () => stopped.push('first')
  const secondStop = () => stopped.push('second')
  playback.start(firstStop)
  playback.start(secondStop)
  assert.deepEqual(stopped, ['first'])
  playback.stop()
  assert.deepEqual(stopped, ['first', 'second'])
  playback.stop()
  assert.deepEqual(stopped, ['first', 'second'])
})

test('completion from an older response cannot clear the newer active playback', () => {
  const playback = new SpeechPlaybackCoordinator()
  const stopped = []
  const firstStop = () => stopped.push('first')
  const secondStop = () => stopped.push('second')
  playback.start(firstStop)
  playback.start(secondStop)
  playback.clear(firstStop)
  playback.stop()
  assert.deepEqual(stopped, ['first', 'second'])
})
