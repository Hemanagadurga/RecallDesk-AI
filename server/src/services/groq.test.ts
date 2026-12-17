import assert from "node:assert/strict";
import { test } from "node:test";
import Groq from "groq-sdk";
import { generateGuestDraft, generateSupportDraft } from "./groq.js";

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

test("selected language is explicit in system instructions", async () => {
  let system = "";
  const client = {
    chat: { completions: { async create(request: { messages: Array<{ role: string; content: string }> }) {
      system = request.messages.find((message) => message.role === "system")?.content ?? "";
      return { choices: [{ message: { content: "జవాబు" } }] };
    } } },
  } as unknown as Groq;
  await generateSupportDraft("ప్రశ్న", [], "Telugu", client);
  assert.match(system, /Respond in Telugu/);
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

test("Groq live completion", { skip: !process.env.GROQ_API_KEY && "Set GROQ_API_KEY to run live Groq integration" }, async () => {
  const { answer } = await import("./groq.js").then(async (module) => ({ answer: await module.generateSupportDraft("Reply with a short greeting.", [], "English") }));
  assert.ok(answer.length > 0);
});
