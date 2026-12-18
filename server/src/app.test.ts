import assert from "node:assert/strict";
import { test } from "node:test";
import { createApp } from "./app.js";
import { createConversationStore } from "./storage/conversationStore.js";
import { createDemoPasswordHash } from "./services/demoAuth.js";
import { formatIssueRecord } from "./services/issueMemory.js";

const testAuth = {
  passwordHashes: {
    alice: createDemoPasswordHash("alice-test-password", Buffer.alloc(16, 1)),
    jordan: createDemoPasswordHash("jordan-test-password", Buffer.alloc(16, 2)),
    sam: createDemoPasswordHash("sam-test-password", Buffer.alloc(16, 3)),
  },
  appOrigin: "http://localhost:5173",
  sessionTtlMs: 60 * 60 * 1000,
};
const authenticatedFetchCookies = new Map<string, string>();
const testOrigin = testAuth.appOrigin;

function testImage() {
  const signature = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3]);
  return { dataUrl: `data:image/png;base64,${signature.toString("base64")}`, mediaType: "image/png" as const };
}

function createTestApp(dependencies: Parameters<typeof createApp>[0]) {
  return createApp({ ...dependencies!, auth: testAuth });
}

async function apiFetch(input: string | URL, init: RequestInit = {}) {
  const url = new URL(input);
  const headers = new Headers(init.headers);
  if (init.method && init.method !== "GET" && !headers.has("origin")) headers.set("origin", testOrigin);
  const cookie = authenticatedFetchCookies.get(url.origin);
  if (cookie) headers.set("cookie", cookie);
  return globalThis.fetch(input, { ...init, headers });
}

async function withServer(app: ReturnType<typeof createApp>, run: (baseUrl: string) => Promise<void>, loginCustomer: "alice" | "jordan" | "sam" | null = "alice") {
  const server = app.listen(0, "127.0.0.1");
  await new Promise<void>((resolve) => server.once("listening", resolve));
  const address = server.address();
  if (!address || typeof address === "string") throw new Error("No server address");
  const baseUrl = `http://127.0.0.1:${address.port}`;
  let cookie: string | null = null;
  if (loginCustomer) {
    const login = await globalThis.fetch(`${baseUrl}/api/auth/login`, {
      method: "POST",
      headers: { "content-type": "application/json", origin: testOrigin },
      body: JSON.stringify({ customerId: loginCustomer, password: `${loginCustomer}-test-password` }),
    });
    assert.equal(login.status, 200);
    cookie = login.headers.get("set-cookie")?.split(";")[0] ?? null;
    assert.ok(cookie);
    authenticatedFetchCookies.set(new URL(baseUrl).origin, cookie!);
  }
  try {
    await run(baseUrl);
  } finally {
    authenticatedFetchCookies.delete(new URL(baseUrl).origin);
    await new Promise<void>((resolve, reject) => server.close((error) => error ? reject(error) : resolve()));
  }
}

const workingDependencies = () => ({
  async recall(customerId: string, query: string) {
    assert.equal(customerId, "alice");
    assert.ok(query);
    return [{ text: "The express shipping refund already failed.", type: "experience" }];
  },
  async generate(_message: string, memories: Array<{ text: string }>) {
    assert.match(memories[0].text, /already failed/);
    return "I will avoid repeating the failed refund and check the carrier status.";
  },
  async retain(_customerId: string, content: string) {
    assert.match(content, /Known outcome: solution_failed/);
  },
  store: createConversationStore(":memory:"),
});

test("health, customer list, and successful chat return real workflow status", async () => {
  let retainCount = 0;
  const dependencies = workingDependencies();
  const app = createTestApp({ ...dependencies, async retain(...args) { retainCount++; return dependencies.retain(...args); } });
  await withServer(app, async (base) => {
    const health = await apiFetch(`${base}/api/health`);
    assert.equal(health.status, 200);
    const customers = await apiFetch(`${base}/api/customers`).then((response) => response.json()) as { customers: Array<{ id: string; name: string }> };
    assert.equal(customers.customers.length, 1);
    assert.equal(customers.customers[0].id, "alice");
    assert.ok(customers.customers.every((customer) => !("bankId" in customer)));

    const response = await apiFetch(`${base}/api/chat`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ customerId: "alice", message: "My order is delayed", outcome: "solution_failed" }),
    });
    assert.equal(response.status, 200);
    const result = await response.json() as { answer: string; conversationId: string; userMessageId: number; assistantMessageId: number; memories: Array<{ text: string }>; retention: { saved: boolean }; recall: { available: boolean; count: number }; continuity: { available: boolean; count: number } };
    assert.match(result.conversationId, /^[0-9a-f-]{36}$/);
    assert.ok(Number.isInteger(result.userMessageId));
    assert.ok(Number.isInteger(result.assistantMessageId));
    assert.match(result.answer, /avoid repeating/);
    assert.equal(result.memories[0].text, "The express shipping refund already failed.");
    assert.deepEqual(result.retention, { saved: true });
    assert.deepEqual(result.recall, { available: true, count: 1 });
    assert.deepEqual(result.continuity, { available: false, count: 0 });
    assert.equal(retainCount, 1);
    const saved = await apiFetch(`${base}/api/customers/alice/conversations`).then((item) => item.json()) as { conversations: Array<{ id: string; messages: Array<{ id: number; role: string; content: string }> }> };
    assert.equal(saved.conversations[0].id, result.conversationId);
    assert.deepEqual(saved.conversations[0].messages.map((message) => message.role), ["user", "assistant"]);
    assert.deepEqual(saved.conversations[0].messages.map((message) => message.id), [result.userMessageId, result.assistantMessageId]);
  });
});

test("invalid chat request and unknown customer are rejected", async () => {
  const app = createTestApp(workingDependencies());
  await withServer(app, async (base) => {
    for (const [body, status] of [[{ customerId: "alice", message: " " }, 400], [{ customerId: "fake", message: "Help" }, 403], [{ customerId: "jordan", message: "Help" }, 403]] as const) {
      const response = await apiFetch(`${base}/api/chat`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
      assert.equal(response.status, status);
    }
  });
});

test("recall and Groq failures stop the workflow with honest errors", async () => {
  const recallApp = createTestApp({
    async recall() { throw new Error("Hindsight offline"); },
    async generate() { throw new Error("must not call Groq"); },
    async retain() { throw new Error("must not retain"); },
    store: createConversationStore(":memory:"),
  });
  const groqApp = createTestApp({
    async recall() { return []; },
    async generate() { throw new Error("Groq offline"); },
    async retain() { throw new Error("must not retain"); },
    store: createConversationStore(":memory:"),
  });
  for (const [app, status] of [[recallApp, 503], [groqApp, 502]] as const) {
    await withServer(app, async (base) => {
      const response = await apiFetch(`${base}/api/chat`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ customerId: "alice", message: "Help" }) });
      assert.equal(response.status, status);
    });
  }
});

