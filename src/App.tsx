import { useEffect, useRef, useState, type ButtonHTMLAttributes, type ChangeEvent, type FormEvent, type ReactNode } from 'react'
import ReactMarkdown from 'react-markdown'
import { Check, Copy, Image as ImageIcon, MessageCircle, Mic, MoreHorizontal, Pencil, Search, Send, Square, ThumbsDown, ThumbsUp, Trash2, Volume2, VolumeX, X } from 'lucide-react'
import './App.css'
import { detectSpeechLocale, selectSpeechVoice, SpeechPlaybackCoordinator } from './speech'
import { copyHandoffSummary } from './handoff'
import { releaseImagePreview, validateImageFile, type ValidImageAttachment } from './imageAttachment'

type Customer = { id: string; name: string }
type ConversationSummary = { id: string; title: string; lastActivity: string; messageCount: number }
type RecallStatus = { available: boolean; count: number; error?: string }
type ContinuityStatus = { available: boolean; count: number }
type ContinuityIssue = { issueId: string; summary: string; status: 'unresolved' | 'resolved'; troubleshooting: string[]; failedSuggestions: string[]; lastOutcome: string }
type IssueRetention = { saved: boolean; updatedIssues: number; error?: string }
type Memory = { text: string; type: string }
type Retention = { saved: boolean; error?: string }
type Feedback = { outcome: 'solution_failed' | 'solution_worked'; saved: boolean; error?: string; saving?: boolean }
type Faq = { id: string; question: string; answer: string }
type SentImage = Pick<ValidImageAttachment, 'dataUrl' | 'mediaType'>
type ChatMessage = { id?: number; conversationId?: string; pendingId?: string; editedFromMessageId?: number; regenerated?: boolean; role: 'user' | 'assistant'; text: string; sentImage?: SentImage; memories?: Memory[]; recallStatus?: RecallStatus; continuityStatus?: ContinuityStatus; continuityIssues?: ContinuityIssue[]; issueRetention?: IssueRetention; image?: { mediaType: string; analyzed: boolean; fromEarlierTurn?: boolean }; retention?: Retention; feedback?: Feedback }
const demoCustomers: Customer[] = [{ id: 'alice', name: 'Alice Morgan' }, { id: 'jordan', name: 'Jordan Lee' }, { id: 'sam', name: 'Sam Rivera' }]
const speechPlayback = new SpeechPlaybackCoordinator()

