import express, { type NextFunction, type Request, type Response } from "express";
import { z } from "zod";
import { demoCustomers, getDemoCustomer, type DemoCustomerId } from "./customers/demoCustomers.js";
import { customerMemory } from "./services/hindsight.js";
import { generateGuestDraft, generateHandoffSummary, generateSupportDraft, transcribeCustomerAudio, UncertainTranscriptionLanguageError, type HandoffMessage, type ResponseLanguage } from "./services/groq.js";
import { searchFaq } from "./faq/knowledge.js";
import { createConversationStore, type ConversationStore, ConversationNotFoundError } from "./storage/conversationStore.js";
import { env } from "./config/env.js";
import { sanitizeSensitiveText } from "./services/sensitiveText.js";
import { createSessionToken, hashSessionToken, verifyDemoPassword } from "./services/demoAuth.js";

type ChatDependencies = {
  recall: (customerId: string, query: string) => Promise<Array<{ text: string; type: string }>>;
  retain: (customerId: string, content: string) => Promise<unknown>;
  generate: (message: string, memories: Array<{ text: string; type: string }>, language: ResponseLanguage) => Promise<string>;
  generateGuest?: (message: string, language: ResponseLanguage) => Promise<string>;
  summarizeHandoff?: (messages: HandoffMessage[]) => Promise<string>;
  store: ConversationStore;
  auth?: {
    passwordHashes: Partial<Record<DemoCustomerId, string>>;
    appOrigin: string;
    sessionTtlMs: number;
  };
};

type AuthenticatedRequest = Request & { authenticatedCustomerId?: DemoCustomerId };

const bodySchema = z.object({
  customerId: z.string().trim().min(1).optional(),
  message: z.string().trim().min(1).max(4000),
  outcome: z.enum(["unknown", "solution_failed", "solution_worked", "unresolved"]).default("unknown"),
  conversationId: z.string().uuid().optional(),
  // Kept for older callers; Groq determines reply language from the latest message.
  language: z.enum(["English", "Telugu", "Hindi"]).optional(),
  editOfMessageId: z.number().int().positive().optional(),
});
const guestChatSchema = z.object({ message: z.string().trim().min(1).max(4000), language: z.enum(["English", "Telugu", "Hindi"]).optional() }).strict();
const handoffConversationSchema = z.object({ conversationId: z.string().uuid() }).strict();
const guestHandoffSchema = z.object({
  messages: z.array(z.object({ role: z.enum(["user", "assistant"]), content: z.string().trim().min(1).max(4000) }).strict()).max(40).superRefine((messages, context) => {
    if (!messages.some((message) => message.role === "user")) context.addIssue({ code: "custom", message: "A customer message is required." });
    if (messages.reduce((total, message) => total + message.content.length, 0) > 20000) context.addIssue({ code: "custom", message: "Conversation is too long to summarize." });
  }),
}).strict();
const feedbackSchema = z.object({
  customerId: z.string().trim().min(1).optional(),
  conversationId: z.string().uuid(),
  messageId: z.number().int().positive(),
  outcome: z.enum(["solution_failed", "solution_worked"]),
}).strict();
const loginSchema = z.object({ customerId: z.string().trim().min(1), password: z.string().min(1).max(256) }).strict();
const sessionCookieName = "rd_session";

function readCookie(request: Request, name: string) {
  const cookieHeader = request.get("cookie") ?? "";
  const value = cookieHeader.split(";").map((part) => part.trim()).find((part) => part.startsWith(`${name}=`))?.slice(name.length + 1);
  return value && /^[A-Za-z0-9_-]{40,}$/.test(value) ? value : null;
}

function serializeSessionCookie(value: string, maxAgeSeconds: number, secure: boolean) {
  return `${sessionCookieName}=${value}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${maxAgeSeconds}${secure ? "; Secure" : ""}`;
}