test("retention failure returns generated answer and explicit unsaved status", async () => {
  const app = createTestApp({ ...workingDependencies(), async retain() { throw new Error("Hindsight unavailable"); } });
  await withServer(app, async (base) => {
    const response = await apiFetch(`${base}/api/chat`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ customerId: "alice", message: "My order is delayed" }) });
    assert.equal(response.status, 200);
    const result = await response.json() as { answer: string; retention: { saved: boolean; error: string } };
    assert.match(result.answer, /avoid repeating/);
    assert.equal(result.retention.saved, false);
    assert.match(result.retention.error, /not saved/);
  });
});

function feedbackFixture() {
  const store = createConversationStore(":memory:");
  const exchange = store.appendExchange("alice", undefined, "My order is delayed", "Try contacting the carrier.");
  return {
    store,
    body: { customerId: "alice", conversationId: exchange.conversationId, messageId: exchange.assistantMessageId, outcome: "solution_failed" },
  };
}

test("valid feedback retains the stored assistant response immediately", async () => {
  let recorded = "";
  const fixture = feedbackFixture();
  const app = createTestApp({
    async recall() { return []; },
    async generate() { return "Try contacting the carrier."; },
    async retain(_customerId, content) { recorded = content; },
    store: fixture.store,
  });
  await withServer(app, async (base) => {
    const response = await apiFetch(`${base}/api/feedback`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(fixture.body) });
    assert.equal(response.status, 200);
    assert.deepEqual(await response.json(), { saved: true });
    assert.match(recorded, /solution_failed/);
    assert.match(recorded, /Try contacting the carrier/);
  });
});

test("feedback rejects nonexistent or mismatched message references and customer mismatch", async () => {
  const fixture = feedbackFixture();
  const app = createTestApp({
    async recall() { return []; },
    async generate() { return "unused"; },
    async retain() { throw new Error("must not retain invalid feedback"); },
    store: fixture.store,
  });
  await withServer(app, async (base) => {
    const otherConversation = fixture.store.appendExchange("alice", undefined, "A separate issue", "Use the order support form.");
    const cases = [
      { ...fixture.body, messageId: 999999 },
      { ...fixture.body, conversationId: "00000000-0000-4000-8000-000000000000" },
      { ...fixture.body, messageId: otherConversation.assistantMessageId },
      { ...fixture.body, customerId: "jordan" },
      { ...fixture.body, messageId: fixture.store.appendExchange("alice", fixture.body.conversationId, "Another user turn", "Another assistant answer").userMessageId },
    ];
    for (const body of cases) {
      const response = await apiFetch(`${base}/api/feedback`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
      assert.equal(response.status, body.customerId === "jordan" ? 403 : 404);
      assert.equal((await response.json() as { saved?: boolean }).saved, undefined);
    }
  });
});

test("feedback rejects invalid outcomes and client-supplied fabricated response text", async () => {
  const fixture = feedbackFixture();
  let retainCount = 0;
  const app = createTestApp({
    async recall() { return []; },
    async generate() { return "unused"; },
    async retain() { retainCount++; },
    store: fixture.store,
  });
  await withServer(app, async (base) => {
    for (const body of [
      { ...fixture.body, outcome: "resolved" },
      { customerId: fixture.body.customerId, conversationId: fixture.body.conversationId, outcome: fixture.body.outcome },
      { ...fixture.body, assistantResponse: "Fabricated assistant response" },
    ]) {
      const response = await apiFetch(`${base}/api/feedback`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
      assert.equal(response.status, 400);
    }
    assert.equal(retainCount, 0);
  });
});

test("feedback retain failure is returned as failure", async () => {
  const fixture = feedbackFixture();
  const app = createTestApp({
    async recall() { return []; },
    async generate() { return "unused"; },
    async retain() { throw new Error("Hindsight offline"); },
    store: fixture.store,
  });
  await withServer(app, async (base) => {
    const response = await apiFetch(`${base}/api/feedback`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(fixture.body) });
    assert.equal(response.status, 503);
    assert.deepEqual(await response.json(), { saved: false, error: "Feedback was not saved to customer memory." });
  });
});

test("exact synthetic UUID is absent from recalled activity, Groq context, retained text, and API JSON", async () => {
  const uuid = "7f77fb7f-576a-458c-9bae-2fbc872b99e4";
  let groqContext = "";
  let retainedText = "";
  const app = createTestApp({
    async recall() { return [{ type: "experience", text: `Test memory had UUID ${uuid}` }]; },
    async generate(_message, memories) {
      groqContext = JSON.stringify(memories);
      return `The stored verification reference was ${uuid}. I checked it.`;
    },
    async retain(_customerId, content) { retainedText = content; },
    store: createConversationStore(":memory:"),
  });
  await withServer(app, async (base) => {
    const response = await apiFetch(`${base}/api/chat`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ customerId: "alice", message: "What should I do?" }) });
    const body = await response.text();
    assert.equal(response.status, 200);
    assert.doesNotMatch(groqContext, new RegExp(uuid));
    assert.doesNotMatch(retainedText, new RegExp(uuid));
    assert.doesNotMatch(body, new RegExp(uuid));
    assert.match(body, /redacted identifier/);
  });
});

test("failed 24-hour wait feedback and explanation are retained and passed into the next Groq turn", async () => {
  const retained: string[] = [];
  const fixture = feedbackFixture();
  let recalledForGroq = "";
  const app = createTestApp({
    async recall() { return retained.slice(-2).map((text) => ({ text, type: "experience" })); },
    async generate(_message, memories) {
      recalledForGroq = memories.map((memory) => memory.text).join("\n");
      return "Since waiting did not work, contact the seller for a delivery investigation.";
    },
    async retain(_customerId, content) { retained.push(content); },
    store: fixture.store,
  });
  await withServer(app, async (base) => {
    const feedbackBody = { ...fixture.body, messageId: fixture.store.appendExchange("alice", fixture.body.conversationId, "What should I do?", "Wait 24 hours for delivery.").assistantMessageId };
    const feedback = await apiFetch(`${base}/api/feedback`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(feedbackBody) });
    assert.equal(feedback.status, 200);
    assert.match(retained[0], /solution_failed/);
    assert.match(retained[0], /Wait 24 hours/);

    const chat = await apiFetch(`${base}/api/chat`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ customerId: "alice", message: "The seller asked me to wait 24 hours, but that did not work. What should I do?" }) });
    assert.equal(chat.status, 200);
    assert.match(recalledForGroq, /solution_failed/);
    assert.match(recalledForGroq, /Wait 24 hours/);
    assert.match(retained.at(-1) ?? "", /Known outcome: solution_failed/);
    assert.match(retained.at(-1) ?? "", /prior solution failed/i);
  });
});

