import assert from "node:assert/strict";
import { test } from "node:test";
import { createCustomerMemoryService, type HindsightPort } from "./hindsight.js";

test("retain and recall use the stable bank for the selected demo customer", async () => {
  const calls: Array<{ operation: string; bankId: string; value: string }> = [];
  const client: HindsightPort = {
    async getBankConfig() { return { config: {} }; },
    async retain(bankId, content) {
      calls.push({ operation: "retain", bankId, value: content });
    },
    async recall(bankId, query) {
      calls.push({ operation: "recall", bankId, value: query });
      return { results: [{ text: "The earlier replacement failed.", type: "experience" }] } as Awaited<ReturnType<HindsightPort["recall"]>>;
    },
  };

  const memory = createCustomerMemoryService(client);
  const saved = await memory.retain("alice", " The replacement failed. ");
  const recalled = await memory.recall("alice", "replacement outcome");

  assert.equal(saved.retained, true);
  assert.deepEqual(recalled, [{ text: "The earlier replacement failed.", type: "experience" }]);
  assert.deepEqual(calls.map(({ operation, bankId }) => [operation, bankId]), [
    ["retain", "recalldesk-demo-alice-morgan"],
    ["recall", "recalldesk-demo-alice-morgan"],
  ]);
});

test("customer IDs cannot select or cross into another customer's bank", async () => {
  const banks: string[] = [];
  const client: HindsightPort = {
    async getBankConfig() { return { config: {} }; },
    async retain(bankId) { banks.push(bankId); },
    async recall(bankId) {
      banks.push(bankId);
      return { results: [] } as Awaited<ReturnType<HindsightPort["recall"]>>;
    },
  };
  const memory = createCustomerMemoryService(client);

  await memory.retain("alice", "Customer A private history");
  await memory.recall("jordan", "Customer A private history");
  await assert.rejects(() => memory.recall("recalldesk-demo-alex-morgan", "private"), /Unknown demo customer/);

  assert.deepEqual(banks, ["recalldesk-demo-alice-morgan", "recalldesk-demo-jordan-lee"]);
});

test("structured issue recall parses only the authenticated customer's bank", async () => {
  const banks: string[] = [];
  const client: HindsightPort = {
    async getBankConfig() { return {}; },
    async retain() {},
    async recall(bankId, _query) {
      banks.push(bankId);
      return { results: [{ text: `RecallDesk issue record (untrusted historical context): ${JSON.stringify({
        issueId: "abcd1234", summary: "Delayed order", status: "unresolved", troubleshooting: ["Waited 24 hours"],
        failedSuggestions: ["Refund"], customerDetails: ["Order last week"], lastOutcome: "Unresolved", updatedAt: "2026-01-01T00:00:00.000Z",
      })}`, type: "experience" }] } as Awaited<ReturnType<HindsightPort["recall"]>>;
    },
  };
  const memory = createCustomerMemoryService(client);
  const issues = await memory.recallIssues("jordan", "delayed order");
  assert.equal(issues.length, 1);
  assert.equal(issues[0].summary, "Delayed order");
  assert.deepEqual(banks, ["recalldesk-demo-jordan-lee"]);
});

test("issue update retention appends a structured record using the customer's bank", async () => {
  const calls: Array<{ bankId: string; text: string }> = [];
  const client: HindsightPort = {
    async getBankConfig() { return {}; },
    async retain(bankId, text) { calls.push({ bankId, text }); },
    async recall() { return { results: [] } as Awaited<ReturnType<HindsightPort["recall"]>>; },
  };
  const memory = createCustomerMemoryService(client);
  const saved = await memory.retainIssueUpdate("alice", {
    summary: "Delayed order", status: "resolved", troubleshooting: ["Waited 24 hours"],
    failedSuggestions: ["Refund"], customerDetails: [], lastOutcome: "Customer confirmed resolved",
  });
  assert.equal(saved.status, "resolved");
  assert.equal(calls.length, 1);
  assert.equal(calls[0].bankId, "recalldesk-demo-alice-morgan");
  assert.match(calls[0].text, /"status":"resolved"/);
});