function inferExplicitOutcome(message: string, submittedOutcome: z.infer<typeof bodySchema>["outcome"]) {
  if (submittedOutcome !== "unknown") return submittedOutcome;
  if (/\b(?:did not|didn't|does not|doesn't|has not|hasn't)\s+(?:work|help|resolve|change)|\b(?:still not solved|still unresolved|no improvement)\b/i.test(message)) return "solution_failed" as const;
  if (/\b(?:that worked|it worked|issue is resolved|problem is fixed)\b/i.test(message)) return "solution_worked" as const;
  return "unknown" as const;
}

const audioTypes = ["audio/webm", "audio/ogg", "audio/mp4", "audio/wav", "audio/mpeg", "audio/flac"];
const parseAudioBody = express.raw({ type: audioTypes, limit: "5mb" });

function hasExpectedAudioSignature(audio: Buffer, contentType: string) {
  if (contentType === "audio/webm") return audio.length >= 4 && audio.subarray(0, 4).equals(Buffer.from([0x1a, 0x45, 0xdf, 0xa3]));
  if (contentType === "audio/ogg") return audio.length >= 4 && audio.toString("ascii", 0, 4) === "OggS";
  if (contentType === "audio/wav") return audio.length >= 12 && audio.toString("ascii", 0, 4) === "RIFF" && audio.toString("ascii", 8, 12) === "WAVE";
  if (contentType === "audio/mp4") return audio.length >= 8 && audio.toString("ascii", 4, 8) === "ftyp";
  if (contentType === "audio/flac") return audio.length >= 4 && audio.toString("ascii", 0, 4) === "fLaC";
  if (contentType === "audio/mpeg") return audio.length >= 3 && (audio.toString("ascii", 0, 3) === "ID3" || (audio[0] === 0xff && (audio[1] & 0xe0) === 0xe0));
  return false;
}

export function createApp(dependencies: ChatDependencies = {
  recall: (customerId, query) => customerMemory.recall(customerId, query),
  retain: (customerId, content) => customerMemory.retain(customerId, content),
  generate: (message, memories, language) => generateSupportDraft(message, memories, language),
  generateGuest: (message, language) => generateGuestDraft(message, language),
  summarizeHandoff: (messages) => generateHandoffSummary(messages),
  store: createConversationStore(env.DATABASE_PATH),
}) {
  const app = express();
  const auth = dependencies.auth ?? {
    passwordHashes: {
      alice: env.DEMO_ALICE_PASSWORD_HASH,
      jordan: env.DEMO_JORDAN_PASSWORD_HASH,
      sam: env.DEMO_SAM_PASSWORD_HASH,
    },
    appOrigin: env.APP_ORIGIN,
    sessionTtlMs: env.DEMO_SESSION_TTL_HOURS * 60 * 60 * 1000,
  };
  const secureCookie = new URL(auth.appOrigin).protocol === "https:";

  const requireOrigin = (request: Request, response: Response, next: NextFunction) => {
    response.setHeader("Cache-Control", "no-store");
    const origin = request.get("origin");
    let matches = false;
    try { matches = Boolean(origin && new URL(origin).origin === new URL(auth.appOrigin).origin); } catch { matches = false; }
    if (!matches) {
      response.status(403).json({ error: "Request origin is not allowed." });
      return;
    }
    next();
  };

  const authenticate = (request: Request, response: Response, next: NextFunction) => {
    response.setHeader("Cache-Control", "no-store");
    const token = readCookie(request, sessionCookieName);
    if (!token) {
      response.status(401).json({ error: "Authentication is required." });
      return;
    }
    dependencies.store.cleanupExpiredSessions(Date.now());
    const session = dependencies.store.getSession(hashSessionToken(token), Date.now());
    if (!session || !getDemoCustomer(session.customerId)) {
      response.status(401).json({ error: "Authentication is required." });
      return;
    }
    (request as AuthenticatedRequest).authenticatedCustomerId = session.customerId as DemoCustomerId;
    next();
  };

  const customerFor = (request: Request) => (request as AuthenticatedRequest).authenticatedCustomerId!;

  app.disable("x-powered-by");
  app.use(express.json({ limit: "32kb" }));

  app.get("/api/health", (_request, response) => {
    response.status(200).json({ status: "ok" });
  });

  const transcribe = async (request: Request, response: Response) => {
    const contentType = (request.get("content-type") ?? "").split(";")[0].trim().toLowerCase();
    if (!audioTypes.includes(contentType)) {
      response.status(415).json({ error: "Use WebM, Ogg, MP4, WAV, MP3, or FLAC audio." });
      return;
    }
    if (!Buffer.isBuffer(request.body) || request.body.length === 0) {
      response.status(400).json({ error: "The recording is empty or invalid." });
      return;
    }
    if (!hasExpectedAudioSignature(request.body, contentType)) {
      response.status(400).json({ error: "The uploaded file is not valid audio in the declared format." });
      return;
    }
    try {
      const text = await transcribeCustomerAudio(request.body, contentType);
      if (!text) {
        response.status(422).json({ error: "No speech was recognized. Try speaking more clearly and record again." });
        return;
      }
      response.status(200).json({ text });
    } catch (error) {
      if (error instanceof UncertainTranscriptionLanguageError) {
        response.status(422).json({ error: "We could not confidently match the spoken language to the transcript. Please record again more clearly or type your message." });
        return;
      }
      console.error("Audio transcription failed.");
      response.status(502).json({ error: "The recording could not be transcribed. Please try again or type your message." });
    }
  };

  const audioBodyError = (error: Error & { status?: number }, _request: Request, response: Response, next: NextFunction) => {
    if (error.status === 413) {
      response.status(413).json({ error: "Recording is too large. Keep recordings under 5 MB and 60 seconds." });
      return;
    }
    next(error);
  };
  app.post("/api/guest/transcribe", requireOrigin, parseAudioBody, audioBodyError, (request: Request, response: Response) => void transcribe(request, response));
  app.post("/api/transcribe", requireOrigin, authenticate, parseAudioBody, audioBodyError, (request: Request, response: Response) => void transcribe(request, response));

  const prepareSummary = async (messages: HandoffMessage[], response: Response) => {
    if (!messages.some((message) => message.role === "user")) {
      response.status(422).json({ error: "There is not enough conversation history to prepare a handoff summary." });
      return;
    }
    try {
      const summary = await (dependencies.summarizeHandoff ?? generateHandoffSummary)(messages);
      response.status(200).json({ summary, preparedOnly: true });
    } catch {
      console.error("Handoff summary generation failed.");
      response.status(502).json({ error: "Could not prepare a handoff summary. Please try again." });
    }
  };

  app.post("/api/guest/handoff-summary", requireOrigin, async (request, response) => {
    const parsed = guestHandoffSchema.safeParse(request.body);
    if (!parsed.success) {
      response.status(400).json({ error: "Provide up to 40 conversation messages totaling no more than 20,000 characters." });
      return;
    }
    await prepareSummary(parsed.data.messages.map((message) => ({ ...message, content: sanitizeSensitiveText(message.content) })), response);
  });

  app.post("/api/handoff-summary", requireOrigin, authenticate, async (request, response) => {
    const parsed = handoffConversationSchema.safeParse(request.body);
    if (!parsed.success) {
      response.status(400).json({ error: "Provide a valid conversation ID." });
      return;
    }
    const customerId = customerFor(request);
    if (!dependencies.store.ownsConversation(customerId, parsed.data.conversationId)) {
      response.status(404).json({ error: "Conversation was not found for this customer." });
      return;
    }
    const conversation = dependencies.store.listConversations(customerId).find((item) => item.id === parsed.data.conversationId);
    if (!conversation) {
      response.status(404).json({ error: "Conversation was not found for this customer." });
      return;
    }
    const messages = conversation.messages.map((message) => ({ role: message.role, content: sanitizeSensitiveText(message.content) }));
    await prepareSummary(messages, response);
  });

  app.get("/api/faq", (request, response) => {
    const query = request.query.q;
    if (query !== undefined && (typeof query !== "string" || query.length > 160)) {
      response.status(400).json({ error: "FAQ search query must be 160 characters or fewer." });
      return;
    }
    response.json({ faqs: searchFaq(query ?? "") });
  });

  app.post("/api/guest/chat", requireOrigin, async (request, response) => {
    const parsed = guestChatSchema.safeParse(request.body);
    if (!parsed.success) {
      response.status(400).json({ error: "Provide a message between 1 and 4000 characters." });
      return;
    }
    try {
      const answer = sanitizeSensitiveText(await (dependencies.generateGuest ?? ((message, language) => generateGuestDraft(message, language)))(sanitizeSensitiveText(parsed.data.message), parsed.data.language ?? "English"));
      response.status(200).json({ answer, guest: true });
    } catch (error) {
      console.error("Guest response generation failed:", error);
      response.status(502).json({ error: "The general response could not be generated." });
    }
  });

  app.post("/api/auth/login", requireOrigin, (request, response) => {
    response.setHeader("Cache-Control", "no-store");
    const parsed = loginSchema.safeParse(request.body);
    if (!parsed.success || !getDemoCustomer(parsed.data.customerId)) {
      response.status(401).json({ error: "Invalid demo credentials." });
      return;
    }
    const { customerId, password } = parsed.data;
    const passwordHash = auth.passwordHashes[customerId as DemoCustomerId];
    if (!passwordHash) {
      response.status(503).json({ error: "Demo login is not configured on the server." });
      return;
    }
    if (!verifyDemoPassword(password, passwordHash)) {
      response.status(401).json({ error: "Invalid demo credentials." });
      return;
    }
    dependencies.store.cleanupExpiredSessions(Date.now());
    const token = createSessionToken();
    const expiresAt = Date.now() + auth.sessionTtlMs;
    dependencies.store.createSession({ tokenHash: hashSessionToken(token), customerId: customerId as DemoCustomerId, expiresAt });
    response.setHeader("Set-Cookie", serializeSessionCookie(token, Math.floor(auth.sessionTtlMs / 1000), secureCookie));
    response.status(200).json({ customerId, name: getDemoCustomer(customerId)!.displayName, expiresAt });
  });

  app.post("/api/auth/logout", requireOrigin, (request, response) => {
    const token = readCookie(request, sessionCookieName);
    if (token) dependencies.store.deleteSession(hashSessionToken(token));
    response.setHeader("Set-Cookie", serializeSessionCookie("", 0, secureCookie));
    response.status(204).end();
  });

  app.get("/api/auth/session", (request, response) => {
    response.setHeader("Cache-Control", "no-store");
    dependencies.store.cleanupExpiredSessions(Date.now());
    const token = readCookie(request, sessionCookieName);
    const session = token ? dependencies.store.getSession(hashSessionToken(token), Date.now()) : null;
    const customer = session ? getDemoCustomer(session.customerId) : null;
    if (!session || !customer) {
      response.json({ authenticated: false });
      return;
    }
    response.json({ authenticated: true, customerId: session.customerId, name: customer.displayName, expiresAt: session.expiresAt });
  });

  app.get("/api/customers", authenticate, (request, response) => {
    const customerId = customerFor(request);
    response.json({ customers: [{ id: customerId, name: getDemoCustomer(customerId)!.displayName }] });
  });

  app.get("/api/customers/:customerId/conversations", authenticate, (request, response) => {
    const customerId = customerFor(request);
    if (request.params.customerId !== customerId) {
      response.status(403).json({ error: "This customer is not available to the authenticated session." });
      return;
    }
    const conversations = dependencies.store.listConversations(customerId).map((conversation) => ({
      ...conversation,
      messages: conversation.messages.map((message) => ({ ...message, content: sanitizeSensitiveText(message.content) })),
    }));
    response.json({ conversations });
  });

  app.post("/api/chat", requireOrigin, authenticate, async (request, response) => {
    const parsed = bodySchema.safeParse(request.body);
    if (!parsed.success) {
      response.status(400).json({ error: "Provide a message between 1 and 4000 characters." });
      return;
    }

    const customerId = customerFor(request);
    const { message, conversationId: requestedConversationId } = parsed.data;
    const outcome = inferExplicitOutcome(message, parsed.data.outcome);
    if (parsed.data.customerId && parsed.data.customerId !== customerId) {
      response.status(403).json({ error: "This customer is not available to the authenticated session." });
      return;
    }
    if ((parsed.data.editOfMessageId !== undefined && !requestedConversationId) || (requestedConversationId && !dependencies.store.ownsConversation(customerId, requestedConversationId))) {
      response.status(404).json({ error: "Conversation was not found for this customer." });
      return;
    }
    if (parsed.data.editOfMessageId !== undefined && !dependencies.store.ownsUserMessage(customerId, requestedConversationId!, parsed.data.editOfMessageId)) {
      response.status(404).json({ error: "Original customer message was not found for this conversation." });
      return;
    }

    let memories: Array<{ text: string; type: string }>;
    try {
      memories = (await dependencies.recall(customerId, message)).map((memory) => ({ ...memory, text: sanitizeSensitiveText(memory.text) }));
    } catch (error) {
      console.error("Hindsight recall failed:", error);
      response.status(503).json({ error: "Customer memory is unavailable. No response was generated." });
      return;
    }

    let answer: string;
    try {
      answer = sanitizeSensitiveText(await dependencies.generate(sanitizeSensitiveText(message), memories, parsed.data.language ?? "English"));
    } catch (error) {
      console.error("Groq response generation failed:", error);
      response.status(502).json({ error: "The support response could not be generated." });
      return;
    }

    let persisted: ReturnType<ConversationStore["appendExchange"]>;
    try {
      persisted = dependencies.store.appendExchange(customerId, requestedConversationId, message, answer, parsed.data.editOfMessageId);
    } catch (error) {
      if (error instanceof ConversationNotFoundError) {
        response.status(404).json({ error: "Conversation was not found for this customer." });
        return;
      }
      console.error("Conversation persistence failed:", error);
      response.status(500).json({ error: "The conversation could not be saved." });
      return;
    }
    const retainedContent = [
      `Customer: ${message}`,
      `Assistant: ${answer}`,
      `Known outcome: ${outcome}`,
      ...(outcome === "solution_failed" ? [`Customer explicitly reports the prior solution failed: ${message}`] : []),
    ].join("\n");
    let retention: { saved: boolean; error?: string };
    try {
      await dependencies.retain(customerId, retainedContent);
      retention = { saved: true };
    } catch (error) {
      console.error("Hindsight retain failed:", error);
      retention = { saved: false, error: "This response was not saved to customer memory." };
    }

    response.status(200).json({
      ...persisted,
      answer,
      language: parsed.data.language,
      regenerated: parsed.data.editOfMessageId !== undefined,
      memories,
      retention,
    });
  });

  app.post("/api/feedback", requireOrigin, authenticate, async (request, response) => {
    const parsed = feedbackSchema.safeParse(request.body);
    if (!parsed.success) {
      response.status(400).json({ error: "Provide a valid customer, conversationId, persisted assistant messageId, and feedback outcome." });
      return;
    }
    const customerId = customerFor(request);
    const { conversationId, messageId, outcome } = parsed.data;
    if (parsed.data.customerId && parsed.data.customerId !== customerId) {
      response.status(403).json({ error: "This customer is not available to the authenticated session." });
      return;
    }
    const assistantResponse = dependencies.store.getAssistantMessage(customerId, conversationId, messageId);
    if (assistantResponse === null) {
      response.status(404).json({ error: "Persisted assistant message was not found for this customer and conversation." });
      return;
    }
    try {
      await dependencies.retain(customerId, [
        `Customer feedback outcome: ${outcome}`,
        `Prior assistant solution: ${assistantResponse}`,
      ].join("\n"));
      response.status(200).json({ saved: true });
    } catch (error) {
      console.error("Hindsight feedback retain failed:", error);
      response.status(503).json({ saved: false, error: "Feedback was not saved to customer memory." });
    }
  });

  return app;
}