test("conversation history API redacts UUIDs from legacy SQLite responses", async () => {
  const uuid = "7f77fb7f-576a-458c-9bae-2fbc872b99e4";
  const store = createConversationStore(":memory:");
  store.appendExchange("alice", undefined, "My order is delayed", `The old response accidentally included ${uuid}`);
  const app = createTestApp({ ...workingDependencies(), store });
  await withServer(app, async (base) => {
    const response = await apiFetch(`${base}/api/customers/alice/conversations`);
    const body = await response.text();
    assert.equal(response.status, 200);
    assert.doesNotMatch(body, new RegExp(uuid));
    assert.match(body, /redacted identifier/);
  });
});

test("demo login verifies passwords, reports session, and logout revokes it", async () => {
  const app = createTestApp({ ...workingDependencies() });
  await withServer(app, async (base) => {
    const wrong = await globalThis.fetch(`${base}/api/auth/login`, { method: "POST", headers: { "content-type": "application/json", origin: testOrigin }, body: JSON.stringify({ customerId: "alice", password: "wrong-password" }) });
    assert.equal(wrong.status, 401);
    const login = await globalThis.fetch(`${base}/api/auth/login`, { method: "POST", headers: { "content-type": "application/json", origin: testOrigin }, body: JSON.stringify({ customerId: "alice", password: "alice-test-password" }) });
    assert.equal(login.status, 200);
    const cookie = login.headers.get("set-cookie")?.split(";")[0];
    assert.match(login.headers.get("set-cookie") ?? "", /HttpOnly; SameSite=Lax/);
    assert.ok(cookie);
    const status = await globalThis.fetch(`${base}/api/auth/session`, { headers: { cookie: cookie! } }).then((response) => response.json()) as { authenticated: boolean; customerId: string; expiresAt: number };
    assert.equal(status.authenticated, true);
    assert.equal(status.customerId, "alice");
    assert.ok(status.expiresAt > Date.now());
    const logout = await globalThis.fetch(`${base}/api/auth/logout`, { method: "POST", headers: { cookie: cookie!, origin: testOrigin } });
    assert.equal(logout.status, 204);
    const revoked = await globalThis.fetch(`${base}/api/customers/alice/conversations`, { headers: { cookie: cookie! } });
    assert.equal(revoked.status, 401);
  });
});

test("protected APIs require a session and reject forged customer IDs before provider calls", async () => {
  let providerCalls = 0;
  const fixture = feedbackFixture();
  const app = createTestApp({
    async recall() { providerCalls++; return []; },
    async generate() { providerCalls++; return "unused"; },
    async retain() { providerCalls++; },
    store: fixture.store,
  });
  await withServer(app, async (base) => {
    assert.equal((await globalThis.fetch(`${base}/api/health`)).status, 200);
    assert.equal((await globalThis.fetch(`${base}/api/customers`)).status, 401);
    assert.equal((await globalThis.fetch(`${base}/api/customers/alice/conversations`)).status, 401);
    const unauthChat = await globalThis.fetch(`${base}/api/chat`, { method: "POST", headers: { "content-type": "application/json", origin: testOrigin }, body: JSON.stringify({ customerId: "alice", message: "Help" }) });
    assert.equal(unauthChat.status, 401);
    const unauthFeedback = await globalThis.fetch(`${base}/api/feedback`, { method: "POST", headers: { "content-type": "application/json", origin: testOrigin }, body: JSON.stringify(fixture.body) });
    assert.equal(unauthFeedback.status, 401);
    const forgedChat = await apiFetch(`${base}/api/chat`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ customerId: "jordan", message: "Help" }) });
    assert.equal(forgedChat.status, 403);
    const forgedHistory = await apiFetch(`${base}/api/customers/jordan/conversations`);
    assert.equal(forgedHistory.status, 403);
    const forgedFeedback = await apiFetch(`${base}/api/feedback`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ ...fixture.body, customerId: "jordan" }) });
    assert.equal(forgedFeedback.status, 403);
    assert.equal(providerCalls, 0);
  });
});

test("Jordan session can read only Jordan history", async () => {
  const store = createConversationStore(":memory:");
  store.appendExchange("alice", undefined, "Alice private issue", "Alice response");
  store.appendExchange("jordan", undefined, "Jordan private issue", "Jordan response");
  const app = createTestApp({ ...workingDependencies(), store });
  await withServer(app, async (base) => {
    const customers = await apiFetch(`${base}/api/customers`).then((response) => response.json()) as { customers: Array<{ id: string }> };
    assert.deepEqual(customers.customers.map((item) => item.id), ["jordan"]);
    const ownHistory = await apiFetch(`${base}/api/customers/jordan/conversations`).then((response) => response.json()) as { conversations: Array<{ messages: Array<{ content: string }> }> };
    assert.match(ownHistory.conversations[0].messages[0].content, /Jordan private issue/);
    assert.equal((await apiFetch(`${base}/api/customers/alice/conversations`)).status, 403);
  }, "jordan");
});

test("HTTPS deployment origin sets the Secure cookie attribute", async () => {
  const app = createApp({ ...workingDependencies(), auth: { ...testAuth, appOrigin: "https://recall.example" } });
  await withServer(app, async (base) => {
    const login = await globalThis.fetch(`${base}/api/auth/login`, { method: "POST", headers: { "content-type": "application/json", origin: "https://recall.example" }, body: JSON.stringify({ customerId: "alice", password: "alice-test-password" }) });
    assert.equal(login.status, 200);
    assert.match(login.headers.get("set-cookie") ?? "", /; Secure/);
  }, null);
});

