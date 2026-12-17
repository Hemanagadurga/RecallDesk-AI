import { useEffect, useRef, useState, type FormEvent } from 'react'
import ReactMarkdown from 'react-markdown'
import './App.css'
import { detectSpeechLocale, selectSpeechVoice, SpeechPlaybackCoordinator } from './speech'
import { copyHandoffSummary } from './handoff'

type Customer = { id: string; name: string }
type Memory = { text: string; type: string }
type Retention = { saved: boolean; error?: string }
type Feedback = { outcome: 'solution_failed' | 'solution_worked'; saved: boolean; error?: string; saving?: boolean }
type Faq = { id: string; question: string; answer: string }
type ChatMessage = { id?: number; conversationId?: string; pendingId?: string; editedFromMessageId?: number; regenerated?: boolean; role: 'user' | 'assistant'; text: string; memories?: Memory[]; retention?: Retention; feedback?: Feedback }
const demoCustomers: Customer[] = [{ id: 'alice', name: 'Alice Morgan' }, { id: 'jordan', name: 'Jordan Lee' }, { id: 'sam', name: 'Sam Rivera' }]
const speechPlayback = new SpeechPlaybackCoordinator()

function SpeechControl({ text }: { text: string }) {
  const [speaking, setSpeaking] = useState(false)
  const [checkingVoice, setCheckingVoice] = useState(false)
  const [status, setStatus] = useState('')
  const stopRef = useRef<() => void>(() => {})

  function stop() { stopRef.current() }

  async function loadVoices(synthesis: SpeechSynthesis) {
    const voices = synthesis.getVoices()
    if (voices.length) return voices
    return new Promise<SpeechSynthesisVoice[]>((resolve) => {
      let finished = false
      const finish = () => {
        if (finished) return
        finished = true
        window.clearTimeout(timeout)
        synthesis.removeEventListener('voiceschanged', finish)
        resolve(synthesis.getVoices())
      }
      const timeout = window.setTimeout(finish, 1500)
      synthesis.addEventListener('voiceschanged', finish, { once: true })
    })
  }

  async function play() {
    setStatus('')
    if (!('speechSynthesis' in window) || typeof SpeechSynthesisUtterance === 'undefined') {
      setStatus('Speech playback is unavailable in this browser.')
      return
    }
    const locale = detectSpeechLocale(text)
    if (!locale) {
      setStatus('Could not identify a supported speech language for this response.')
      return
    }
    speechPlayback.stop()
    const synthesis = window.speechSynthesis
    synthesis.cancel()
    let canceled = false
    const clearActive = () => speechPlayback.clear(stopThis)
    const stopThis = () => {
      canceled = true
      synthesis.cancel()
      setCheckingVoice(false)
      setSpeaking(false)
      clearActive()
    }
    stopRef.current = stopThis
    speechPlayback.start(stopThis)
    setCheckingVoice(true)
    let voices: SpeechSynthesisVoice[]
    try { voices = await loadVoices(synthesis) } catch {
      if (canceled) return
      setCheckingVoice(false)
      setStatus('Could not load this device’s speech voices.')
      clearActive()
      return
    }
    if (canceled) return
    const voice = selectSpeechVoice(voices, locale)
    if (!voice) {
      clearActive()
      stopRef.current = () => {}
      setCheckingVoice(false)
      const languageName = locale === 'te-IN' ? 'Telugu' : locale === 'hi-IN' ? 'Hindi' : 'English'
      setStatus(`No ${languageName} voice is available on this device. Playback was not started.`)
      return
    }
    const utterance = new SpeechSynthesisUtterance(text)
    utterance.lang = locale
    utterance.voice = voice
    utterance.onstart = () => { if (!canceled) { setCheckingVoice(false); setSpeaking(true) } }
    utterance.onend = () => {
      if (canceled) return
      setSpeaking(false)
      setCheckingVoice(false)
      clearActive()
    }
    utterance.onerror = (event) => {
      if (canceled) return
      setSpeaking(false)
      setCheckingVoice(false)
      clearActive()
      if (event.error !== 'canceled' && event.error !== 'interrupted') setStatus('Speech playback failed. Please try again.')
    }
    try { synthesis.speak(utterance) } catch {
      setSpeaking(false)
      setCheckingVoice(false)
      setStatus('Speech playback failed. Please try again.')
      clearActive()
    }
  }

  useEffect(() => () => stopRef.current(), [])

  return <div className="speech-control">
    <button type="button" className="speech-button" aria-label={speaking ? 'Stop reading response' : 'Read response aloud'} onClick={() => speaking || checkingVoice ? stop() : void play()}>
      {speaking ? '■ Stop' : checkingVoice ? 'Cancel' : '🔊 Listen'}
    </button>
    {status && <span className="speech-status" role="status">{status}</span>}
  </div>
}

