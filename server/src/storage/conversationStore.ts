import { mkdirSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { DatabaseSync } from "node:sqlite";
import { randomUUID } from "node:crypto";

export type StoredImage = { dataUrl: string; mediaType: "image/jpeg" | "image/png" | "image/webp" };
export type StoredMessage = { id: number; role: "user" | "assistant"; content: string; createdAt: string; editedFromMessageId?: number };
export type StoredConversation = { id: string; createdAt: string; updatedAt: string; messages: StoredMessage[] };
export type AppendedExchange = { conversationId: string; userMessageId: number; assistantMessageId: number };
export type AuthSession = { tokenHash: string; customerId: string; expiresAt: number };

export class ConversationNotFoundError extends Error {
  constructor() { super("Conversation not found for customer"); this.name = "ConversationNotFoundError"; }
}

export interface ConversationStore {
  appendExchange(customerId: string, conversationId: string | undefined, userMessage: string, assistantMessage: string, editedFromMessageId?: number, image?: StoredImage): AppendedExchange;
  getLatestConversationImage(customerId: string, conversationId: string): StoredImage | null;
  listConversations(customerId: string): StoredConversation[];
  getAssistantMessage(customerId: string, conversationId: string, messageId: number): string | null;
  deleteConversation(customerId: string, conversationId: string): boolean;
  clearConversation(customerId: string, conversationId: string): boolean;
  ownsConversation(customerId: string, conversationId: string): boolean;
  ownsUserMessage(customerId: string, conversationId: string, messageId: number): boolean;
  createSession(session: AuthSession): void;
  getSession(tokenHash: string, now: number): AuthSession | null;
  deleteSession(tokenHash: string): void;
  cleanupExpiredSessions(now: number): void;
}

export function createConversationStore(databasePath = resolve(fileURLToPath(new URL("../../data/recalldesk.sqlite", import.meta.url)))): ConversationStore & { close(): void } {
  mkdirSync(dirname(databasePath), { recursive: true });
  const database = new DatabaseSync(databasePath);
  database.exec(`
    PRAGMA journal_mode = WAL;
    PRAGMA foreign_keys = ON;
    CREATE TABLE IF NOT EXISTS conversations (
      id TEXT PRIMARY KEY,
      customer_id TEXT NOT NULL,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS conversations_customer_updated ON conversations(customer_id, updated_at DESC);
    CREATE TABLE IF NOT EXISTS messages (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      conversation_id TEXT NOT NULL REFERENCES conversations(id) ON DELETE CASCADE,
      role TEXT NOT NULL CHECK (role IN ('user', 'assistant')),
      content TEXT NOT NULL,
      created_at TEXT NOT NULL,
      edited_from_message_id INTEGER REFERENCES messages(id)
    );
    CREATE INDEX IF NOT EXISTS messages_conversation_id ON messages(conversation_id, id);
    CREATE TABLE IF NOT EXISTS auth_sessions (
      token_hash TEXT PRIMARY KEY,
      customer_id TEXT NOT NULL,
      expires_at INTEGER NOT NULL,
      created_at INTEGER NOT NULL
    );
    CREATE INDEX IF NOT EXISTS auth_sessions_expiry ON auth_sessions(expires_at);
  `);

  const messageColumns = database.prepare("PRAGMA table_info(messages)").all() as Array<{ name: string }>;
  if (!messageColumns.some((column) => column.name === "edited_from_message_id")) {
    database.exec("ALTER TABLE messages ADD COLUMN edited_from_message_id INTEGER REFERENCES messages(id)");
  }
  if (!messageColumns.some((column) => column.name === "image_data_url")) {
    database.exec("ALTER TABLE messages ADD COLUMN image_data_url TEXT");
  }
  if (!messageColumns.some((column) => column.name === "image_media_type")) {
    database.exec("ALTER TABLE messages ADD COLUMN image_media_type TEXT");
  }

  const getOwner = database.prepare("SELECT customer_id FROM conversations WHERE id = ?");
  const mutateOwnedConversation = (customerId: string, conversationId: string, mutation: (id: string) => void) => {
    database.exec("BEGIN IMMEDIATE");
    try {
      const conversation = getOwner.get(conversationId) as { customer_id: string } | undefined;
      if (!conversation || conversation.customer_id !== customerId) {
        database.exec("ROLLBACK");
        return false;
      }
      mutation(conversationId);
      database.exec("COMMIT");
      return true;
    } catch (error) {
      database.exec("ROLLBACK");
      throw error;
    }
  };
  const clearMessages = (conversationId: string) => {
    database.prepare("UPDATE messages SET edited_from_message_id = NULL WHERE conversation_id = ?").run(conversationId);
    database.prepare("DELETE FROM messages WHERE conversation_id = ?").run(conversationId);
  };
  const createConversation = database.prepare("INSERT INTO conversations (id, customer_id, created_at, updated_at) VALUES (?, ?, ?, ?)");
  const insertMessage = database.prepare("INSERT INTO messages (conversation_id, role, content, created_at, edited_from_message_id, image_data_url, image_media_type) VALUES (?, ?, ?, ?, ?, ?, ?)");
  const updateConversation = database.prepare("UPDATE conversations SET updated_at = ? WHERE id = ?");
  const hasOwnedUserMessage = (customerId: string, conversationId: string, messageId: number) => Boolean(database.prepare(`SELECT 1 FROM messages INNER JOIN conversations ON conversations.id = messages.conversation_id WHERE conversations.customer_id = ? AND conversations.id = ? AND messages.id = ? AND messages.role = 'user'`).get(customerId, conversationId, messageId));
  const writeExchange = (customerId: string, conversationId: string | undefined, userMessage: string, assistantMessage: string, editedFromMessageId?: number, image?: StoredImage) => {
    database.exec("BEGIN IMMEDIATE");
    try {
    const now = new Date().toISOString();
    const id = conversationId ?? randomUUID();
    if (conversationId) {
      const conversation = getOwner.get(conversationId) as { customer_id: string } | undefined;
      if (!conversation || conversation.customer_id !== customerId) throw new ConversationNotFoundError();
      updateConversation.run(now, id);
    } else {
      createConversation.run(id, customerId, now, now);
    }
    if (editedFromMessageId !== undefined && (!conversationId || !hasOwnedUserMessage(customerId, id, editedFromMessageId))) throw new ConversationNotFoundError();
    const userResult = insertMessage.run(id, "user", userMessage, now, editedFromMessageId ?? null, image?.dataUrl ?? null, image?.mediaType ?? null);
    const assistantResult = insertMessage.run(id, "assistant", assistantMessage, now, null, null, null);
    database.exec("COMMIT");
    return {
      conversationId: id,
      userMessageId: Number(userResult.lastInsertRowid),
      assistantMessageId: Number(assistantResult.lastInsertRowid),
    };
    } catch (error) {
      database.exec("ROLLBACK");
      throw error;
    }
  };

  return {
    appendExchange: (customerId, conversationId, userMessage, assistantMessage, editedFromMessageId, image) => writeExchange(customerId, conversationId, userMessage, assistantMessage, editedFromMessageId, image),
    getLatestConversationImage(customerId, conversationId) {
      const row = database.prepare(`
        SELECT messages.image_data_url AS dataUrl, messages.image_media_type AS mediaType
        FROM messages
        INNER JOIN conversations ON conversations.id = messages.conversation_id
        WHERE conversations.customer_id = ?
          AND conversations.id = ?
          AND messages.role = 'user'
          AND messages.image_data_url IS NOT NULL
          AND messages.image_media_type IS NOT NULL
        ORDER BY messages.id DESC
        LIMIT 1
      `).get(customerId, conversationId) as StoredImage | undefined;
      return row ? { dataUrl: row.dataUrl, mediaType: row.mediaType } : null;
    },
    listConversations(customerId) {
      const rows = database.prepare("SELECT id, created_at, updated_at FROM conversations WHERE customer_id = ? ORDER BY updated_at ASC, created_at ASC").all(customerId) as Array<{ id: string; created_at: string; updated_at: string }>;
      const readMessages = database.prepare("SELECT id, role, content, created_at, edited_from_message_id FROM messages WHERE conversation_id = ? ORDER BY id ASC");
      return rows.map((row) => ({
        id: row.id,
        createdAt: row.created_at,
        updatedAt: row.updated_at,
        messages: (readMessages.all(row.id) as Array<{ id: number; role: "user" | "assistant"; content: string; created_at: string; edited_from_message_id: number | null }>).map((message) => ({ id: message.id, role: message.role, content: message.content, createdAt: message.created_at, ...(message.edited_from_message_id === null ? {} : { editedFromMessageId: message.edited_from_message_id }) })),
      }));
    },
    getAssistantMessage(customerId, conversationId, messageId) {
      const row = database.prepare(`
        SELECT messages.content
        FROM messages
        INNER JOIN conversations ON conversations.id = messages.conversation_id
        WHERE conversations.customer_id = ?
          AND conversations.id = ?
          AND messages.id = ?
          AND messages.role = 'assistant'
      `).get(customerId, conversationId, messageId) as { content: string } | undefined;
      return row?.content ?? null;
    },
    deleteConversation: (customerId, conversationId) => mutateOwnedConversation(customerId, conversationId, (id) => {
      clearMessages(id);
      database.prepare("DELETE FROM conversations WHERE id = ?").run(id);
    }),
    clearConversation: (customerId, conversationId) => mutateOwnedConversation(customerId, conversationId, clearMessages),
    ownsConversation(customerId, conversationId) {
      return Boolean(database.prepare("SELECT 1 FROM conversations WHERE customer_id = ? AND id = ?").get(customerId, conversationId));
    },
    ownsUserMessage(customerId, conversationId, messageId) {
      return hasOwnedUserMessage(customerId, conversationId, messageId);
    },
    createSession(session) {
      database.prepare("INSERT INTO auth_sessions (token_hash, customer_id, expires_at, created_at) VALUES (?, ?, ?, ?)").run(session.tokenHash, session.customerId, session.expiresAt, Date.now());
    },
    getSession(tokenHash, now) {
      const row = database.prepare("SELECT token_hash, customer_id, expires_at FROM auth_sessions WHERE token_hash = ? AND expires_at > ?").get(tokenHash, now) as { token_hash: string; customer_id: string; expires_at: number } | undefined;
      return row ? { tokenHash: row.token_hash, customerId: row.customer_id, expiresAt: row.expires_at } : null;
    },
    deleteSession(tokenHash) {
      database.prepare("DELETE FROM auth_sessions WHERE token_hash = ?").run(tokenHash);
    },
    cleanupExpiredSessions(now) {
      database.prepare("DELETE FROM auth_sessions WHERE expires_at <= ?").run(now);
    },
    close: () => database.close(),
  };
}