test("wrong Origin is rejected on login and state-changing APIs", async () => {
  const app = createTestApp(workingDependencies());
  await withServer(app, async (base) => {
    const login = await globalThis.fetch(`${base}/api/auth/login`, { method: "POST", headers: { "content-type": "application/json", origin: "https://attacker.example" }, body: JSON.stringify({ customerId: "alice", password: "alice-test-password" }) });
    assert.equal(login.status, 403);
    const chat = await apiFetch(`${base}/api/chat`, { method: "POST", headers: { origin: "https://attacker.example", "content-type": "application/json" }, body: JSON.stringify({ customerId: "alice", message: "Help" }) });
    assert.equal(chat.status, 403);
  }, null);
});

test("FAQ search is public, bounded, and returns editable-source answers", async () => {
  const app = createTestApp(workingDependencies());
  await withServer(app, async (base) => {
    const matches = await apiFetch(`${base}/api/faq?q=tracking`).then((response) => response.json()) as { faqs: Array<{ question: string; answer: string }> };
    assert.ok(matches.faqs.length >= 1);
    assert.ok(matches.faqs.some((faq) => /tracking/i.test(`${faq.question} ${faq.answer}`)));
    const invalid = await apiFetch(`${base}/api/faq?q=${"x".repeat(161)}`);
    assert.equal(invalid.status, 400);
  }, null);
});

test("guest chat calls only the guest generator and never recall, retain, or persist", async () => {
  let recalled = false;
  let retained = false;
  let guestLanguage = "";
  let seenKnowledge: string[] = [];
  const store = createConversationStore(":memory:");
  const app = createTestApp({
    async recall() { recalled = true; return []; },
    async generate() { throw new Error("authenticated generation must not run"); },
    async generateGuest(_message, language, knowledge) {
      guestLanguage = language;
      seenKnowledge = (knowledge ?? []).map((entry) => entry.question);
      return "General answer without account access.";
    },
    async retain() { retained = true; },
    store,
  });
  await withServer(app, async (base) => {
    const response = await apiFetch(`${base}/api/guest/chat`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ message: "How can I find tracking?", language: "Telugu" }) });
    assert.equal(response.status, 200);
    const result = await response.json() as { answer: string; guest: boolean; knowledgeSources: string[] };
    assert.equal(result.answer, "General answer without account access.");
    assert.equal(result.guest, true);
    assert.ok(result.knowledgeSources.includes("Where can I find order tracking information?"));
    assert.ok(result.knowledgeSources.every((title) => title.length > 0));
    assert.deepEqual(seenKnowledge, result.knowledgeSources);
    assert.equal(guestLanguage, "Telugu");
    assert.equal(recalled, false);
    assert.equal(retained, false);
    assert.deepEqual(store.listConversations("alice"), []);
    const forged = await apiFetch(`${base}/api/guest/chat`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ message: "Hi", customerId: "alice" }) });
    assert.equal(forged.status, 400);
  }, null);
});

test("authenticated image chat forwards a valid image without leaking raw data to Hindsight or history", async () => {
  const store = createConversationStore(":memory:");
  let seenImage: { dataUrl?: string; mediaType?: string } | undefined;
  let retained = "";
  const app = createTestApp({
    async recall() { return []; },
    async generate(_message, _memories, _language, _issues, _knowledge, image) { seenImage = image; return "I can see a cracked corner."; },
    async retain(_customerId, content) { retained = content; },
    store,
  });
  await withServer(app, async (base) => {
    const image = testImage();
    const response = await apiFetch(`${base}/api/chat`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ message: "What is damaged?", image }),
    });
    assert.equal(response.status, 200);
    const result = await response.json() as { answer: string; conversationId: string; image?: { mediaType: string; analyzed: boolean; fromEarlierTurn?: boolean } };
    assert.equal(result.answer, "I can see a cracked corner.");
    assert.deepEqual(result.image, { mediaType: "image/png", analyzed: true, fromEarlierTurn: false });
    assert.deepEqual(seenImage, image);
    assert.match(retained, /Raw image data was not retained/);
    assert.doesNotMatch(retained, /data:image|iVBORw0KGgo/);
    assert.deepEqual(store.getLatestConversationImage("alice", result.conversationId), image);
    const history = await apiFetch(`${base}/api/customers/alice/conversations`).then((item) => item.json()) as unknown;
    assert.doesNotMatch(JSON.stringify(history), /data:image|iVBORw0KGgo/);
  });
});

test("image-only chat uses an internal instruction without saving it as a user message", async () => {
  const store = createConversationStore(":memory:");
  let seenMessage = "";
  let seenImage: { dataUrl?: string } | undefined;
  let seenProductContext: string | undefined;
  let retained = "";
  const app = createTestApp({
    async recall() { return []; },
    async generate(message, _memories, _language, _issues, _knowledge, image, productContext) { seenMessage = message; seenImage = image; seenProductContext = productContext; return "The image shows a damaged corner."; },
    async retain(_customerId, content) { retained = content; },
    store,
  });
  await withServer(app, async (base) => {
    const image = testImage();
    const response = await apiFetch(`${base}/api/chat`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ image }) });
    assert.equal(response.status, 200);
    const result = await response.json() as { conversationId: string; productDiscovery?: unknown };
    assert.match(seenMessage, /attached an image without writing a question/i);
    assert.deepEqual(seenImage, image);
    assert.equal(seenProductContext, undefined);
    assert.equal(result.productDiscovery, undefined);
    assert.doesNotMatch(retained, /attached an image without writing a question/i);
    const history = await apiFetch(`${base}/api/customers/alice/conversations`).then((item) => item.json()) as { conversations: Array<{ id: string; messages: Array<{ role: string; content: string }> }> };
    const userMessages = history.conversations.find((item) => item.id === result.conversationId)?.messages.filter((item) => item.role === "user") ?? [];
    assert.equal(userMessages.length, 1);
    assert.equal(userMessages[0].content, "");
  });
});