function HandoffPanel({ summary, loading, error, copied, onCopy, onClose }: { summary: string; loading: boolean; error: string; copied: boolean; onCopy: () => void; onClose: () => void }) {
  if (!summary && !loading && !error) return null
  return <section className="handoff-panel" aria-live="polite" aria-label="Prepared handoff summary">
    <div className="handoff-panel-heading"><strong>Prepared handoff summary</strong><button type="button" aria-label="Close handoff summary" onClick={onClose}>Close</button></div>
    {loading ? <div className="handoff-panel-body"><p>Preparing summary from this conversation…</p></div> : summary ? <>
      <div className="handoff-panel-body"><pre>{summary}</pre></div>
      <div className="handoff-panel-footer"><span>Prepared text only. No human has been contacted.</span><button type="button" onClick={onCopy}>{copied ? 'Copied' : 'Copy summary'}</button></div>
    </> : <div className="handoff-panel-body"><p className="handoff-error" role="alert">{error}</p></div>}
  </section>
}

function VoiceInput({ guest, disabled, onTranscript }: { guest: boolean; disabled: boolean; onTranscript: (text: string) => void }) {
  const [recording, setRecording] = useState(false)
  const [processing, setProcessing] = useState(false)
  const [status, setStatus] = useState('')
  const recorderRef = useRef<MediaRecorder | null>(null)
  const streamRef = useRef<MediaStream | null>(null)
  const chunksRef = useRef<BlobPart[]>([])
  const canceledRef = useRef(false)
  const timeoutRef = useRef<number | undefined>(undefined)

  function stopTracks() {
    streamRef.current?.getTracks().forEach((track) => track.stop())
    streamRef.current = null
  }

  async function uploadRecording(blob: Blob) {
    setProcessing(true)
    setStatus('Transcribing recording…')
    try {
      const response = await fetch(guest ? '/api/guest/transcribe' : '/api/transcribe', {
        method: 'POST', credentials: 'same-origin', headers: { 'content-type': blob.type.split(';')[0] }, body: blob,
      })
      const result = await response.json() as { text?: string; error?: string }
      if (!response.ok) throw new Error(result.error ?? 'The recording could not be transcribed.')
      if (!result.text?.trim()) throw new Error('No speech was recognized. Please try again or type your message.')
      onTranscript(result.text.trim())
      setStatus('Transcript added to the message field. Review or edit it before sending.')
    } catch (error) {
      setStatus(error instanceof Error ? error.message : 'Transcription failed. Please type your message.')
    } finally { setProcessing(false) }
  }

  async function startRecording() {
    setStatus('')
    if (!navigator.mediaDevices?.getUserMedia || typeof MediaRecorder === 'undefined') {
      setStatus('Voice recording is unavailable in this browser. You can still type your message.')
      return
    }
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true })
      streamRef.current = stream
      const supported = ['audio/webm;codecs=opus', 'audio/ogg;codecs=opus', 'audio/mp4'].find((type) => MediaRecorder.isTypeSupported(type))
      const recorder = supported ? new MediaRecorder(stream, { mimeType: supported }) : new MediaRecorder(stream)
      chunksRef.current = []
      canceledRef.current = false
      recorderRef.current = recorder
      recorder.ondataavailable = (event) => { if (event.data.size) chunksRef.current.push(event.data) }
      recorder.onerror = () => { setStatus('Recording failed. Please try again or type your message.'); stopTracks(); setRecording(false) }
      recorder.onstop = () => {
        stopTracks()
        setRecording(false)
        if (canceledRef.current) { chunksRef.current = []; setStatus('Recording canceled.'); return }
        const blob = new Blob(chunksRef.current, { type: recorder.mimeType || 'audio/webm' })
        chunksRef.current = []
        if (!blob.size) { setStatus('The recording was empty. Please try again.'); return }
        void uploadRecording(blob)
      }
      recorder.start()
      setRecording(true)
      setStatus('Recording… Stop when you are done. Maximum 60 seconds.')
      timeoutRef.current = window.setTimeout(() => { if (recorder.state === 'recording') recorder.stop() }, 60_000)
    } catch (error) {
      const name = error instanceof DOMException ? error.name : ''
      setStatus(name === 'NotAllowedError' || name === 'SecurityError'
        ? 'Microphone permission was denied. Allow microphone access or type your message.'
        : name === 'NotFoundError'
          ? 'No microphone is available. Connect a microphone or type your message.'
          : 'Could not start the microphone. Please try again or type your message.')
    }
  }

  function stopRecording(cancel = false) {
    canceledRef.current = cancel
    if (timeoutRef.current !== undefined) window.clearTimeout(timeoutRef.current)
    if (recorderRef.current?.state === 'recording') recorderRef.current.stop()
    else if (cancel) { stopTracks(); setRecording(false); setStatus('Recording canceled.') }
  }

  useEffect(() => () => {
    if (timeoutRef.current !== undefined) window.clearTimeout(timeoutRef.current)
    canceledRef.current = true
    if (recorderRef.current?.state === 'recording') recorderRef.current.stop()
    stopTracks()
  }, [])

  return <div className="voice-input">
    {!recording ? <button type="button" className="mic-button" aria-label="Record voice message" title="Record voice message" disabled={disabled || processing} onClick={() => void startRecording()}>🎙</button> : <>
      <button type="button" className="mic-button recording" aria-label="Stop recording" title="Stop recording" onClick={() => stopRecording()}>■</button>
      <button type="button" className="cancel-recording" onClick={() => stopRecording(true)}>Cancel</button>
    </>}
    {status && <span className="voice-status" role="status">{processing ? 'Processing…' : status}</span>}
  </div>
}