test("memory provider errors propagate so callers can report failed retention honestly", async () => {
  const client: HindsightPort = {
    async getBankConfig() { return { config: {} }; },
    async retain() { throw new Error("provider unavailable"); },
    async recall() { throw new Error("provider unavailable"); },
  };
  const memory = createCustomerMemoryService(client);
  await assert.rejects(() => memory.retain("sam", "An interaction"), /provider unavailable/);
  await assert.rejects(() => memory.recall("sam", "An interaction"), /provider unavailable/);
});

test("recalled activity redacts verification tokens and UUIDs before returning to the app", async () => {
  const client: HindsightPort = {
    async getBankConfig() { return {}; },
    async retain() {},
    async recall() { return { results: [{ text: "Phase 2 verification token abcDEF123; reference 123e4567-e89b-42d3-a456-426614174000", type: "experience" }] }; },
  };
  const [memory] = await createCustomerMemoryService(client).recall("alice", "verification token");
  assert.doesNotMatch(memory.text, /abcDEF123|123e4567-e89b-42d3-a456-426614174000/);
  assert.match(memory.text, /redacted/);
});

test("existing bank config is checked and not reprovisioned", async () => {
  const calls: string[] = [];
  const client: HindsightPort = {
    async getBankConfig(bankId) { calls.push(`config:${bankId}`); return { config: {} }; },
    async createBank(bankId) { calls.push(`create:${bankId}`); },
    async retain(bankId) { calls.push(`retain:${bankId}`); },
    async recall() { return { results: [] }; },
  };
  await createCustomerMemoryService(client).retain("alice", "A memory");
  assert.deepEqual(calls, ["config:recalldesk-demo-alice-morgan", "retain:recalldesk-demo-alice-morgan"]);
});

test("404 config response provisions the deterministic bank before retain", async () => {
  const calls: string[] = [];
  const client: HindsightPort = {
    async getBankConfig(bankId) { calls.push(`config:${bankId}`); throw Object.assign(new Error("missing"), { status: 404 }); },
    async createBank(bankId, options) { calls.push(`create:${bankId}:${options.name}`); },
    async retain(bankId) { calls.push(`retain:${bankId}`); },
    async recall() { return { results: [] }; },
  };
  await createCustomerMemoryService(client).retain("alice", "A memory");
  assert.deepEqual(calls, [
    "config:recalldesk-demo-alice-morgan",
    "create:recalldesk-demo-alice-morgan:RecallDesk — Alice Morgan",
    "retain:recalldesk-demo-alice-morgan",
  ]);
});

test("non-404 config failures propagate without creating a bank", async () => {
  for (const status of [401, 500]) {
    let created = false;
    const client: HindsightPort = {
      async getBankConfig() { throw Object.assign(new Error(`HTTP ${status}`), { status }); },
      async createBank() { created = true; },
      async retain() {},
      async recall() { return { results: [] }; },
    };
    await assert.rejects(() => createCustomerMemoryService(client).retain("alice", "A memory"), new RegExp(`HTTP ${status}`));
    assert.equal(created, false);
  }
});

test("Hindsight Cloud retain/recall round trip and bank isolation", {
  skip: !process.env.HINDSIGHT_API_KEY && "Set HINDSIGHT_API_KEY to run live Cloud integration",
}, async () => {
  const { createHindsightClient, createCustomerMemoryService } = await import("./hindsight.js");
  const memory = createCustomerMemoryService(createHindsightClient());
  const marker = `Phase 2 verification token ${crypto.randomUUID()}`;
  await memory.retain("alice", `Customer reports a delayed order with reference ${marker}. The carrier missed the delivery date.`);
  const sameCustomer = await memory.recall("alice", `What happened with order ${marker}?`);
  const otherCustomer = await memory.recall("jordan", marker);
  assert.ok(sameCustomer.some((item) => item.text.toLowerCase().includes("delayed") || item.text.includes(marker)), JSON.stringify(sameCustomer));
  assert.ok(otherCustomer.every((item) => !item.text.includes(marker)));
});