test("follow-up in an image conversation replays the stored image without a new upload", async () => {
  const store = createConversationStore(":memory:");
  const seenImages: Array<{ dataUrl?: string } | undefined> = [];
  const seenProductContexts: Array<string | undefined> = [];
  const app = createTestApp({
    async recall() { return []; },
    async generate(_message, _memories, _language, _issues, _knowledge, image, productContext) { seenImages.push(image); seenProductContexts.push(productContext); return "Visual answer."; },
    async retain() {},
    store,
  });
  await withServer(app, async (base) => {
    const image = testImage();
    const first = await apiFetch(`${base}/api/chat`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ message: "What do you see?", image }) });
    const firstResult = await first.json() as { conversationId: string };
    const followUp = await apiFetch(`${base}/api/chat`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ message: "Is the corner chipped?", conversationId: firstResult.conversationId }) });
    assert.equal(followUp.status, 200);
    const followUpResult = await followUp.json() as { image?: { mediaType: string; analyzed: boolean; fromEarlierTurn?: boolean }; productDiscovery?: unknown };
    assert.deepEqual(followUpResult.image, { mediaType: "image/png", analyzed: true, fromEarlierTurn: true });
    assert.deepEqual(seenImages[1], image);
    assert.equal(followUpResult.productDiscovery, undefined);
    const fresh = await apiFetch(`${base}/api/chat`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ message: "Only text this time" }) });
    assert.equal(fresh.status, 200);
    const freshResult = await fresh.json() as { image?: unknown; productDiscovery?: unknown };
    assert.equal(freshResult.image, undefined);
    assert.equal(freshResult.productDiscovery, undefined);
    assert.equal(seenImages[2], undefined);
    assert.deepEqual(seenProductContexts, [undefined, undefined, undefined]);
  });
});

test("invalid image attachments are rejected with clear errors and never reach generation", async () => {
  const app = createTestApp({
    async recall() { return []; },
    async generate() { throw new Error("invalid image must not reach generation"); },
    async retain() { throw new Error("invalid image must not be retained"); },
    store: createConversationStore(":memory:"),
  });
  await withServer(app, async (base) => {
    const image = testImage();
    const cases = [
      { message: "Look", image: { ...image, mediaType: "image/gif" } },
      { message: "Look", image: { ...image, dataUrl: "data:image/png;base64,not-base64" } },
      { message: "Look", image: { ...image, dataUrl: "data:image/jpeg;base64," + image.dataUrl.split(",")[1] } },
    ];
    for (const body of cases) {
      const response = await apiFetch(`${base}/api/chat`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
      assert.equal(response.status, 400);
      assert.match(((await response.json()) as { error: string }).error, /image/i);
    }
  });
});

test("guest image chat forwards the image to the guest model without memory or persistence", async () => {
  const store = createConversationStore(":memory:");
  let seenImage: { dataUrl?: string } | undefined;
  const app = createTestApp({
    async recall() { throw new Error("guest must not recall"); },
    async generate() { throw new Error("guest must not use authenticated generation"); },
    async generateGuest(_message, _language, _knowledge, image) { seenImage = image; return "I can see a label."; },
    async retain() { throw new Error("guest must not retain"); },
    store,
  });
  await withServer(app, async (base) => {
    const image = testImage();
    const response = await apiFetch(`${base}/api/guest/chat`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ message: "What does the label say?", image }) });
    assert.equal(response.status, 200);
    const result = await response.json() as { answer: string; image?: { mediaType: string; analyzed: boolean } };
    assert.equal(result.answer, "I can see a label.");
    assert.deepEqual(result.image, { mediaType: "image/png", analyzed: true });
    assert.deepEqual(seenImage, image);
    assert.deepEqual(store.listConversations("alice"), []);
  }, null);
});

test("guest image-only chat sends an internal instruction and no user-authored text", async () => {
  let seenMessage = "";
  let seenImage: { dataUrl?: string } | undefined;
  const app = createTestApp({
    async recall() { throw new Error("guest must not recall"); },
    async generate() { throw new Error("guest must not use authenticated generation"); },
    async generateGuest(message, _language, _knowledge, image) { seenMessage = message; seenImage = image; return "I can see a damaged corner."; },
    async retain() { throw new Error("guest must not retain"); },
    store: createConversationStore(":memory:"),
  });
  await withServer(app, async (base) => {
    const image = testImage();
    const response = await apiFetch(`${base}/api/guest/chat`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ image }) });
    assert.equal(response.status, 200);
    assert.match(seenMessage, /attached an image without writing a question/i);
    assert.deepEqual(seenImage, image);
  }, null);
});

test("authenticated chat forwards selected language and edited prompts append a linked regeneration", async () => {
  const store = createConversationStore(":memory:");
  let seenLanguage: string | undefined;
  const app = createTestApp({
    async recall() { return []; },
    async generate(_message, _memories, language) { seenLanguage = language; return `Answer in ${language}.`; },
    async retain() {},
    store,
  });
  await withServer(app, async (base) => {
    const initial = await apiFetch(`${base}/api/chat`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ message: "Where is my order?", language: "Hindi" }) });
    const first = await initial.json() as { conversationId: string; userMessageId: number; answer: string };
    assert.equal(seenLanguage, "Hindi");
    const edit = await apiFetch(`${base}/api/chat`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ message: "Where can I check the order tracking page?", language: "Hindi", conversationId: first.conversationId, editOfMessageId: first.userMessageId }) });
    assert.equal(edit.status, 200);
    const regenerated = await edit.json() as { regenerated: boolean; answer: string };
    assert.equal(regenerated.regenerated, true);
    assert.match(regenerated.answer, /Hindi/);
    const saved = store.listConversations("alice")[0];
    assert.equal(saved.messages.length, 4);
    assert.equal(saved.messages[0].content, "Where is my order?");
    assert.equal(saved.messages[2].editedFromMessageId, first.userMessageId);
    assert.equal(saved.messages[2].content, "Where can I check the order tracking page?");
  });
});

test("guest handoff summary uses only submitted guest messages and never touches memory or persistence", async () => {
  let summaryMessages: Array<{ role: string; content: string }> = [];
  let summaryCalls = 0;
  let memoryCalls = 0;
  const store = createConversationStore(":memory:");
  const app = createTestApp({
    ...workingDependencies(), store,
    async recall() { memoryCalls++; return []; },
    async retain() { memoryCalls++; },
    async summarizeHandoff(messages) { summaryCalls++; summaryMessages = messages; return "Pasos fallidos: reiniciar no funcionó. Pendiente: confirmar detalles."; },
  });
  await withServer(app, async (base) => {
    const response = await apiFetch(`${base}/api/guest/handoff-summary`, {
      method: "POST", headers: { "content-type": "application/json" },
      body: JSON.stringify({ messages: [
        { role: "user", content: "Mi equipo no enciende." },
        { role: "assistant", content: "Prueba reiniciarlo." },
        { role: "user", content: "Ya lo reinicié y no funcionó." },
      ] }),
    });
    assert.equal(response.status, 200);
    const result = await response.json() as { summary: string; preparedOnly: boolean };
    assert.match(result.summary, /no funcionó/);
    assert.equal(result.preparedOnly, true);
    assert.match(summaryMessages[2].content, /no funcionó/);
    assert.equal(summaryCalls, 1);
    assert.equal(memoryCalls, 0);
    assert.deepEqual(store.listConversations("alice"), []);
    const empty = await apiFetch(`${base}/api/guest/handoff-summary`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ messages: [] }) });
    assert.equal(empty.status, 400);
    assert.equal(summaryCalls, 1);
  }, null);
});

