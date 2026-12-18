import assert from "node:assert/strict";
import { mkdtempSync, rmdirSync, unlinkSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { test } from "node:test";
import { ConversationNotFoundError, createConversationStore } from "./conversationStore.js";

test("conversations survive reopening the SQLite database and stay customer-scoped", () => {
  const directory = mkdtempSync(join(tmpdir(), "recalldesk-history-"));
  const path = join(directory, "history.sqlite");
  try {
    const firstStore = createConversationStore(path);
    const firstExchange = firstStore.appendExchange("alice", undefined, "My order is late", "I will check the delivery status.");
    const conversationId = firstExchange.conversationId;
    firstStore.appendExchange("alice", conversationId, "That did not work", "I will try another option.");
    firstStore.appendExchange("jordan", undefined, "My package is missing", "I can help with that.");
    assert.throws(() => firstStore.appendExchange("jordan", conversationId, "Cross customer", "Should not append"), ConversationNotFoundError);
    firstStore.close();

    const reopenedStore = createConversationStore(path);
    const alice = reopenedStore.listConversations("alice");
    const jordan = reopenedStore.listConversations("jordan");
    assert.equal(alice.length, 1);
    assert.equal(alice[0].id, conversationId);
    assert.equal(alice[0].messages[1].id, firstExchange.assistantMessageId);
    assert.deepEqual(alice[0].messages.map((message) => message.content), [
      "My order is late", "I will check the delivery status.", "That did not work", "I will try another option.",
    ]);
    assert.equal(jordan.length, 1);
    assert.ok(jordan.every((conversation) => conversation.messages.every((message) => !message.content.includes("My order is late"))));
    assert.equal(reopenedStore.getAssistantMessage("alice", conversationId, firstExchange.assistantMessageId), "I will check the delivery status.");
    assert.equal(reopenedStore.getAssistantMessage("jordan", conversationId, firstExchange.assistantMessageId), null);
    assert.equal(reopenedStore.getAssistantMessage("alice", conversationId, firstExchange.userMessageId), null);
    reopenedStore.close();
  } finally {
    unlinkSync(path);
    rmdirSync(directory);
  }
});

test("conversation images persist, stay customer-scoped, and clear with their messages", () => {
  const store = createConversationStore(":memory:");
  const image = { dataUrl: "data:image/png;base64,iVBORw0KGgo=", mediaType: "image/png" as const };
  const first = store.appendExchange("alice", undefined, "What is this?", "A photo answer.", undefined, image);
  const second = store.appendExchange("alice", undefined, "Another issue", "Another answer.");

  assert.deepEqual(store.getLatestConversationImage("alice", first.conversationId), image);
  assert.equal(store.getLatestConversationImage("alice", second.conversationId), null);
  assert.equal(store.getLatestConversationImage("jordan", first.conversationId), null);
  assert.doesNotMatch(JSON.stringify(store.listConversations("alice")), /data:image|iVBORw0KGgo/);

  assert.equal(store.clearConversation("alice", first.conversationId), true);
  assert.equal(store.getLatestConversationImage("alice", first.conversationId), null);
  store.close();
});

test("deleting one conversation removes only its messages and never another customer's history", () => {
  const store = createConversationStore(":memory:");
  const aliceFirst = store.appendExchange("alice", undefined, "Alice first issue", "Alice first answer");
  const aliceSecond = store.appendExchange("alice", undefined, "Alice second issue", "Alice second answer");
  store.appendExchange("jordan", undefined, "Jordan private issue", "Jordan private answer");

  assert.equal(store.deleteConversation("jordan", aliceFirst.conversationId), false);
  assert.equal(store.ownsConversation("alice", aliceFirst.conversationId), true);
  assert.equal(store.deleteConversation("alice", aliceFirst.conversationId), true);
  assert.equal(store.ownsConversation("alice", aliceFirst.conversationId), false);
  assert.equal(store.listConversations("alice").length, 1);
  assert.equal(store.listConversations("alice")[0].id, aliceSecond.conversationId);
  const jordan = store.listConversations("jordan");
  assert.equal(jordan.length, 1);
  assert.equal(jordan[0].messages[0].content, "Jordan private issue");
  store.close();
});

test("clearing a conversation keeps it selected, removes its messages, and preserves other conversations", () => {
  const store = createConversationStore(":memory:");
  const first = store.appendExchange("alice", undefined, "Issue to clear", "Answer to clear");
  const edited = store.appendExchange("alice", first.conversationId, "Edited prompt", "Edited answer", first.userMessageId);
  const other = store.appendExchange("alice", undefined, "Keep this issue", "Keep this answer");

  assert.equal(store.clearConversation("jordan", first.conversationId), false);
  assert.equal(store.clearConversation("alice", first.conversationId), true);
  assert.equal(store.ownsConversation("alice", first.conversationId), true);
  assert.deepEqual(store.listConversations("alice").find((item) => item.id === first.conversationId)?.messages, []);
  assert.equal(store.listConversations("alice").find((item) => item.id === other.conversationId)?.messages.length, 2);
  assert.equal(store.getAssistantMessage("alice", first.conversationId, edited.assistantMessageId), null);
  store.close();
});

test("hashed sessions survive reopening and expired sessions can be cleaned", () => {
  const directory = mkdtempSync(join(tmpdir(), "recalldesk-session-"));
  const path = join(directory, "sessions.sqlite");
  const tokenHash = "a".repeat(64);
  const expiresAt = Date.now() + 60_000;
  try {
    const firstStore = createConversationStore(path);
    firstStore.createSession({ tokenHash, customerId: "alice", expiresAt });
    firstStore.close();

    const reopenedStore = createConversationStore(path);
    assert.deepEqual(reopenedStore.getSession(tokenHash, Date.now()), { tokenHash, customerId: "alice", expiresAt });
    assert.equal(reopenedStore.getSession(tokenHash, expiresAt), null);
    reopenedStore.cleanupExpiredSessions(expiresAt);
    assert.equal(reopenedStore.getSession(tokenHash, Date.now()), null);
    reopenedStore.close();
  } finally {
    unlinkSync(path);
    rmdirSync(directory);
  }
});

test("legacy message table receives the edit link column without losing existing transcript data", () => {
  const directory = mkdtempSync(join(tmpdir(), "recalldesk-edit-migration-"));
  const path = join(directory, "legacy.sqlite");
  try {
    const legacy = new DatabaseSync(path);
    legacy.exec(`
      CREATE TABLE conversations (id TEXT PRIMARY KEY, customer_id TEXT NOT NULL, created_at TEXT NOT NULL, updated_at TEXT NOT NULL);
      CREATE TABLE messages (id INTEGER PRIMARY KEY AUTOINCREMENT, conversation_id TEXT NOT NULL REFERENCES conversations(id), role TEXT NOT NULL, content TEXT NOT NULL, created_at TEXT NOT NULL);
      INSERT INTO conversations VALUES ('legacy-conversation', 'alice', '2026-01-01', '2026-01-01');
      INSERT INTO messages (conversation_id, role, content, created_at) VALUES ('legacy-conversation', 'user', 'Existing prompt', '2026-01-01');
    `);
    legacy.close();
    const store = createConversationStore(path);
    assert.equal(store.listConversations("alice")[0].messages[0].content, "Existing prompt");
    assert.equal(store.listConversations("alice")[0].messages[0].editedFromMessageId, undefined);
    store.close();
  } finally {
    unlinkSync(path);
    rmdirSync(directory);
  }
});