function FaqSection({ query, onQuery, faqs, loading }: { query: string; onQuery: (value: string) => void; faqs: Faq[]; loading: boolean }) {
  return <details className="faq-section"><summary>Frequently asked questions</summary><label className="faq-search"><span>Search general support FAQs</span><input value={query} onChange={(event) => onQuery(event.target.value)} placeholder="Search tracking, order details..." /></label>{loading ? <p className="faq-empty">Searching…</p> : faqs.length ? <ul className="faq-results">{faqs.map((faq) => <li key={faq.id}><strong>{faq.question}</strong><p>{faq.answer}</p></li>)}</ul> : <p className="faq-empty">No matching general FAQ. Ask a guest question or sign in for personalized support.</p>}<small>General information only; no seller-specific policies are available here.</small></details>
}

function App() {
  const [customer, setCustomer] = useState<Customer | null>(null)
  const [checkingSession, setCheckingSession] = useState(true)
  const [loginCustomerId, setLoginCustomerId] = useState('alice')
  const [password, setPassword] = useState('')
  const [faqQuery, setFaqQuery] = useState('')
  const [faqs, setFaqs] = useState<Faq[]>([])
  const [faqLoading, setFaqLoading] = useState(false)
  const [guestMode, setGuestMode] = useState(false)
  const [guestInput, setGuestInput] = useState('')
  const [guestMessages, setGuestMessages] = useState<Array<{ role: 'user' | 'assistant'; text: string }>>([])
  const [guestSending, setGuestSending] = useState(false)
  const [editingMessageId, setEditingMessageId] = useState<number | null>(null)
  const [editDraft, setEditDraft] = useState('')
  const [copiedMessageId, setCopiedMessageId] = useState<number | null>(null)
  const [conversations, setConversations] = useState<Record<string, ChatMessage[]>>({})
  const [conversationIds, setConversationIds] = useState<Record<string, string>>({})
  const [input, setInput] = useState('')
  const [loadingHistory, setLoadingHistory] = useState(false)
  const [sending, setSending] = useState(false)
  const [error, setError] = useState('')
  const [handoffSummary, setHandoffSummary] = useState('')
  const [handoffLoading, setHandoffLoading] = useState(false)
  const [handoffError, setHandoffError] = useState('')
  const [handoffCopied, setHandoffCopied] = useState(false)
  const messageListRef = useRef<HTMLDivElement>(null)

  useEffect(() => {
    fetch('/api/auth/session', { credentials: 'same-origin' })
      .then(async (response) => {
        if (!response.ok) throw new Error('Could not check the saved sign-in session.')
        return response.json() as Promise<{ authenticated: boolean; customerId?: string; name?: string }>
      })
      .then((session) => {
        if (session.authenticated && session.customerId && session.name) setCustomer({ id: session.customerId, name: session.name })
      })
      .catch((cause: unknown) => setError(cause instanceof Error ? cause.message : 'Could not connect to RecallDesk.'))
      .finally(() => setCheckingSession(false))
  }, [])

  useEffect(() => {
    const controller = new AbortController()
    setFaqLoading(true)
    fetch(`/api/faq?q=${encodeURIComponent(faqQuery)}`, { credentials: 'same-origin', signal: controller.signal })
      .then(async (response) => {
        if (!response.ok) throw new Error('FAQ search is unavailable.')
        return response.json() as Promise<{ faqs: Faq[] }>
      })
      .then(({ faqs: results }) => setFaqs(results))
      .catch((cause: unknown) => { if (!(cause instanceof DOMException && cause.name === 'AbortError')) setError(cause instanceof Error ? cause.message : 'FAQ search is unavailable.') })
      .finally(() => { if (!controller.signal.aborted) setFaqLoading(false) })
    return () => controller.abort()
  }, [faqQuery])

  async function login(event: FormEvent) {
    event.preventDefault()
    setError('')
    try {
      const response = await fetch('/api/auth/login', { method: 'POST', credentials: 'same-origin', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ customerId: loginCustomerId, password }) })
      const result = await response.json() as { customerId?: string; name?: string; error?: string }
      if (!response.ok) throw new Error(response.status === 401 ? 'That demo password is incorrect.' : result.error ?? 'Could not sign in.')
      if (!result.customerId || !result.name) throw new Error('The server returned an incomplete sign-in session.')
      setConversations({})
      setConversationIds({})
      setHandoffSummary('')
      setHandoffError('')
      setCustomer({ id: result.customerId, name: result.name })
      setPassword('')
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Could not sign in.')
    }
  }

  async function logout() {
    setError('')
    try {
      const response = await fetch('/api/auth/logout', { method: 'POST', credentials: 'same-origin' })
      if (!response.ok) throw new Error('Could not sign out. Please try again.')
      setCustomer(null)
      setConversations({})
      setConversationIds({})
      setHandoffSummary('')
      setHandoffError('')
      setInput('')
      setEditingMessageId(null)
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Could not sign out.')
    }
  }

  useEffect(() => {
    if (!customer) return
    const customerId = customer.id
    const controller = new AbortController()
    setLoadingHistory(true)
    fetch(`/api/customers/${encodeURIComponent(customerId)}/conversations`, { credentials: 'same-origin', signal: controller.signal })
      .then(async (response) => {
        if (response.status === 401) { setCustomer(null); setError('Your sign-in session expired. Please sign in again.') }
        if (response.status === 403) throw new Error('This account cannot access that customer history.')
        if (!response.ok) throw new Error('Could not load saved customer conversations.')
        return response.json() as Promise<{ conversations: Array<{ id: string; messages: Array<{ id: number; role: 'user' | 'assistant'; content: string; editedFromMessageId?: number }> }> }>
      })
      .then(({ conversations: saved }) => {
        const latest = saved.at(-1)
        setConversationIds((current) => ({ ...current, [customerId]: latest?.id ?? '' }))
        setConversations((current) => ({ ...current, [customerId]: saved.flatMap((conversation) => conversation.messages.map((message, index, all) => ({ id: message.id, conversationId: conversation.id, editedFromMessageId: message.editedFromMessageId, regenerated: message.role === 'assistant' && Boolean(all[index - 1]?.editedFromMessageId), role: message.role, text: message.content }))) }))
      })
      .catch((cause: unknown) => { if (!(cause instanceof DOMException && cause.name === 'AbortError')) setError(cause instanceof Error ? cause.message : 'Could not load conversation history.') })
      .finally(() => { if (!controller.signal.aborted) setLoadingHistory(false) })
    return () => controller.abort()
  }, [customer?.id])

  const customerId = customer?.id ?? ''
  const messages = customer ? conversations[customerId] ?? [] : []
  const lastAssistant = [...messages].reverse().find((message) => message.role === 'assistant')
  const recalled = lastAssistant?.memories ?? []
  const selectedCustomer = customer

  useEffect(() => {
    const messageList = messageListRef.current
    if (!messageList) return
    const frame = window.requestAnimationFrame(() => {
      messageList.scrollTop = messageList.scrollHeight
    })
    return () => window.cancelAnimationFrame(frame)
  }, [customerId, messages.length, sending, loadingHistory])

  async function sendMessage(event: FormEvent) {
    event.preventDefault()
    const message = input.trim()
    if (!message || !customerId || sending) return
    const selectedId = customerId
    const pendingId = crypto.randomUUID()
    setError('')
    setHandoffSummary('')
    setHandoffError('')
    setSending(true)
    setInput('')
    setConversations((current) => ({ ...current, [selectedId]: [...(current[selectedId] ?? []), { pendingId, role: 'user', text: message }] }))
    try {
      const response = await fetch('/api/chat', { method: 'POST', credentials: 'same-origin', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ message, ...(conversationIds[selectedId] ? { conversationId: conversationIds[selectedId] } : {}) }) })
      const result = await response.json() as { answer?: string; conversationId?: string; userMessageId?: number; assistantMessageId?: number; memories?: Memory[]; retention?: Retention; error?: string }
      if (response.status === 401) { setCustomer(null); setError('Your sign-in session expired. Please sign in again.') }
      if (!response.ok) throw new Error(result.error ?? 'The support request failed.')
      if (result.conversationId) setConversationIds((current) => ({ ...current, [selectedId]: result.conversationId! }))
      setConversations((current) => ({ ...current, [selectedId]: [...(current[selectedId] ?? []).map((item) => item.pendingId === pendingId ? { ...item, id: result.userMessageId, conversationId: result.conversationId, pendingId: undefined } : item), { id: result.assistantMessageId, conversationId: result.conversationId, role: 'assistant', text: result.answer ?? 'The support response was empty.', memories: result.memories ?? [], retention: result.retention ?? { saved: false, error: 'Memory status was not returned by the server.' } }] }))
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'The support request failed.')
    } finally { setSending(false) }
  }

  async function resubmitEditedPrompt(messageIndex: number) {
    const original = conversations[customerId]?.[messageIndex]
    const edited = editDraft.trim()
    if (!original?.id || !original.conversationId || !edited || sending) return
    setError('')
    setSending(true)
    try {
      const response = await fetch('/api/chat', { method: 'POST', credentials: 'same-origin', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ message: edited, conversationId: original.conversationId, editOfMessageId: original.id }) })
      const result = await response.json() as { answer?: string; conversationId?: string; userMessageId?: number; assistantMessageId?: number; memories?: Memory[]; retention?: Retention; error?: string }
      if (response.status === 401) { setCustomer(null); setError('Your sign-in session expired. Please sign in again.') }
      if (!response.ok) throw new Error(result.error ?? 'The edited request could not be submitted.')
      setConversations((current) => ({ ...current, [customerId]: [...(current[customerId] ?? []), { id: result.userMessageId, conversationId: result.conversationId, editedFromMessageId: original.id, role: 'user', text: edited }, { id: result.assistantMessageId, conversationId: result.conversationId, regenerated: true, role: 'assistant', text: result.answer ?? 'The support response was empty.', memories: result.memories ?? [], retention: result.retention ?? { saved: false, error: 'Memory status was not returned by the server.' } }] }))
      setEditingMessageId(null)
      setEditDraft('')
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'The edited request could not be submitted.')
    } finally { setSending(false) }
  }

  async function sendGuestMessage(event: FormEvent) {
    event.preventDefault()
    const message = guestInput.trim()
    if (!message || guestSending) return
    setGuestMessages((current) => [...current, { role: 'user', text: message }])
    setGuestInput('')
    setGuestSending(true)
    setError('')
    setHandoffSummary('')
    setHandoffError('')
    try {
      const response = await fetch('/api/guest/chat', { method: 'POST', credentials: 'same-origin', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ message }) })
      const result = await response.json() as { answer?: string; error?: string }
      if (!response.ok) throw new Error(result.error ?? 'General question could not be answered.')
      setGuestMessages((current) => [...current, { role: 'assistant', text: result.answer ?? 'No response was returned.' }])
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'General question could not be answered.')
    } finally { setGuestSending(false) }
  }

  async function copyAnswer(message: ChatMessage) {
    if (!message.id) return
    try {
      await navigator.clipboard.writeText(message.text)
      setCopiedMessageId(message.id)
      window.setTimeout(() => setCopiedMessageId(null), 1500)
    } catch { setError('Could not copy this answer. Check clipboard permissions and try again.') }
  }

  async function prepareHandoffSummary() {
    setHandoffSummary('')
    setHandoffError('')
    setHandoffCopied(false)
    setHandoffLoading(true)
    try {
      const guest = !customer && guestMode
      const response = await fetch(guest ? '/api/guest/handoff-summary' : '/api/handoff-summary', {
        method: 'POST', credentials: 'same-origin', headers: { 'content-type': 'application/json' },
        body: JSON.stringify(guest
          ? { messages: guestMessages.map(({ role, text }) => ({ role, content: text })) }
          : { conversationId: conversationIds[customerId] }),
      })
      const result = await response.json() as { summary?: string; error?: string }
      if (!response.ok) throw new Error(result.error ?? 'Could not prepare a handoff summary.')
      setHandoffSummary(result.summary ?? '')
    } catch (cause) {
      setHandoffError(cause instanceof Error ? cause.message : 'Could not prepare a handoff summary.')
    } finally { setHandoffLoading(false) }
  }

  async function copyPreparedSummary() {
    try {
      await copyHandoffSummary(handoffSummary, (value) => navigator.clipboard.writeText(value))
      setHandoffCopied(true)
    } catch { setHandoffError('Could not copy the summary. Check clipboard permissions and try again.') }
  }

  async function recordFeedback(messageIndex: number, outcome: Feedback['outcome']) {
    const selectedId = customerId
    const assistantMessage = conversations[selectedId]?.[messageIndex]
    if (!assistantMessage?.id || !assistantMessage.conversationId) return
    setError('')
    setConversations((current) => ({ ...current, [selectedId]: current[selectedId].map((message, index) => index === messageIndex ? { ...message, feedback: { outcome, saved: false, saving: true } } : message) }))
    try {
      const response = await fetch('/api/feedback', { method: 'POST', credentials: 'same-origin', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ conversationId: assistantMessage.conversationId, messageId: assistantMessage.id, outcome }) })
      const result = await response.json() as { saved?: boolean; error?: string }
      if (response.status === 401) { setCustomer(null); setError('Your sign-in session expired. Please sign in again.') }
      if (!response.ok) throw new Error(result.error ?? 'Feedback was not saved.')
      setConversations((current) => ({ ...current, [selectedId]: current[selectedId].map((message, index) => index === messageIndex ? { ...message, feedback: { outcome, saved: result.saved === true, error: result.saved ? undefined : 'Feedback was not saved.' } } : message) }))
    } catch (cause) {
      const message = cause instanceof Error ? cause.message : 'Feedback was not saved.'
      setConversations((current) => ({ ...current, [selectedId]: current[selectedId].map((item, index) => index === messageIndex ? { ...item, feedback: { outcome, saved: false, error: message } } : item) }))
    }
  }

  return (
    <main className="app-shell">
      <header className="topbar"><a className="brand" href="#top"><span className="brand-mark">R</span><span>RecallDesk<span className="brand-ai"> AI</span></span></a><div className="topbar-actions">{customer && <><span className="signed-in-as">{customer.name}</span><button className="logout-button" onClick={() => void logout()}>Sign out</button></>}<div className="service-state"><span className="live-dot" /> Memory-powered support</div></div></header>
      {checkingSession ? <section className="auth-gate" role="status">Checking your sign-in session...</section> : !customer && guestMode ? <section className="auth-gate guest-gate" id="top">
        <div className="guest-card">
          <div className="guest-heading"><div><span className="eyebrow">GUEST ACCESS</span><h1>General help, no account needed.</h1><p>Guest questions are not saved to customer history or memory.</p></div><div className="guest-actions"><div className="handoff-action-wrap"><button className="handoff-action" disabled={guestSending || handoffLoading || !guestMessages.some((message) => message.role === 'user')} onClick={() => void prepareHandoffSummary()}>{handoffLoading ? 'Preparing…' : 'Prepare Handoff Summary'}</button>{guestSending ? <span className="handoff-hint">Wait for the current reply to finish.</span> : !guestMessages.some((message) => message.role === 'user') && <span className="handoff-hint">Send a message first to prepare a summary.</span>}</div><button className="logout-button" onClick={() => { setGuestMode(false); setGuestMessages([]); setError(''); setHandoffSummary(''); setHandoffError('') }}>Sign in</button></div></div>
          <FaqSection query={faqQuery} onQuery={setFaqQuery} faqs={faqs} loading={faqLoading} />
          <div className="guest-transcript" aria-live="polite">{guestMessages.map((message, index) => <article className={`guest-message ${message.role}`} key={`${index}-${message.text.slice(0, 12)}`}><strong>{message.role === 'assistant' ? 'RecallDesk' : 'You'}</strong><div>{message.role === 'assistant' ? <ReactMarkdown>{message.text}</ReactMarkdown> : message.text}</div>{message.role === 'assistant' && <><SpeechControl text={message.text} /><button className="copy-button" onClick={() => void (navigator.clipboard?.writeText(message.text) ?? Promise.reject()).catch(() => setError('Could not copy this answer.'))}>Copy</button></>}</article>)}{guestSending && <p className="faq-empty">Preparing a general answer...</p>}</div>
          <HandoffPanel summary={handoffSummary} loading={handoffLoading} error={handoffError} copied={handoffCopied} onCopy={() => void copyPreparedSummary()} onClose={() => { setHandoffSummary(''); setHandoffError('') }} />
          {error && <div className="inline-error" role="alert">{error}</div>}
          <form className="composer guest-composer" onSubmit={(event) => void sendGuestMessage(event)}><input value={guestInput} onChange={(event) => setGuestInput(event.target.value)} placeholder="Ask a general support question..." aria-label="Guest question" disabled={guestSending} /><VoiceInput guest disabled={guestSending} onTranscript={setGuestInput} /><button type="submit" disabled={guestSending || !guestInput.trim()}>Ask</button></form>
          <p className="guest-signin-note">Sign in for personalized answers based on your private customer history.</p>
        </div>
      </section> : !customer ? <section className="auth-gate" id="top">
        <form className="login-card" onSubmit={(event) => void login(event)}>
          <span className="eyebrow">DEMO SIGN IN</span><h1>Welcome back.</h1><p>Choose your demo customer and enter the server-configured password.</p>
          <label>DEMO CUSTOMER<select value={loginCustomerId} onChange={(event) => setLoginCustomerId(event.target.value)}>{demoCustomers.map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}</select></label>
          <label>PASSWORD<input type="password" value={password} onChange={(event) => setPassword(event.target.value)} autoComplete="current-password" required /></label>
          {error && <div className="inline-error login-error" role="alert">{error}</div>}
          <button type="submit" className="login-submit" disabled={!password}>Sign in</button>
          <button type="button" className="guest-link" onClick={() => { setError(''); setHandoffSummary(''); setHandoffError(''); setGuestMode(true) }}>Explore FAQs and ask a general guest question</button>
        </form>
      </section> : <section className="workspace" id="top">
        <div className="chat-column">
          <div className="page-heading"><div><span className="eyebrow">CUSTOMER SUPPORT</span><h1>Good support remembers.</h1><p>Every conversation gets more useful with customer history.</p></div></div>
          <section className="chat-card" aria-label="Customer support conversation">
            <div className="chat-card-header"><div className="avatar">{selectedCustomer?.name.slice(0, 1) ?? '-'}</div><div><strong>{selectedCustomer?.name ?? 'Connecting...'}</strong><span>Customer conversation</span></div><div className="handoff-action-wrap"><button className="handoff-action" disabled={sending || loadingHistory || handoffLoading || !conversationIds[customerId] || !messages.some((message) => message.role === 'user')} onClick={() => void prepareHandoffSummary()}>{handoffLoading ? 'Preparing…' : 'Prepare Handoff Summary'}</button>{sending ? <span className="handoff-hint">Wait for the current reply to finish.</span> : loadingHistory ? <span className="handoff-hint">Loading conversation history…</span> : !messages.some((message) => message.role === 'user') ? <span className="handoff-hint">Send a message first to prepare a summary.</span> : !conversationIds[customerId] && <span className="handoff-hint">Wait until the conversation is saved.</span>}</div><span className="secure-label">PRIVATE MEMORY</span></div>
            <div className="message-list" aria-live="polite" ref={messageListRef}>
              {loadingHistory && <div className="empty-state">Loading saved conversations...</div>}
              {!loadingHistory && messages.length === 0 && <div className="empty-state"><div className="empty-icon">+</div><strong>Start a conversation</strong><span>Try "My order is delayed. What can you do?"</span></div>}
              {messages.map((message, index) => <article className={`message-row ${message.role}`} key={message.id ?? message.pendingId ?? `${index}-${message.text.slice(0, 12)}`}>
                {message.role === 'assistant' && <div className="assistant-avatar">R</div>}
                <div className="message-content">{message.role === 'user' && editingMessageId === message.id ? <div className="edit-prompt"><textarea value={editDraft} onChange={(event) => setEditDraft(event.target.value)} aria-label="Edit your previous prompt" /><div><button disabled={sending || !editDraft.trim()} onClick={() => void resubmitEditedPrompt(index)}>Resubmit edited prompt</button><button disabled={sending} onClick={() => setEditingMessageId(null)}>Cancel</button></div></div> : <div className="bubble">{message.role === 'assistant' ? <ReactMarkdown>{message.text}</ReactMarkdown> : message.text}</div>}
                  {message.role === 'user' && message.editedFromMessageId && <div className="message-badge">Edited and resubmitted</div>}
                  {message.role === 'user' && message.id && !message.pendingId && editingMessageId !== message.id && <button className="edit-button" onClick={() => { setEditingMessageId(message.id!); setEditDraft(message.text) }}>Edit prompt</button>}
                  {message.role === 'assistant' && message.regenerated && <div className="message-badge">Regenerated response</div>}
                  {message.role === 'assistant' && <SpeechControl text={message.text} />}
                  {message.role === 'assistant' && message.id && <button className="copy-button" onClick={() => void copyAnswer(message)}>{copiedMessageId === message.id ? 'Copied' : 'Copy'}</button>}
                  {message.role === 'assistant' && message.retention && <div className={`save-status ${message.retention.saved ? 'saved' : 'not-saved'}`}><span>{message.retention.saved ? 'OK' : '!'}</span>{message.retention.saved ? 'Saved to customer memory' : message.retention.error}</div>}
                  {message.role === 'assistant' && !message.feedback && <div className="outcome-actions"><span>Was this helpful?</span><button disabled={sending} onClick={() => void recordFeedback(index, 'solution_worked')}>It worked</button><button disabled={sending} onClick={() => void recordFeedback(index, 'solution_failed')}>Still not solved</button></div>}
                  {message.role === 'assistant' && message.feedback && <div className={`save-status ${message.feedback.saved ? 'saved' : 'not-saved'}`}>{message.feedback.saving ? 'Saving feedback to customer memory...' : message.feedback.saved ? `Feedback saved: ${message.feedback.outcome === 'solution_failed' ? 'solution failed' : 'solution worked'}` : message.feedback.error}</div>}
                </div>
              </article>)}
              {sending && <div className="thinking"><span className="assistant-avatar">R</span><span className="typing"><i /><i /><i /></span><span>Checking customer history...</span></div>}
            </div>
            <HandoffPanel summary={handoffSummary} loading={handoffLoading} error={handoffError} copied={handoffCopied} onCopy={() => void copyPreparedSummary()} onClose={() => { setHandoffSummary(''); setHandoffError('') }} />
            {error && <div className="inline-error" role="alert">{error}</div>}
            <form className="composer" onSubmit={(event) => void sendMessage(event)}><input value={input} onChange={(event) => setInput(event.target.value)} placeholder="Tell us what's going on..." aria-label="Your message" disabled={sending || loadingHistory} /><VoiceInput guest={false} disabled={sending || loadingHistory} onTranscript={setInput} /><button type="submit" disabled={sending || loadingHistory || !input.trim()} aria-label="Send message">{sending ? '...' : 'Send'}</button></form>
            <div className="composer-footnote">Responses are informed by this customer's saved support history.</div>
          </section>
        </div>
        <aside className="memory-card" aria-label="Memory activity">
          <div className="memory-title"><span className="memory-icon">M</span><div><h2>Memory activity</h2><p>Real customer context, from Hindsight</p></div></div><div className="memory-divider" />
          {recalled.length > 0 ? <><div className="activity-label"><span className="activity-dot recall-dot" />RECALLED THIS TURN</div><ul className="memory-list">{recalled.map((memory, index) => <li key={`${index}-${memory.text}`}><span className="memory-type">{memory.type}</span><p>{memory.text}</p></li>)}</ul></> : <div className="memory-empty"><span className="memory-empty-icon">?</span><strong>No memories recalled yet</strong><span>Relevant history will appear here after a response.</span></div>}
          {lastAssistant?.retention && <div className="retention-card"><div className="activity-label"><span className={`activity-dot ${lastAssistant.retention.saved ? 'save-dot' : 'failed-dot'}`} />{lastAssistant.retention.saved ? 'RETAINED THIS TURN' : 'NOT RETAINED'}</div><p>{lastAssistant.retention.saved ? "This interaction was sent to the customer's Hindsight bank." : lastAssistant.retention.error}</p></div>}
          {lastAssistant?.feedback && <div className="retention-card"><div className="activity-label"><span className={`activity-dot ${lastAssistant.feedback.saved ? 'save-dot' : 'failed-dot'}`} />{lastAssistant.feedback.saved ? 'FEEDBACK RETAINED' : 'FEEDBACK NOT RETAINED'}</div><p>{lastAssistant.feedback.saving ? 'Saving outcome to Hindsight...' : lastAssistant.feedback.saved ? `Recorded ${lastAssistant.feedback.outcome}.` : lastAssistant.feedback.error}</p></div>}
          <FaqSection query={faqQuery} onQuery={setFaqQuery} faqs={faqs} loading={faqLoading} />
          <div className="privacy-note"><span>i</span><p>Each demo customer has a separate memory bank. Switching customers never shares their history.</p></div>
        </aside>
      </section>}
      <footer>RecallDesk AI <span>|</span> Customer context, handled with care</footer>
    </main>
  )
}

export default App