function continuityIssue(summary: string, overrides: Record<string, unknown> = {}) {
  return formatIssueRecord("alice", {
    summary,
    status: "unresolved",
    troubleshooting: [],
    failedSuggestions: [],
    customerDetails: [],
    lastOutcome: "Reported by customer.",
    ...overrides,
  }).record;
}

test("returning customer's related issue is matched and passed to generation", async () => {
  let seenIssues: string[] = [];
  let seenKnowledge: string[] = [];
  const app = createTestApp({
    ...workingDependencies(),
    async recallIssues(customerId) {
      assert.equal(customerId, "alice");
      return [continuityIssue("Delayed order", { failedSuggestions: ["Refund already failed"] })];
    },
    async generate(_message, _memories, _language, issues, knowledge) {
      seenIssues = (issues ?? []).map((issue) => issue.summary);
      seenKnowledge = (knowledge ?? []).map((entry) => entry.question);
      return "Is the delayed order still unresolved?";
    },
    async retain() {},
  });
  await withServer(app, async (base) => {
    const response = await apiFetch(`${base}/api/chat`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ customerId: "alice", message: "My order is still delayed" }) });
    assert.equal(response.status, 200);
    const result = await response.json() as { continuityIssues: Array<{ summary: string }>; knowledgeSources: string[]; continuity: { available: boolean; count: number } };
    assert.deepEqual(result.continuity, { available: true, count: 1 });
    assert.deepEqual(seenIssues, ["Delayed order"]);
    assert.equal(result.continuityIssues[0].summary, "Delayed order");
    assert.ok(seenKnowledge.includes("What should I do if tracking has not updated?"));
    assert.deepEqual(result.knowledgeSources, seenKnowledge);
  });
});

test("issue recall failure reports continuity unavailable without claiming success", async () => {
  const app = createTestApp({
    ...workingDependencies(),
    async recallIssues() { throw new Error("Issue memory offline"); },
    async generate() { return "I can help with the details you provide."; },
    async retain() {},
  });
  await withServer(app, async (base) => {
    const response = await apiFetch(`${base}/api/chat`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ customerId: "alice", message: "My order is delayed" }) });
    assert.equal(response.status, 200);
    const result = await response.json() as { continuity: { available: boolean; count: number }; continuityIssues?: unknown };
    assert.deepEqual(result.continuity, { available: false, count: 0 });
    assert.equal(result.continuityIssues, undefined);
  });
});

test("authenticated chat omits knowledge sources when no FAQ matches", async () => {
  let seenKnowledge: string[] | undefined;
  const app = createTestApp({
    async recall() { return []; },
    async generate(_message, _memories, _language, _issues, knowledge) {
      seenKnowledge = (knowledge ?? []).map((entry) => entry.question);
      return "I do not have verified information about that.";
    },
    async retain() {},
    store: createConversationStore(":memory:"),
  });
  await withServer(app, async (base) => {
    const response = await apiFetch(`${base}/api/chat`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ customerId: "alice", message: "What is the capital of France?" }) });
    assert.equal(response.status, 200);
    const result = await response.json() as { knowledgeSources?: string[] };
    assert.deepEqual(seenKnowledge, []);
    assert.equal(result.knowledgeSources, undefined);
  });
});

test("authenticated unsupported refund claims use the actual FAQ limit entry", async () => {
  let seenKnowledge: string[] = [];
  const app = createTestApp({
    async recall() { return []; },
    async generate(_message, _memories, _language, _issues, knowledge) {
      seenKnowledge = (knowledge ?? []).map((entry) => entry.question);
      return "I cannot confirm that a refund was issued.";
    },
    async retain() {},
    store: createConversationStore(":memory:"),
  });
  await withServer(app, async (base) => {
    const response = await apiFetch(`${base}/api/chat`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ customerId: "alice", message: "Has my refund been issued?" }) });
    assert.equal(response.status, 200);
    const result = await response.json() as { knowledgeSources: string[] };
    const limitTitle = "Can RecallDesk issue a refund or contact a seller?";
    assert.ok(seenKnowledge.includes(limitTitle));
    assert.deepEqual(result.knowledgeSources, seenKnowledge);
  });
});

test("unrelated new issue does not trigger old-issue continuity", async () => {
  let generateCalls = 0;
  let retainedIssue = false;
  const app = createTestApp({
    async recall() { return []; },
    async recallIssues() { return [continuityIssue("Delayed order")]; },
    async generate(_message, _memories, _language, issues) {
      generateCalls++;
      assert.deepEqual(issues ?? [], []);
      return "What details can you share about the password reset?";
    },
    async retain() {},
    async retainIssueUpdate() { retainedIssue = true; throw new Error("must not update unrelated issue"); },
    store: createConversationStore(":memory:"),
  });
  await withServer(app, async (base) => {
    const response = await apiFetch(`${base}/api/chat`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ customerId: "alice", message: "I need a password reset" }) });
    assert.equal(response.status, 200);
    const result = await response.json() as { continuityIssues?: unknown };
    assert.equal(result.continuityIssues, undefined);
    assert.equal(generateCalls, 1);
    assert.equal(retainedIssue, false);
  });
});

test("new issue reports create a structured memory for later continuity", async () => {
  const updates: Array<{ summary: string; status: string }> = [];
  const app = createTestApp({
    async recall() { return []; },
    async recallIssues() { return []; },
    async generate() { return "What have you tried so far?"; },
    async retain() {},
    async retainIssueUpdate(_customerId, input) { updates.push({ summary: input.summary, status: input.status }); return continuityIssue(input.summary); },
    store: createConversationStore(":memory:"),
  });
  await withServer(app, async (base) => {
    const response = await apiFetch(`${base}/api/chat`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ customerId: "alice", message: "My order is delayed and has not arrived" }) });
    assert.equal(response.status, 200);
    assert.equal(updates.length, 1);
    assert.equal(updates[0].status, "unresolved");
  });
});

