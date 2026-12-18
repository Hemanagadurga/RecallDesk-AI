import assert from "node:assert/strict";
import { test } from "node:test";
import Groq from "groq-sdk";
import { generateGuestDraft, generateHandoffSummary, generateSupportDraft, transcribeCustomerAudio, UncertainTranscriptionLanguageError } from "./groq.js";
import { env } from "../config/env.js";

test("Groq receives recalled historical context and returns generated text", async () => {
  let request: unknown;
  const client = {
    chat: {
      completions: {
        async create(input: unknown) {
          request = input;
          return { choices: [{ message: { content: "I will avoid that failed replacement." } }] };
        },
      },
    },
  } as Groq;

  const answer = await generateSupportDraft("It failed again", [{ type: "experience", text: "Replacement failed last time." }], "English", client);
  assert.equal(answer, "I will avoid that failed replacement.");
  assert.match(JSON.stringify(request), /Replacement failed last time/);
});

test("Groq product context is identified as Demo Business Catalogue testing data", async () => {
  let request: unknown;
  const client = {
    chat: {
      completions: {
        async create(input: unknown) {
          request = input;
          return { choices: [{ message: { content: "Demo earbuds are testing data only." } }] };
        },
      },
    },
  } as Groq;
  const productContext = `Business catalogue source: Demo Business Catalogue
Business catalogue notice: Demo products for RecallDesk testing only. Not actual customer inventory.
Business catalogue matches:
- name: RecallDesk Wireless Earbuds
  price: USD 49.99
  availability: in_stock
External source status: not_configured`;
  const answer = await generateSupportDraft("Show me earbuds under $60", [], "English", client, [], [], undefined, productContext);
  assert.equal(answer, "Demo earbuds are testing data only.");
  const prompt = JSON.stringify(request);
  assert.match(prompt, /Demo Business Catalogue testing data/);
  assert.match(prompt, /not actual customer inventory/);
  assert.match(prompt, /RecallDesk Wireless Earbuds/);
  assert.doesNotMatch(prompt, /real catalogue data/);
  assert.equal((prompt.match(/If product discovery context is provided/g) ?? []).length, 1);
});

test("image requests use the configured vision model and send real image content", async () => {
  let request: { model?: string; messages: Array<{ content: unknown }> } | undefined;
  const client = {
    chat: { completions: { async create(input: typeof request) { request = input; return { choices: [{ message: { content: "I can see a cracked screen." } }] }; } } },
  } as unknown as Groq;
  const image = { dataUrl: "data:image/png;base64,iVBORw0KGgo=", mediaType: "image/png" as const };
  const answer = await generateSupportDraft("What is damaged?", [], "English", client, [], [], image);
  assert.equal(answer, "I can see a cracked screen.");
  assert.equal(request?.model, env.GROQ_VISION_MODEL);
  const content = request?.messages[1]?.content as Array<{ type: string; text?: string; image_url?: { url: string } }>;
  assert.equal(content[0].type, "text");
  assert.match(content[0].text ?? "", /Attached image context/);
  assert.deepEqual(content[1], { type: "image_url", image_url: { url: image.dataUrl } });
});

test("text-only requests keep using the configured text model", async () => {
  let model: string | undefined;
  const client = {
    chat: { completions: { async create(input: { model?: string }) { model = input.model; return { choices: [{ message: { content: "Text answer." } }] }; } } },
  } as unknown as Groq;
  await generateSupportDraft("Any update?", [], "English", client);
  assert.equal(model, env.GROQ_MODEL);
});

test("Groq continuity prompt asks for confirmation, excludes failed steps, and handles explicit resolution", async () => {
  let prompt = "";
  const client = {
    chat: { completions: { async create(request: { messages: Array<{ content: string }> }) {
      prompt = request.messages.map((message) => message.content).join("\n");
      return { choices: [{ message: { content: "Is that issue still unresolved?" } }] };
    } } },
  } as unknown as Groq;
  const issues = [{
    issueId: "abcd1234",
    summary: "Delayed order",
    status: "unresolved" as const,
    troubleshooting: ["Waited 24 hours"],
    failedSuggestions: ["Refund already failed"],
    customerDetails: ["Order placed last week"],
    lastOutcome: "Unresolved",
    updatedAt: "2026-01-01T00:00:00.000Z",
  }];
  await generateSupportDraft("My order is delayed again", [], "English", client, issues);
  assert.match(prompt, /naturally ask whether it is still unresolved/i);
  assert.match(prompt, /Do not link an unrelated new issue/i);
  assert.match(prompt, /Refund already failed/);
  assert.match(prompt, /Ambiguous replies must not change any issue status/i);
});

