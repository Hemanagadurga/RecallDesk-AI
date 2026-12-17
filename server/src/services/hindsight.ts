import { HindsightClient } from "@vectorize-io/hindsight-client";
import { env } from "../config/env.js";
import { getDemoCustomer } from "../customers/demoCustomers.js";
import { formatIssueRecord, parseIssueRecords, type IssueMemoryRecord } from "./issueMemory.js";
import { sanitizeSensitiveText } from "./sensitiveText.js";

export type HindsightPort = {
  getBankConfig?(bankId: string): Promise<unknown>;
  createBank?(bankId: string, options: { name: string; background?: string }): Promise<unknown>;
  retain(bankId: string, content: string, options?: { context?: string; timestamp?: Date; metadata?: Record<string, string> }): Promise<unknown>;
  recall(bankId: string, query: string, options?: { maxTokens?: number; budget?: "low" | "mid" | "high" }): Promise<{ results: Array<{ text: string; type?: string | null }> }>;
};

export class ProviderConfigurationError extends Error {
  constructor(provider: string) {
    super(`${provider} is not configured on the server`);
    this.name = "ProviderConfigurationError";
  }
}

export function createHindsightClient() {
  if (!env.HINDSIGHT_API_KEY) throw new ProviderConfigurationError("Hindsight");
  return new HindsightClient({ baseUrl: env.HINDSIGHT_BASE_URL, apiKey: env.HINDSIGHT_API_KEY });
}

export function createCustomerMemoryService(client: HindsightPort) {
  const provisionedBanks = new Set<string>();
  const provisioning = new Map<string, Promise<void>>();

  async function ensureBank(bankId: string, name: string) {
    if (provisionedBanks.has(bankId) || !client.getBankConfig || !client.createBank) return;
    const pending = provisioning.get(bankId);
    if (pending) return pending;
    const operation = client.getBankConfig(bankId).catch(async (error: unknown) => {
      const failure = error as { status?: number; statusCode?: number; response?: { status?: number } };
      if (failure.status !== 404 && failure.statusCode !== 404 && failure.response?.status !== 404) throw error;
      await client.createBank!(bankId, {
        name,
        background: "Persistent memory for one RecallDesk demo customer. Keep memories scoped to this customer.",
      });
    }).then(() => { provisionedBanks.add(bankId); });
    provisioning.set(bankId, operation);
    try {
      await operation;
    } finally {
      provisioning.delete(bankId);
    }
  }

  return {
    async retain(customerId: string, content: string) {
      const customer = getDemoCustomer(customerId);
      if (!customer) throw new Error("Unknown demo customer");
      const text = content.trim();
      if (!text) throw new Error("Memory content cannot be empty");
      await ensureBank(customer.bankId, `RecallDesk — ${customer.displayName}`);
      await client.retain(customer.bankId, text, {
        context: "RecallDesk AI customer support interaction",
        timestamp: new Date(),
        metadata: { customerId },
      });
      return { retained: true as const, bankId: customer.bankId };
    },

    async recall(customerId: string, query: string) {
      const customer = getDemoCustomer(customerId);
      if (!customer) throw new Error("Unknown demo customer");
      const text = query.trim();
      if (!text) throw new Error("Recall query cannot be empty");
      await ensureBank(customer.bankId, `RecallDesk — ${customer.displayName}`);
      const result = await client.recall(customer.bankId, text, { maxTokens: 1200, budget: "low" });
      return result.results.map(({ text: memory, type }) => ({ text: sanitizeSensitiveText(memory), type: type ?? "unknown" }));
    },

    async recallIssues(customerId: string, query: string) {
      const memories = await this.recall(customerId, `RecallDesk unresolved issue record: ${query.trim()}`);
      return parseIssueRecords(memories);
    },

    async retainIssueUpdate(
      customerId: string,
      input: Omit<IssueMemoryRecord, "issueId" | "updatedAt"> & { updatedAt?: string },
    ) {
      const { text, record } = formatIssueRecord(customerId, input);
      await this.retain(customerId, text);
      return record;
    },
  };
}

export const customerMemory = createCustomerMemoryService({
  getBankConfig: (...args) => createHindsightClient().getBankConfig(...args),
  createBank: (...args) => createHindsightClient().createBank(...args),
  retain: (...args) => createHindsightClient().retain(...args),
  recall: (...args) => createHindsightClient().recall(...args),
});