test("routine follow-ups do not write additional structured issue memories", async () => {
  let issueWrites = 0;
  let rawRetentions = 0;
  const app = createTestApp({
    async recall() { return []; },
    async recallIssues() { return [continuityIssue("Delayed order")]; },
    async generate() { return "What tracking details did the seller provide?"; },
    async retain() { rawRetentions++; },
    async retainIssueUpdate() { issueWrites++; throw new Error("only meaningful updates should write issue records"); },
    store: createConversationStore(":memory:"),
  });
  await withServer(app, async (base) => {
    const response = await apiFetch(`${base}/api/chat`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ customerId: "alice", message: "Can you tell me what to ask the seller?" }) });
    assert.equal(response.status, 200);
    assert.equal(issueWrites, 0);
    assert.equal(rawRetentions, 1);
  });
});

test("explicit resolution updates only the matched issue and ambiguous replies do not", async () => {
  const updates: Array<{ summary: string; status: string }> = [];
  const issues = [continuityIssue("Delayed order"), continuityIssue("Printer will not print")];
  const app = createTestApp({
    async recall() { return []; },
    async recallIssues() { return issues; },
    async generate() { return "Acknowledged."; },
    async retain() {},
    async retainIssueUpdate(_customerId, input) { updates.push({ summary: input.summary, status: input.status }); return continuityIssue(input.summary, { status: input.status }); },
    store: createConversationStore(":memory:"),
  });
  await withServer(app, async (base) => {
    const ambiguous = await apiFetch(`${base}/api/chat`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ customerId: "alice", message: "The delayed order issue is maybe fixed" }) });
    assert.equal(ambiguous.status, 200);
    assert.deepEqual(updates, []);

    const explicit = await apiFetch(`${base}/api/chat`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ customerId: "alice", message: "The delayed order issue is resolved" }) });
    assert.equal(explicit.status, 200);
    assert.deepEqual(updates, [{ summary: "Delayed order", status: "resolved" }]);
    const result = await explicit.json() as { issueRetention: { saved: boolean; updatedIssues: number } };
    assert.deepEqual(result.issueRetention, { saved: true, updatedIssues: 1 });
  });
});

test("continued unresolved issue records failed suggestions without changing another issue", async () => {
  const updates: Array<{ summary: string; failedSuggestions: string[] }> = [];
  const issues = [continuityIssue("Delayed order"), continuityIssue("Printer will not print")];
  const app = createTestApp({
    async recall() { return []; },
    async recallIssues() { return issues; },
    async generate() { return "The refund did not work, so try asking the seller for delivery details."; },
    async retain() {},
    async retainIssueUpdate(_customerId, input) { updates.push({ summary: input.summary, failedSuggestions: input.failedSuggestions }); return continuityIssue(input.summary); },
    store: createConversationStore(":memory:"),
  });
  await withServer(app, async (base) => {
    const response = await apiFetch(`${base}/api/chat`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ customerId: "alice", message: "The delayed order is still unresolved after the refund failed" }) });
    assert.equal(response.status, 200);
    assert.equal(updates.length, 1);
    assert.equal(updates[0].summary, "Delayed order");
    assert.ok(updates[0].failedSuggestions.some((item) => /refund/i.test(item)));
  });
});

test("authenticated customer deletes only their own conversation without touching Hindsight memory", async () => {
  const store = createConversationStore(":memory:");
  const alice = store.appendExchange("alice", undefined, "Alice issue", "Alice answer");
  const jordan = store.appendExchange("jordan", undefined, "Jordan private issue", "Jordan private answer");
  let memoryCalls = 0;
  const app = createTestApp({
    ...workingDependencies(), store,
    async recall() { memoryCalls++; return []; },
    async retain() { memoryCalls++; },
  });
  await withServer(app, async (base) => {
    const forged = await apiFetch(`${base}/api/customers/jordan/conversations/${alice.conversationId}`, { method: "DELETE" });
    assert.equal(forged.status, 403);
    const otherCustomer = await apiFetch(`${base}/api/customers/alice/conversations/${jordan.conversationId}`, { method: "DELETE" });
    assert.equal(otherCustomer.status, 404);
    assert.equal(store.listConversations("alice").length, 1);
    assert.equal(store.listConversations("jordan").length, 1);

    const deleted = await apiFetch(`${base}/api/customers/alice/conversations/${alice.conversationId}`, { method: "DELETE" });
    assert.equal(deleted.status, 200);
    assert.deepEqual(await deleted.json(), { deleted: true, conversationId: alice.conversationId });
    assert.deepEqual(store.listConversations("alice"), []);
    assert.equal(store.listConversations("jordan")[0].messages[0].content, "Jordan private issue");
    assert.equal(memoryCalls, 0);
  });
});

test("authenticated chat returns demo business catalogue matches and explicit external not-configured status", async () => {
  let receivedProductContext = "";
  const app = createTestApp({
    ...workingDependencies(),
    async generate(message: string, _memories: Array<{ text: string; type: string }>, _language: unknown, _issues: unknown, _knowledge: unknown, _image: unknown, productContext?: string) {
      receivedProductContext = productContext ?? "";
      assert.match(message, /earbuds under \$60/i);
      return "From the Demo Business Catalogue: RecallDesk Wireless Earbuds are USD 49.99 and in stock.";
    },
    async retain() {},
  });
  await withServer(app, async (base) => {
    const response = await apiFetch(`${base}/api/chat`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ customerId: "alice", message: "Show me earbuds under $60" }) });
    assert.equal(response.status, 200);
    const result = await response.json() as { answer: string; retention: { saved: boolean }; productDiscovery: { business: { source: string; notice: string; matches: Array<{ name: string; price: number }> }; external: { configured: boolean; status: string; source: string; message: string } } };
    assert.equal(result.retention.saved, true);
    assert.equal(result.productDiscovery.business.source, "Demo Business Catalogue");
    assert.match(result.productDiscovery.business.notice, /not actual customer inventory/i);
    assert.equal(result.productDiscovery.business.matches.length, 1);
    assert.equal(result.productDiscovery.business.matches[0]?.name, "RecallDesk Wireless Earbuds");
    assert.equal(result.productDiscovery.business.matches[0]?.price, 49.99);
    assert.deepEqual(result.productDiscovery.external, { source: "External Demo Source (DummyJSON)", configured: false, status: "not_configured", message: "External online product search is not configured in Batch 1. No external products were searched or fabricated." });
    assert.match(receivedProductContext, /Demo Business Catalogue/);
    assert.match(receivedProductContext, /RecallDesk Wireless Earbuds/);
    assert.doesNotMatch(receivedProductContext, /USB-C Charger|Laptop Sleeve/);
    assert.match(receivedProductContext, /not_configured/);
  });
});