test("support prompt grounds answers in verified FAQ titles and forbids operational invention", async () => {
  let prompt = "";
  const client = {
    chat: { completions: { async create(request: { messages: Array<{ content: string }> }) {
      prompt = request.messages.map((message) => message.content).join("\n");
      return { choices: [{ message: { content: "I cannot issue a refund." } }] };
    } } },
  } as unknown as Groq;
  const knowledge = [{ id: "assistant-limits", question: "Can RecallDesk issue a refund or contact a seller?", answer: "No. This demo cannot issue refunds or contact sellers." }];
  await generateSupportDraft("Can you issue my refund?", [{ type: "experience", text: "Customer says the order was delayed." }], "English", client, [], knowledge);
  assert.match(prompt, /Verified FAQ entries/);
  assert.match(prompt, /Can RecallDesk issue a refund or contact a seller\?/);
  assert.match(prompt, /only approved source for general support facts/);
  assert.match(prompt, /Customer-provided details \(claims, not verification\)/);
  assert.match(prompt, /never proof of order status, refunds, payments, delivery updates/);
  assert.match(prompt, /Label practical next steps as suggestions/);
  assert.match(prompt, /Never invent operational status, refund completion/);
  assert.match(prompt, /use its exact FAQ title/);
});

test("support prompt requires uncertainty when no relevant knowledge is available", async () => {
  let prompt = "";
  const client = {
    chat: { completions: { async create(request: { messages: Array<{ content: string }> }) {
      prompt = request.messages.map((message) => message.content).join("\n");
      return { choices: [{ message: { content: "I do not have verified information about that." } }] };
    } } },
  } as unknown as Groq;
  await generateSupportDraft("Do you offer installation service?", [], "English", client);
  assert.match(prompt, /No verified FAQ entry matched this request/);
  assert.match(prompt, /absent, conflicting, or insufficient/);
  assert.match(prompt, /appropriate seller, carrier, or support team/);
});

test("support prompt surfaces conflicting knowledge instead of selecting a side", async () => {
  let prompt = "";
  const client = {
    chat: { completions: { async create(request: { messages: Array<{ content: string }> }) {
      prompt = request.messages.map((message) => message.content).join("\n");
      return { choices: [{ message: { content: "The available guidance conflicts." } }] };
    } } },
  } as unknown as Groq;
  const conflicting = [
    { id: "policy-a", question: "Refund window", answer: "Refunds are always approved." },
    { id: "policy-b", question: "Refund exception", answer: "Refunds are never approved." },
  ];
  await generateSupportDraft("What is the refund policy?", [], "English", client, [], conflicting);
  assert.match(prompt, /Refund window/);
  assert.match(prompt, /Refund exception/);
  assert.match(prompt, /conflicting, or insufficient/);
});

test("guest prompt uses FAQ grounding without recalled customer memory", async () => {
  let prompt = "";
  const client = {
    chat: { completions: { async create(request: { messages: Array<{ content: string }> }) {
      prompt = request.messages.map((message) => message.content).join("\n");
      return { choices: [{ message: { content: "I cannot issue a refund." } }] };
    } } },
  } as unknown as Groq;
  const knowledge = [{ id: "assistant-limits", question: "Can RecallDesk issue a refund or contact a seller?", answer: "No. This demo cannot issue refunds or contact sellers." }];
  await generateGuestDraft("Can you refund me?", "English", client, knowledge);
  assert.match(prompt, /Verified FAQ entries/);
  assert.match(prompt, /no customer account, history/);
  assert.doesNotMatch(prompt, /recalled customer history/i);
  assert.match(prompt, /Never invent operational status, refund completion/);
});

test("empty Groq completion is rejected as an integration failure", async () => {
  const client = {
    chat: { completions: { async create() { return { choices: [{ message: { content: null } }] }; } } },
  } as unknown as Groq;
  await assert.rejects(() => generateSupportDraft("Help", [], "English", client), /empty response/);
});

test("Groq prompt forbids unsupported order checks and output redacts sensitive identifiers", async () => {
  let prompt = "";
  const client = {
    chat: { completions: { async create(request: { messages: Array<{ content: string }> }) {
      prompt = request.messages.map((message) => message.content).join("\n");
      return { choices: [{ message: { content: "Your verification token is abcDEF123 and order 123e4567-e89b-42d3-a456-426614174000 is checked." } }] };
    } } },
  } as unknown as Groq;
  const answer = await generateSupportDraft("Where is my order?", [{ type: "experience", text: "Verification token [redacted]" }], "English", client);
  assert.match(prompt, /cannot access order records/);
  assert.doesNotMatch(answer, /abcDEF123|123e4567-e89b-42d3-a456-426614174000/);
});

test("chat instructions detect the latest message language automatically", async () => {
  let system = "";
  const client = {
    chat: { completions: { async create(request: { messages: Array<{ role: string; content: string }> }) {
      system = request.messages.find((message) => message.role === "system")?.content ?? "";
      return { choices: [{ message: { content: "జవాబు" } }] };
    } } },
  } as unknown as Groq;
  await generateSupportDraft("ప్రశ్న", [], "Telugu", client);
  assert.match(system, /latest customer message/);
  assert.match(system, /customers may switch languages/);
});