function formatActivity(value: string) {
  if (!value) return ''
  const date = new Date(value)
  if (Number.isNaN(date.getTime())) return ''
  return date.toLocaleString(undefined, { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' })
}

function conversationTitle(messages: Array<{ role: string; content: string }>) {
  const first = messages.find((message) => message.role === 'user')?.content ?? messages[0]?.content ?? ''
  return first.replace(/\s+/g, ' ').trim().slice(0, 52) || 'Image attachment'
}

type IconButtonProps = ButtonHTMLAttributes<HTMLButtonElement> & { label: string; children: ReactNode }

function IconButton({ label, children, className = '', ...props }: IconButtonProps) {
  return <button type="button" className={`icon-button ${className}`.trim()} aria-label={label} title={label} {...props}>{children}</button>
}

type Confirmation = { kind: 'delete' | 'clear'; title: string; description: string; confirmLabel: string; conversationId?: string }

function ConfirmDialog({ confirmation, busy, onConfirm, onCancel }: { confirmation: Confirmation; busy: boolean; onConfirm: () => void; onCancel: () => void }) {
  return <div className="dialog-backdrop" role="presentation" onMouseDown={(event) => { if (event.target === event.currentTarget && !busy) onCancel() }}>
    <div className="confirm-dialog" role="dialog" aria-modal="true" aria-labelledby="confirm-title" aria-describedby="confirm-description">
      <div className="confirm-heading"><span className="confirm-icon"><Trash2 size={18} aria-hidden="true" /></span><h2 id="confirm-title">{confirmation.title}</h2></div>
      <p id="confirm-description">{confirmation.description}</p>
      <div className="confirm-actions"><button type="button" className="secondary-button" disabled={busy} onClick={onCancel}>Cancel</button><button type="button" className="danger-button" disabled={busy} onClick={onConfirm}>{busy ? 'Working…' : confirmation.confirmLabel}</button></div>
    </div>
  </div>
}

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

  const listening = speaking || checkingVoice
  return <div className="speech-control">
    <IconButton label={listening ? 'Stop reading response' : 'Read response aloud'} className="speech-button" aria-pressed={listening} onClick={() => listening ? stop() : void play()}>
      {listening ? <VolumeX size={15} aria-hidden="true" /> : <Volume2 size={15} aria-hidden="true" />}
    </IconButton>
    {status && <span className="speech-status" role="status">{status}</span>}
  </div>
}

function HandoffPanel({ summary, loading, error, copied, onCopy, onClose }: { summary: string; loading: boolean; error: string; copied: boolean; onCopy: () => void; onClose: () => void }) {
  if (!summary && !loading && !error) return null
  return <section className="handoff-panel" aria-live="polite" aria-label="Prepared handoff summary">
    <div className="handoff-panel-heading"><strong>Prepared handoff summary</strong><IconButton label="Close handoff summary" onClick={onClose}><X size={16} aria-hidden="true" /></IconButton></div>
    {loading ? <div className="handoff-panel-body"><p>Preparing summary from this conversation…</p></div> : summary ? <>
      <div className="handoff-panel-body"><pre>{summary}</pre></div>
      <div className="handoff-panel-footer"><span>Prepared text only. No human has been contacted.</span><IconButton label={copied ? 'Summary copied' : 'Copy handoff summary'} className="handoff-copy" aria-pressed={copied} onClick={onCopy}>{copied ? <Check size={15} aria-hidden="true" /> : <Copy size={15} aria-hidden="true" />}</IconButton></div>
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
    {!recording ? <IconButton label="Record voice message" className="mic-button" disabled={disabled || processing} onClick={() => void startRecording()}><Mic size={16} aria-hidden="true" /></IconButton> : <>
      <IconButton label="Stop recording" className="mic-button recording" onClick={() => stopRecording()}><Square size={14} aria-hidden="true" /></IconButton>
      <IconButton label="Cancel recording" className="cancel-recording" onClick={() => stopRecording(true)}><X size={15} aria-hidden="true" /></IconButton>
    </>}
    {status && <span className="voice-status" role="status">{processing ? 'Processing…' : status}</span>}
  </div>
}

function FaqSection({ query, onQuery, faqs, loading }: { query: string; onQuery: (value: string) => void; faqs: Faq[]; loading: boolean }) {
  return <details className="faq-section"><summary>Frequently asked questions</summary><label className="faq-search"><span>Search general support FAQs</span><span className="faq-input-wrap"><Search size={14} aria-hidden="true" /><input value={query} onChange={(event) => onQuery(event.target.value)} placeholder="Search tracking, order details..." /></span></label>{loading ? <p className="faq-empty">Searching…</p> : faqs.length ? <ul className="faq-results">{faqs.map((faq) => <li key={faq.id}><strong>{faq.question}</strong><p>{faq.answer}</p></li>)}</ul> : <p className="faq-empty">No matching general FAQ. Ask a guest question or sign in for personalized support.</p>}<small>General information only; no seller-specific policies are available here.</small></details>
}

function MemoryActivityPanel({ message, children }: { message?: ChatMessage; children?: ReactNode }) {
  const recalled = message?.memories ?? []
  const recallStatus = message?.recallStatus
  const continuity = message?.continuityIssues ?? []
  const continuityStatus = message?.continuityStatus
  return <>
    <div className="memory-title"><span className="memory-icon">M</span><div><h2>Memory activity</h2><p>Only genuine retrieved customer context</p></div></div><div className="memory-divider" />
    {!message ? <div className="memory-empty"><span className="memory-empty-icon">?</span><strong>No memory activity yet</strong><span>Relevant history will appear after the first response.</span></div> : recallStatus?.available === false ? <div className="memory-state error" role="status"><strong>Retrieval unavailable</strong><span>{recallStatus.error ?? 'Customer memory could not be checked for this response.'}</span></div> : recalled.length ? <><div className="activity-label"><span className="activity-dot recall-dot" />RECALLED THIS TURN</div><ul className="memory-list">{recalled.map((memory, index) => <li key={`${index}-${memory.text}`}><span className="memory-type">{memory.type}</span><p>{memory.text}</p></li>)}</ul></> : <div className="memory-state" role="status"><strong>No relevant memories found</strong><span>No customer history matched this response.</span></div>}
    <div className="memory-divider" />
    {continuityStatus?.available === false ? <div className="memory-state error" role="status"><strong>Issue history unavailable</strong><span>Previous issue records could not be checked.</span></div> : continuity.length ? <><div className="activity-label"><span className="activity-dot recall-dot" />PREVIOUS ISSUES</div><ul className="issue-list">{continuity.map((issue) => <li key={issue.issueId}><div className="issue-heading"><strong>{issue.summary}</strong><span className={`issue-status ${issue.status}`}>{issue.status}</span></div>{issue.lastOutcome && <p>{issue.lastOutcome}</p>}{issue.failedSuggestions.length > 0 && <p className="issue-failed">Failed suggestions: {issue.failedSuggestions.join(' · ')}</p>}</li>)}</ul></> : message && <div className="memory-state" role="status"><strong>No related previous issues</strong><span>No unresolved issue record matched this message.</span></div>}
    {message?.retention && <div className="retention-card"><div className="activity-label"><span className={`activity-dot ${message.retention.saved ? 'save-dot' : 'failed-dot'}`} />{message.retention.saved ? 'RETAINED THIS TURN' : 'NOT RETAINED'}</div><p>{message.retention.saved ? "This interaction was sent to the customer's Hindsight bank." : message.retention.error}</p></div>}
    {message?.issueRetention && <div className="retention-card"><div className="activity-label"><span className={`activity-dot ${message.issueRetention.saved ? 'save-dot' : 'failed-dot'}`} />{message.issueRetention.saved ? 'ISSUE STATUS SAVED' : 'ISSUE STATUS NOT SAVED'}</div><p>{message.issueRetention.saved ? `Updated ${message.issueRetention.updatedIssues} issue record(s).` : message.issueRetention.error}</p></div>}
    {message?.feedback && <div className="retention-card"><div className="activity-label"><span className={`activity-dot ${message.feedback.saved ? 'save-dot' : 'failed-dot'}`} />{message.feedback.saved ? 'FEEDBACK RETAINED' : 'FEEDBACK NOT RETAINED'}</div><p>{message.feedback.saving ? 'Saving outcome to Hindsight...' : message.feedback.saved ? `Recorded ${message.feedback.outcome}.` : message.feedback.error}</p></div>}
    {children && <div className="memory-faq-group">{children}</div>}
    <div className="privacy-note"><span>i</span><p>Each demo customer has a separate memory bank. Switching customers never shares their history.</p></div>
  </>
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
  const [guestMessages, setGuestMessages] = useState<Array<{ role: 'user' | 'assistant'; text: string; image?: SentImage }>>([])
  const [guestCopiedIndex, setGuestCopiedIndex] = useState<number | null>(null)
  const [guestSending, setGuestSending] = useState(false)
  const [editingMessageId, setEditingMessageId] = useState<number | null>(null)
  const [editDraft, setEditDraft] = useState('')
  const [copiedMessageId, setCopiedMessageId] = useState<number | null>(null)
  const [conversations, setConversations] = useState<Record<string, ChatMessage[]>>({})
  const [conversationIds, setConversationIds] = useState<Record<string, string>>({})
  const [conversationList, setConversationList] = useState<Record<string, ConversationSummary[]>>({})
  const [confirmation, setConfirmation] = useState<Confirmation | null>(null)
  const [managingConversation, setManagingConversation] = useState(false)
  const [input, setInput] = useState('')
  const [loadingHistory, setLoadingHistory] = useState(false)
  const [sending, setSending] = useState(false)
  const [error, setError] = useState('')
  const [handoffSummary, setHandoffSummary] = useState('')
  const [handoffLoading, setHandoffLoading] = useState(false)
  const [handoffError, setHandoffError] = useState('')
  const [handoffCopied, setHandoffCopied] = useState(false)
  const [attachment, setAttachment] = useState<ValidImageAttachment | null>(null)
  const [memoryAlert, setMemoryAlert] = useState('')
  const [historyMenuId, setHistoryMenuId] = useState<string | null>(null)
  const [activeMenuOpen, setActiveMenuOpen] = useState(false)
  const messageListRef = useRef<HTMLDivElement>(null)
  const imageInputRef = useRef<HTMLInputElement>(null)

  useEffect(() => () => releaseImagePreview(attachment), [attachment])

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
      setConversationList({})
      setConfirmation(null)
      removeAttachment()
      setMemoryAlert('')
      setHistoryMenuId(null)
      setActiveMenuOpen(false)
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
      setConversationList({})
      setConfirmation(null)
      removeAttachment()
      setMemoryAlert('')
      setHistoryMenuId(null)
      setActiveMenuOpen(false)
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
        return response.json() as Promise<{ conversations: Array<{ id: string; updatedAt?: string; messages: Array<{ id: number; role: 'user' | 'assistant'; content: string; editedFromMessageId?: number }> }> }>
      })
      .then(({ conversations: saved }) => {
        const latest = saved.at(-1)
        setConversationIds((current) => ({ ...current, [customerId]: latest?.id ?? current[customerId] ?? '' }))
        setConversationList((current) => ({ ...current, [customerId]: saved.map((conversation) => ({
          id: conversation.id,
          title: conversationTitle(conversation.messages),
          lastActivity: conversation.updatedAt ?? '',
          messageCount: conversation.messages.length,
        })) }))
        setConversations((current) => ({ ...current, [customerId]: saved.flatMap((conversation) => conversation.messages.map((message, index, all) => ({ id: message.id, conversationId: conversation.id, editedFromMessageId: message.editedFromMessageId, regenerated: message.role === 'assistant' && Boolean(all[index - 1]?.editedFromMessageId), role: message.role, text: message.content }))) }))
      })
      .catch((cause: unknown) => { if (!(cause instanceof DOMException && cause.name === 'AbortError')) setError(cause instanceof Error ? cause.message : 'Could not load conversation history.') })
      .finally(() => { if (!controller.signal.aborted) setLoadingHistory(false) })
    return () => controller.abort()
  }, [customer?.id])

  const customerId = customer?.id ?? ''
  const allMessages = customer ? conversations[customerId] ?? [] : []
  const activeConversationId = conversationIds[customerId] ?? ''
  const visibleEntries = allMessages.map((message, index) => ({ message, index })).filter(({ message }) => !message.conversationId || message.conversationId === activeConversationId)
  const messages = visibleEntries.map(({ message }) => message)
  const conversationsForCustomer = conversationList[customerId] ?? []
  const lastAssistant = [...messages].reverse().find((message) => message.role === 'assistant')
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
    const image = attachment
    const message = input.trim()
    if ((!message && !image) || !customerId || sending) return
    const selectedId = customerId
    const pendingId = crypto.randomUUID()
    setError('')
    setMemoryAlert('')
    setHandoffSummary('')
    setHandoffError('')
    setSending(true)
    setInput('')
    setConversations((current) => ({ ...current, [selectedId]: [...(current[selectedId] ?? []), { pendingId, role: 'user', text: message, ...(image ? { sentImage: { dataUrl: image.dataUrl, mediaType: image.mediaType } } : {}) }] }))
    try {
      const response = await fetch('/api/chat', {
        method: 'POST', credentials: 'same-origin', headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ message, ...(conversationIds[selectedId] ? { conversationId: conversationIds[selectedId] } : {}), ...(image ? { image: { dataUrl: image.dataUrl, mediaType: image.mediaType } } : {}) }),
      })
      const result = await response.json() as { answer?: string; conversationId?: string; userMessageId?: number; assistantMessageId?: number; memories?: Memory[]; recall?: RecallStatus; continuity?: ContinuityStatus; continuityIssues?: ContinuityIssue[]; issueRetention?: IssueRetention; image?: { mediaType: string; analyzed: boolean; fromEarlierTurn?: boolean }; retention?: Retention; error?: string }
      if (response.status === 401) { setCustomer(null); setError('Your sign-in session expired. Please sign in again.') }
      if (response.status === 503) setMemoryAlert(result.error ?? 'Customer memory is unavailable.')
      if (!response.ok) throw new Error(result.error ?? 'The support request failed.')
      if (image) { setAttachment(null); releaseImagePreview(image) }
      if (result.conversationId) {
        setConversationIds((current) => ({ ...current, [selectedId]: result.conversationId! }))
        setConversationList((current) => {
          const existing = current[selectedId] ?? []
          const found = existing.find((item) => item.id === result.conversationId)
          const entry: ConversationSummary = { id: result.conversationId!, title: conversationTitle([{ role: 'user', content: message || 'Image attachment' }]), lastActivity: new Date().toISOString(), messageCount: (found?.messageCount ?? 0) + 2 }
          return { ...current, [selectedId]: found ? existing.map((item) => item.id === result.conversationId ? entry : item) : [...existing, entry] }
        })
      }
      setConversations((current) => ({ ...current, [selectedId]: [...(current[selectedId] ?? []).map((item) => item.pendingId === pendingId ? { ...item, id: result.userMessageId, conversationId: result.conversationId, pendingId: undefined } : item), { id: result.assistantMessageId, conversationId: result.conversationId, role: 'assistant', text: result.answer ?? 'The support response was empty.', memories: result.memories ?? [], recallStatus: result.recall ?? { available: true, count: result.memories?.length ?? 0 }, continuityStatus: result.continuity ?? { available: false, count: 0 }, continuityIssues: result.continuityIssues ?? [], issueRetention: result.issueRetention, image: result.image, retention: result.retention ?? { saved: false, error: 'Memory status was not returned by the server.' } }] }))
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
      const result = await response.json() as { answer?: string; conversationId?: string; userMessageId?: number; assistantMessageId?: number; memories?: Memory[]; recall?: RecallStatus; continuity?: ContinuityStatus; continuityIssues?: ContinuityIssue[]; issueRetention?: IssueRetention; image?: { mediaType: string; analyzed: boolean; fromEarlierTurn?: boolean }; retention?: Retention; error?: string }
      if (response.status === 401) { setCustomer(null); setError('Your sign-in session expired. Please sign in again.') }
      if (!response.ok) throw new Error(result.error ?? 'The edited request could not be submitted.')
      setConversations((current) => ({ ...current, [customerId]: [...(current[customerId] ?? []), { id: result.userMessageId, conversationId: result.conversationId, editedFromMessageId: original.id, role: 'user', text: edited }, { id: result.assistantMessageId, conversationId: result.conversationId, regenerated: true, role: 'assistant', text: result.answer ?? 'The support response was empty.', memories: result.memories ?? [], recallStatus: result.recall ?? { available: true, count: result.memories?.length ?? 0 }, continuityStatus: result.continuity ?? { available: false, count: 0 }, continuityIssues: result.continuityIssues ?? [], issueRetention: result.issueRetention, retention: result.retention ?? { saved: false, error: 'Memory status was not returned by the server.' } }] }))
      if (result.conversationId) setConversationList((current) => {
        const existing = current[customerId] ?? []
        const found = existing.find((item) => item.id === result.conversationId)
        const entry: ConversationSummary = { id: result.conversationId!, title: conversationTitle([{ role: 'user', content: edited }]), lastActivity: new Date().toISOString(), messageCount: (found?.messageCount ?? 0) + 2 }
        return { ...current, [customerId]: found ? existing.map((item) => item.id === result.conversationId ? entry : item) : [...existing, entry] }
      })
      setEditingMessageId(null)
      setEditDraft('')
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'The edited request could not be submitted.')
    } finally { setSending(false) }
  }

  async function sendGuestMessage(event: FormEvent) {
    event.preventDefault()
    const image = attachment
    const contextImage = [...guestMessages].reverse().find((item) => item.image)?.image
    const sentImage = image ?? contextImage
    const message = guestInput.trim()
    if ((!message && !sentImage) || guestSending) return
    setGuestMessages((current) => [...current, { role: 'user', text: message, ...(sentImage ? { image: { dataUrl: sentImage.dataUrl, mediaType: sentImage.mediaType } } : {}) }])
    setGuestInput('')
    setGuestSending(true)
    setError('')
    setHandoffSummary('')
    setHandoffError('')
    try {
      const response = await fetch('/api/guest/chat', { method: 'POST', credentials: 'same-origin', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ message, image: sentImage ? { dataUrl: sentImage.dataUrl, mediaType: sentImage.mediaType } : undefined }) })
      const result = await response.json() as { answer?: string; error?: string }
      if (!response.ok) throw new Error(result.error ?? 'General question could not be answered.')
      setGuestMessages((current) => [...current, { role: 'assistant', text: result.answer ?? 'No response was returned.' }])
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'General question could not be answered.')
    } finally { setGuestSending(false); releaseImagePreview(image); setAttachment(null) }
  }

  async function copyGuestAnswer(index: number, text: string) {
    try {
      await navigator.clipboard.writeText(text)
      setGuestCopiedIndex(index)
      window.setTimeout(() => setGuestCopiedIndex(null), 1500)
    } catch { setError('Could not copy this answer. Check clipboard permissions and try again.') }
  }

  async function copyAnswer(message: ChatMessage) {
    if (!message.id) return
    try {
      await navigator.clipboard.writeText(message.text)
      setCopiedMessageId(message.id)
      window.setTimeout(() => setCopiedMessageId(null), 1500)
    } catch { setError('Could not copy this answer. Check clipboard permissions and try again.') }
  }

  async function attachImage(event: ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0]
    event.target.value = ''
    if (!file) return
    setError('')
    const result = await validateImageFile(file)
    if (result.ok === false) {
      setError(result.error)
      return
    }
    releaseImagePreview(attachment)
    setAttachment(result.image)
  }

  function removeAttachment() {
    releaseImagePreview(attachment)
    setAttachment(null)
  }

  function selectConversation(conversationId: string) {
    setConversationIds((current) => ({ ...current, [customerId]: conversationId }))
    setHistoryMenuId(null)
    setActiveMenuOpen(false)
    setHandoffSummary('')
    setHandoffError('')
    setEditingMessageId(null)
  }

  async function deleteConversation(conversationId: string) {
    const selectedId = customerId
    if (!selectedId || managingConversation) return
    setManagingConversation(true)
    setError('')
    try {
      const response = await fetch(`/api/customers/${encodeURIComponent(selectedId)}/conversations/${encodeURIComponent(conversationId)}`, { method: 'DELETE', credentials: 'same-origin' })
      const result = await response.json().catch(() => ({})) as { error?: string }
      if (response.status === 401) { setCustomer(null); setError('Your sign-in session expired. Please sign in again.') }
      if (!response.ok) throw new Error(result.error ?? 'The conversation could not be deleted.')
      const remaining = conversationsForCustomer.filter((item) => item.id !== conversationId)
      setConversationList((current) => ({ ...current, [selectedId]: remaining }))
      setConversations((current) => ({ ...current, [selectedId]: (current[selectedId] ?? []).filter((item) => item.conversationId !== conversationId) }))
      setConversationIds((current) => current[selectedId] === conversationId ? { ...current, [selectedId]: remaining.at(-1)?.id ?? '' } : current)
      setHandoffSummary('')
      setHandoffError('')
      setEditingMessageId(null)
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'The conversation could not be deleted.')
    } finally {
      setManagingConversation(false)
      setConfirmation(null)
    }
  }

  async function clearCurrentConversation() {
    const selectedId = customerId
    const conversationId = conversationIds[selectedId]
    if (!selectedId || !conversationId || managingConversation) return
    setManagingConversation(true)
    setError('')
    try {
      const response = await fetch(`/api/conversations/${encodeURIComponent(conversationId)}/clear`, { method: 'POST', credentials: 'same-origin' })
      const result = await response.json().catch(() => ({})) as { error?: string }
      if (response.status === 401) { setCustomer(null); setError('Your sign-in session expired. Please sign in again.') }
      if (!response.ok) throw new Error(result.error ?? 'The conversation could not be cleared.')
      setConversations((current) => ({ ...current, [selectedId]: (current[selectedId] ?? []).filter((item) => item.conversationId !== conversationId) }))
      setConversationList((current) => ({ ...current, [selectedId]: (current[selectedId] ?? []).map((item) => item.id === conversationId ? { ...item, title: 'Empty conversation', lastActivity: new Date().toISOString(), messageCount: 0 } : item) }))
      setHandoffSummary('')
      setHandoffError('')
      setEditingMessageId(null)
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'The conversation could not be cleared.')
    } finally {
      setManagingConversation(false)
      setConfirmation(null)
    }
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
          <div className="guest-heading"><div><span className="eyebrow">GUEST ACCESS</span><h1>General help, no account needed.</h1><p>Guest questions are not saved to customer history or memory.</p></div><div className="guest-actions"><div className="handoff-action-wrap"><button className="handoff-action" disabled={guestSending || handoffLoading || !guestMessages.some((message) => message.role === 'user')} onClick={() => void prepareHandoffSummary()}>{handoffLoading ? 'Preparing…' : 'Prepare Handoff Summary'}</button>{guestSending ? <span className="handoff-hint">Wait for the current reply to finish.</span> : !guestMessages.some((message) => message.role === 'user') && <span className="handoff-hint">Send a message first to prepare a summary.</span>}</div><button className="logout-button" onClick={() => { removeAttachment(); setMemoryAlert(''); setGuestMode(false); setGuestMessages([]); setGuestCopiedIndex(null); setError(''); setHandoffSummary(''); setHandoffError('') }}>Sign in</button></div></div>
          <FaqSection query={faqQuery} onQuery={setFaqQuery} faqs={faqs} loading={faqLoading} />
          <div className="guest-transcript" aria-live="polite">{guestMessages.map((message, index) => <article className={`guest-message ${message.role}`} key={`${index}-${message.text.slice(0, 12)}`}><strong>{message.role === 'assistant' ? 'RecallDesk' : 'You'}</strong><div>{message.role === 'assistant' ? <ReactMarkdown>{message.text}</ReactMarkdown> : <>{message.image && <img className="message-image" src={message.image.dataUrl} alt="Attached image" />}{message.text}</>}</div>{message.role === 'assistant' && <div className="message-actions"><SpeechControl text={message.text} /><IconButton label={guestCopiedIndex === index ? 'Answer copied' : 'Copy answer'} className="copy-button" aria-pressed={guestCopiedIndex === index} onClick={() => void copyGuestAnswer(index, message.text)}>{guestCopiedIndex === index ? <Check size={14} aria-hidden="true" /> : <Copy size={14} aria-hidden="true" />}</IconButton></div>}</article>)}{guestSending && <p className="faq-empty">Preparing a general answer...</p>}</div>
          <HandoffPanel summary={handoffSummary} loading={handoffLoading} error={handoffError} copied={handoffCopied} onCopy={() => void copyPreparedSummary()} onClose={() => { setHandoffSummary(''); setHandoffError('') }} />
          {error && <div className="inline-error" role="alert">{error}</div>}
          <form className="composer auth-composer guest-composer" onSubmit={(event) => void sendGuestMessage(event)}>
            <input ref={imageInputRef} type="file" accept="image/jpeg,image/png,image/webp" className="visually-hidden" aria-label="Choose an image attachment" onChange={(event) => void attachImage(event)} />
            <div className="composer-row">{attachment && <div className="attachment-preview"><img src={attachment.previewUrl} alt="Selected attachment preview" /><span>Image ready to send</span><IconButton label="Remove attachment" onClick={removeAttachment}><X size={14} aria-hidden="true" /></IconButton></div>}<input value={guestInput} onChange={(event) => setGuestInput(event.target.value)} placeholder="Ask a general support question..." aria-label="Guest question" disabled={guestSending} /><IconButton label="Attach image" className="attach-button" disabled={guestSending} onClick={() => imageInputRef.current?.click()}><ImageIcon size={16} aria-hidden="true" /></IconButton><VoiceInput guest disabled={guestSending} onTranscript={setGuestInput} /><button type="submit" className="send-button" disabled={guestSending || (!guestInput.trim() && !attachment)} aria-label="Send guest question" title="Send guest question"><Send size={16} aria-hidden="true" /></button></div>
          </form>
          <p className="guest-signin-note">Sign in for personalized answers based on your private customer history.</p>
        </div>
      </section> : !customer ? <section className="auth-gate" id="top">
        <form className="login-card" onSubmit={(event) => void login(event)}>
          <span className="eyebrow">DEMO SIGN IN</span><h1>Welcome back.</h1><p>Choose your demo customer and enter the server-configured password.</p>
          <label>DEMO CUSTOMER<select value={loginCustomerId} onChange={(event) => setLoginCustomerId(event.target.value)}>{demoCustomers.map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}</select></label>
          <label>PASSWORD<input type="password" value={password} onChange={(event) => setPassword(event.target.value)} autoComplete="current-password" required /></label>
          {error && <div className="inline-error login-error" role="alert">{error}</div>}
          <button type="submit" className="login-submit" disabled={!password}>Sign in</button>
          <button type="button" className="guest-link" onClick={() => { removeAttachment(); setMemoryAlert(''); setError(''); setHandoffSummary(''); setHandoffError(''); setGuestCopiedIndex(null); setGuestMode(true) }}>Explore FAQs and ask a general guest question</button>
        </form>
      </section> : <section className="workspace" id="top">
        <div className="chat-column">
          <div className="page-heading"><div><span className="eyebrow">CUSTOMER SUPPORT</span><h1>Good support remembers.</h1><p>Every conversation gets more useful with customer history.</p></div></div>
          <section className="chat-card" aria-label="Customer support conversation">
            <div className="chat-card-header"><div className="avatar">{selectedCustomer?.name.slice(0, 1) ?? '-'}</div><div><strong>{selectedCustomer?.name ?? 'Connecting...'}</strong><span>Customer conversation</span></div><div className="handoff-action-wrap"><button className="handoff-action" disabled={sending || loadingHistory || handoffLoading || !conversationIds[customerId] || !messages.some((message) => message.role === 'user')} onClick={() => void prepareHandoffSummary()}>{handoffLoading ? 'Preparing…' : 'Prepare Handoff Summary'}</button>{sending ? <span className="handoff-hint">Wait for the current reply to finish.</span> : loadingHistory ? <span className="handoff-hint">Loading conversation history…</span> : !messages.some((message) => message.role === 'user') ? <span className="handoff-hint">Send a message first to prepare a summary.</span> : !conversationIds[customerId] && <span className="handoff-hint">Wait until the conversation is saved.</span>}</div><div className="header-menu-wrap"><IconButton label="More conversation actions" className="header-icon-button" aria-expanded={activeMenuOpen} onClick={() => setActiveMenuOpen((open) => !open)}><MoreHorizontal size={17} aria-hidden="true" /></IconButton>{activeMenuOpen && <div className="action-menu header-menu" role="menu"><button type="button" role="menuitem" disabled={sending || loadingHistory || managingConversation || !activeConversationId || messages.length === 0} onClick={() => { setActiveMenuOpen(false); setConfirmation({ kind: 'clear', title: 'Clear this conversation?', description: 'All messages in the currently selected conversation will be removed. Saved customer memories are not deleted, and other conversations stay unchanged.', confirmLabel: 'Clear chat' }) }}><Trash2 size={14} aria-hidden="true" /> Clear conversation</button></div>}</div></div>
            <details className="history-panel">
              <summary>Conversation history <span className="history-count">{conversationsForCustomer.length}</span></summary>
              {loadingHistory ? <p className="history-empty">Loading conversations…</p> : conversationsForCustomer.length ? <>
                <ul className="history-list">{conversationsForCustomer.map((item) => <li key={item.id} className={item.id === activeConversationId ? 'active' : ''}>
                  <IconButton label={`Delete conversation: ${item.title}`} className="history-delete" disabled={sending || managingConversation} onClick={() => { setHistoryMenuId(null); setConfirmation({ kind: 'delete', title: 'Delete this conversation?', description: 'This conversation and its messages will be removed. Saved customer memories are not deleted, and other conversations stay unchanged.', confirmLabel: 'Delete', conversationId: item.id }) }}><Trash2 size={14} aria-hidden="true" /></IconButton>
                  <button type="button" className="history-select" disabled={sending || managingConversation} onClick={() => selectConversation(item.id)}>
                    <span className="history-preview">{item.title}</span>
                    <span className="history-meta">{item.messageCount} messages{formatActivity(item.lastActivity) ? ` · ${formatActivity(item.lastActivity)}` : ''}</span>
                  </button>
                  <IconButton label="More conversation actions" className="history-more" aria-expanded={historyMenuId === item.id} disabled={sending || managingConversation} onClick={() => setHistoryMenuId((current) => current === item.id ? null : item.id)}><MoreHorizontal size={15} aria-hidden="true" /></IconButton>
                </li>)}</ul>
                {historyMenuId && conversationsForCustomer.some((item) => item.id === historyMenuId) && <div className="action-menu history-action-menu" role="menu">
                  <button type="button" role="menuitem" onClick={() => selectConversation(historyMenuId)}><Check size={14} aria-hidden="true" /> Open conversation</button>
                  <button type="button" role="menuitem" onClick={() => { setHistoryMenuId(null); setConfirmation({ kind: 'delete', title: 'Delete this conversation?', description: 'This conversation and its messages will be removed. Saved customer memories are not deleted, and other conversations stay unchanged.', confirmLabel: 'Delete', conversationId: historyMenuId }) }}><Trash2 size={14} aria-hidden="true" /> Delete conversation</button>
                </div>}
              </> : <p className="history-empty">No saved conversations yet.</p>}
            </details>
            <div className="message-list" aria-live="polite" ref={messageListRef}>
              {loadingHistory && <div className="empty-state">Loading saved conversations...</div>}
              {!loadingHistory && messages.length === 0 && <div className="empty-state"><div className="empty-icon"><MessageCircle size={26} aria-hidden="true" /></div><strong>Start a conversation</strong><span>Try "My order is delayed. What can you do?"</span></div>}
              {visibleEntries.map(({ message, index }) => <article className={`message-row ${message.role}`} key={message.id ?? message.pendingId ?? `${index}-${message.text.slice(0, 12)}`}>
                {message.role === 'assistant' && <div className="assistant-avatar">R</div>}
                <div className="message-content">{message.role === 'user' && editingMessageId === message.id ? <div className="edit-prompt"><textarea value={editDraft} onChange={(event) => setEditDraft(event.target.value)} aria-label="Edit your previous prompt" /><div><button disabled={sending || !editDraft.trim()} onClick={() => void resubmitEditedPrompt(index)}>Resubmit edited prompt</button><button disabled={sending} onClick={() => setEditingMessageId(null)}>Cancel</button></div></div> : <div className="bubble">{message.role === 'assistant' ? <ReactMarkdown>{message.text}</ReactMarkdown> : <>{message.sentImage && <img className="message-image" src={message.sentImage.dataUrl} alt="Attached image" />}{message.text}</>}</div>}
                  {message.role === 'user' && message.editedFromMessageId && <div className="message-badge">Edited and resubmitted</div>}
                  {message.role === 'user' && message.id && !message.pendingId && editingMessageId !== message.id && <IconButton label="Edit prompt" className="edit-button" disabled={sending} onClick={() => { setEditingMessageId(message.id!); setEditDraft(message.text) }}><Pencil size={14} aria-hidden="true" /></IconButton>}
                  {message.role === 'assistant' && message.regenerated && <div className="message-badge">Regenerated response</div>}
                  {message.role === 'assistant' && message.image?.analyzed && <div className="message-badge">{message.image.fromEarlierTurn ? 'Earlier image context reviewed' : 'Image attachment reviewed'}</div>}
                  {message.role === 'assistant' && <div className="message-controls">
                    <div className="message-actions"><SpeechControl text={message.text} />{message.id && <IconButton label={copiedMessageId === message.id ? 'Answer copied' : 'Copy answer'} className="copy-button" aria-pressed={copiedMessageId === message.id} onClick={() => void copyAnswer(message)}>{copiedMessageId === message.id ? <Check size={14} aria-hidden="true" /> : <Copy size={14} aria-hidden="true" />}</IconButton>}</div>
                    {message.retention && <div className={`save-status ${message.retention.saved ? 'saved' : 'not-saved'}`}><span>{message.retention.saved ? <Check size={11} aria-hidden="true" /> : '!'}</span>{message.retention.saved ? 'Saved to customer memory' : message.retention.error}</div>}
                    {!message.feedback && <div className="outcome-actions"><span>Was this helpful?</span><IconButton label="This response worked" disabled={sending} onClick={() => void recordFeedback(index, 'solution_worked')}><ThumbsUp size={14} aria-hidden="true" /></IconButton><IconButton label="This response did not solve the issue" disabled={sending} onClick={() => void recordFeedback(index, 'solution_failed')}><ThumbsDown size={14} aria-hidden="true" /></IconButton></div>}
                    {message.feedback && <div className={`save-status ${message.feedback.saved ? 'saved' : 'not-saved'}`}>{message.feedback.saving ? 'Saving feedback to customer memory...' : message.feedback.saved ? `Feedback saved: ${message.feedback.outcome === 'solution_failed' ? 'solution failed' : 'solution worked'}` : message.feedback.error}</div>}
                  </div>}
                </div>
              </article>)}
              {sending && <div className="thinking"><span className="assistant-avatar">R</span><span className="typing"><i /><i /><i /></span><span>Checking customer history...</span></div>}
            </div>
            <HandoffPanel summary={handoffSummary} loading={handoffLoading} error={handoffError} copied={handoffCopied} onCopy={() => void copyPreparedSummary()} onClose={() => { setHandoffSummary(''); setHandoffError('') }} />
            {error && <div className="inline-error" role="alert">{error}</div>}
            <form className="composer auth-composer" onSubmit={(event) => void sendMessage(event)}>
              <input ref={imageInputRef} type="file" accept="image/jpeg,image/png,image/webp" className="visually-hidden" aria-label="Choose an image attachment" onChange={(event) => void attachImage(event)} />
              <div className="composer-row">{attachment && <div className="attachment-preview"><img src={attachment.previewUrl} alt="Selected attachment preview" /><span>Image ready to send</span><IconButton label="Remove attachment" onClick={removeAttachment}><X size={14} aria-hidden="true" /></IconButton></div>}<input value={input} onChange={(event) => setInput(event.target.value)} placeholder="Tell us what's going on..." aria-label="Your message" disabled={sending || loadingHistory} /><IconButton label="Attach image" className="attach-button" disabled={sending || loadingHistory} onClick={() => imageInputRef.current?.click()}><ImageIcon size={16} aria-hidden="true" /></IconButton><VoiceInput guest={false} disabled={sending || loadingHistory} onTranscript={setInput} /><button type="submit" className="send-button" disabled={sending || loadingHistory || (!input.trim() && !attachment)} aria-label="Send message" title="Send message"><Send size={16} aria-hidden="true" /></button></div>
            </form>
            <div className="composer-footnote">Responses are informed by this customer's saved support history.</div>
          </section>
        </div>
        <aside className="memory-card" aria-label="Memory activity">
          {memoryAlert && <div className="inline-error memory-alert" role="alert">{memoryAlert}</div>}
          <MemoryActivityPanel message={lastAssistant}><FaqSection query={faqQuery} onQuery={setFaqQuery} faqs={faqs} loading={faqLoading} /></MemoryActivityPanel>
        </aside>
      </section>}
      {(historyMenuId || activeMenuOpen) && <button type="button" className="menu-dismiss" aria-label="Close action menu" onClick={() => { setHistoryMenuId(null); setActiveMenuOpen(false) }} />}
      {confirmation && <ConfirmDialog confirmation={confirmation} busy={managingConversation} onConfirm={() => { if (confirmation.kind === 'delete' && confirmation.conversationId) void deleteConversation(confirmation.conversationId); else void clearCurrentConversation() }} onCancel={() => { if (!managingConversation) setConfirmation(null) }} />}
      <footer>RecallDesk AI <span>|</span> Customer context, handled with care</footer>
    </main>
  )
}

export default App