test("ordinary support conversation does not run product discovery or inject product context", async () => {
  let receivedProductContext: string | undefined;
  const app = createTestApp({
    ...workingDependencies(),
    async generate(message: string, _memories: Array<{ text: string; type: string }>, _language: unknown, _issues: unknown, _knowledge: unknown, _image: unknown, productContext?: string) {
      receivedProductContext = productContext;
      assert.match(message, /order is delayed/i);
      return "I cannot check tracking for you.";
    },
    async retain() {},
  });
  await withServer(app, async (base) => {
    const response = await apiFetch(`${base}/api/chat`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ customerId: "alice", message: "My order is delayed" }) });
    assert.equal(response.status, 200);
    const result = await response.json() as { productDiscovery?: unknown };
    assert.equal(result.productDiscovery, undefined);
    assert.equal(receivedProductContext, undefined);
  });
});

test("guest chat returns demo product discovery only for product requests", async () => {
  let receivedProductContext = "";
  const app = createTestApp({
    async recall() { throw new Error("guest must not recall"); },
    async generate() { throw new Error("guest must not use authenticated generation"); },
    async generateGuest(_message: string, _language: unknown, _knowledge: unknown, _image: unknown, productContext?: string) {
      receivedProductContext = productContext ?? "";
      return "Demo earbuds are testing data only.";
    },
    async retain() { throw new Error("guest must not retain"); },
    store: createConversationStore(":memory:"),
  });
  await withServer(app, async (base) => {
    const productResponse = await apiFetch(`${base}/api/guest/chat`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ message: "Show me earbuds under $60" }) });
    assert.equal(productResponse.status, 200);
    const productResult = await productResponse.json() as { productDiscovery?: { business: { source: string; matches: Array<{ name: string }> }; external: { status: string } } };
    assert.ok(productResult.productDiscovery);
    assert.equal(productResult.productDiscovery.business.source, "Demo Business Catalogue");
    assert.equal(productResult.productDiscovery.business.matches.length, 1);
    assert.equal(productResult.productDiscovery.business.matches[0]?.name, "RecallDesk Wireless Earbuds");
    assert.equal(productResult.productDiscovery.external.status, "not_configured");
    assert.match(receivedProductContext, /Business catalogue source: Demo Business Catalogue/);
    assert.match(receivedProductContext, /not actual customer inventory/i);
    assert.match(receivedProductContext, /RecallDesk Wireless Earbuds/);

    receivedProductContext = "";
    const ordinaryResponse = await apiFetch(`${base}/api/guest/chat`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ message: "My order is delayed" }) });
    assert.equal(ordinaryResponse.status, 200);
    const ordinaryResult = await ordinaryResponse.json() as { productDiscovery?: unknown };
    assert.equal(ordinaryResult.productDiscovery, undefined);
    assert.equal(receivedProductContext, "");
  }, null);
});

test("clearing the current conversation keeps it selected, removes only its messages, and leaves Hindsight untouched", async () => {
  const store = createConversationStore(":memory:");
  const first = store.appendExchange("alice", undefined, "Old issue", "Old answer");
  const other = store.appendExchange("alice", undefined, "Keep this issue", "Keep this answer");
  const jordan = store.appendExchange("jordan", undefined, "Jordan private issue", "Jordan private answer");
  let memoryCalls = 0;
  const app = createTestApp({
    ...workingDependencies(), store,
    async recall() { memoryCalls++; return []; },
    async retain() { memoryCalls++; },
  });
  await withServer(app, async (base) => {
    const unauthorized = await globalThis.fetch(`${base}/api/conversations/${first.conversationId}/clear`, { method: "POST", headers: { origin: testOrigin } });
    assert.equal(unauthorized.status, 401);
    const crossCustomer = await apiFetch(`${base}/api/conversations/${jordan.conversationId}/clear`, { method: "POST" });
    assert.equal(crossCustomer.status, 404);

    const cleared = await apiFetch(`${base}/api/conversations/${first.conversationId}/clear`, { method: "POST" });
    assert.equal(cleared.status, 200);
    assert.deepEqual(await cleared.json(), { cleared: true, conversationId: first.conversationId });
    assert.equal(store.ownsConversation("alice", first.conversationId), true);
    assert.deepEqual(store.listConversations("alice").find((item) => item.id === first.conversationId)?.messages, []);
    assert.equal(store.listConversations("alice").find((item) => item.id === other.conversationId)?.messages.length, 2);
    assert.equal(store.listConversations("jordan")[0].messages[0].content, "Jordan private issue");
    assert.equal(memoryCalls, 0);
  });
  await withServer(app, async (base) => {
    assert.equal((await globalThis.fetch(`${base}/api/conversations/${first.conversationId}/clear`, { method: "POST", headers: { origin: testOrigin } })).status, 401);
  }, null);
});

test("authenticated handoff summary reads only the owned conversation and rejects another customer's ID", async () => {
  const store = createConversationStore(":memory:");
  const own = store.appendExchange("alice", undefined, "My package has not arrived.", "Please check with the seller.");
  const other = store.appendExchange("jordan", undefined, "Jordan private medical detail.", "Private answer.");
  let summarizedText = "";
  let memoryCalls = 0;
  const app = createTestApp({
    ...workingDependencies(), store,
    async recall() { memoryCalls++; return []; },
    async retain() { memoryCalls++; },
    async summarizeHandoff(messages) { summarizedText = messages.map((message) => message.content).join(" "); return "Issue: package not arrived. Status: Not stated."; },
  });
  await withServer(app, async (base) => {
    const response = await apiFetch(`${base}/api/handoff-summary`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ conversationId: own.conversationId }) });
    assert.equal(response.status, 200);
    assert.match(summarizedText, /My package/);
    assert.doesNotMatch(summarizedText, /Jordan private/);
    assert.equal(memoryCalls, 0);
    const crossCustomer = await apiFetch(`${base}/api/handoff-summary`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ conversationId: other.conversationId }) });
    assert.equal(crossCustomer.status, 404);
  });
  await withServer(app, async (base) => {
    const unauthorized = await apiFetch(`${base}/api/handoff-summary`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ conversationId: own.conversationId }) });
    assert.equal(unauthorized.status, 401);
  }, null);
});