test("guest generation has no recalled memory and forbids invented policies", async () => {
  let prompt = "";
  const client = {
    chat: { completions: { async create(request: { messages: Array<{ role: string; content: string }> }) {
      prompt = request.messages.map((message) => message.content).join("\n");
      return { choices: [{ message: { content: "Check the seller's official tracking page." } }] };
    } } },
  } as unknown as Groq;
  const answer = await generateGuestDraft("Where can I check tracking?", "English", client);
  assert.match(prompt, /no customer account, history/);
  assert.match(prompt, /Do not invent company-specific policies/);
  assert.doesNotMatch(prompt, /recalled customer history/i);
  assert.match(answer, /official tracking page/);
});

test("handoff summary preserves confirmed failures, marks unknowns, and forbids invented escalation", async () => {
  let request: { messages: Array<{ role: string; content: string }>; max_tokens?: number } | undefined;
  const client = {
    chat: { completions: { async create(input: typeof request) {
      request = input;
      return { choices: [{ message: { content: "Main issue\n- Product still does not work\nFailed or rejected\n- Restart failed\nStill unresolved\n- Yes" } }] };
    } } },
  } as unknown as Groq;
  const summary = await generateHandoffSummary([
    { role: "user", content: "The product will not start." },
    { role: "assistant", content: "Please restart it." },
    { role: "user", content: "I restarted it, but that did not work." },
  ], client);
  const prompt = request?.messages.map((message) => message.content).join("\n") ?? "";
  assert.match(prompt, /Failed or rejected/);
  assert.match(prompt, /never say a human was contacted/i);
  assert.match(prompt, /Not stated/);
  assert.match(prompt, /that did not work/);
  assert.match(summary, /Restart failed/);
  assert.equal(request?.max_tokens, 700);
});

test("voice transcription preserves Telugu, Hindi, and English scripts without forcing a language", async () => {
  const cases = [
    { language: "Telugu", text: "నాకు సహాయం కావాలి" },
    { language: "Hindi", text: "मुझे सहायता चाहिए" },
    { language: "English", text: "I need help" },
  ];
  const audio = Buffer.from([0x1a, 0x45, 0xdf, 0xa3, 0x01, 0x02]);
  for (const expected of cases) {
    let request: Record<string, unknown> | undefined;
    const transcriptionClient = {
      audio: { transcriptions: { async create(input: Record<string, unknown>) { request = input; return { ...expected, segments: [{ avg_logprob: -0.2, no_speech_prob: 0.01 }] }; } } },
    } as unknown as Groq;
    const transcript = await transcribeCustomerAudio(audio, "audio/webm", transcriptionClient);
    assert.equal(transcript, expected.text);
    assert.equal(request?.model, "whisper-large-v3");
    assert.equal(request?.response_format, "verbose_json");
    assert.equal(request?.language, undefined);
    assert.equal(request?.prompt, undefined);
    const uploaded = request?.file as File;
    assert.equal(uploaded.type, "audio/webm");
    assert.deepEqual(Buffer.from(await uploaded.arrayBuffer()), audio);
  }
});

test("voice transcription rejects detected Telugu with a non-Telugu-script transcript", async () => {
  const transcriptionClient = {
    audio: { transcriptions: { async create() { return { language: "Telugu", text: "मुझे सहायता चाहिए", segments: [{ avg_logprob: -0.2, no_speech_prob: 0.01 }] }; } } },
  } as unknown as Groq;
  await assert.rejects(
    () => transcribeCustomerAudio(Buffer.from("audio fixture"), "audio/webm", transcriptionClient),
    UncertainTranscriptionLanguageError,
  );
});

test("voice transcription rejects low-confidence verbose metadata without returning its transcript", async () => {
  const transcriptionClient = {
    audio: { transcriptions: { async create() { return { language: "Telugu", text: "తెలుగు పదాలు", segments: [{ avg_logprob: -1.4, no_speech_prob: 0.1 }] }; } } },
  } as unknown as Groq;
  await assert.rejects(
    () => transcribeCustomerAudio(Buffer.from("audio fixture"), "audio/webm", transcriptionClient),
    UncertainTranscriptionLanguageError,
  );
});

test("voice transcription does not present text when verbose language metadata is missing", async () => {
  const transcriptionClient = {
    audio: { transcriptions: { async create() { return { text: "తెలుగు పదాలు", segments: [{ avg_logprob: -0.2, no_speech_prob: 0.01 }] }; } } },
  } as unknown as Groq;
  await assert.rejects(
    () => transcribeCustomerAudio(Buffer.from("audio fixture"), "audio/webm", transcriptionClient),
    UncertainTranscriptionLanguageError,
  );
});

test("Groq live completion", { skip: !process.env.GROQ_API_KEY && "Set GROQ_API_KEY to run live Groq integration" }, async () => {
  const { answer } = await import("./groq.js").then(async (module) => ({ answer: await module.generateSupportDraft("Reply with a short greeting.", [], "English") }));
  assert.ok(answer.length > 0);
});
