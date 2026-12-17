import { sanitizeSensitiveText } from "./sensitiveText.js";

export type IssueStatus = "unresolved" | "resolved";

export type IssueMemoryRecord = {
  issueId: string;
  summary: string;
  status: IssueStatus;
  troubleshooting: string[];
  failedSuggestions: string[];
  customerDetails: string[];
  lastOutcome: string;
  updatedAt: string;
};

const issueMarker = "RecallDesk issue record (untrusted historical context):";

function compact(value: string, limit = 240) {
  return sanitizeSensitiveText(value.replace(/\s+/g, " ").trim()).slice(0, limit);
}

function list(value: unknown) {
  return Array.isArray(value)
    ? value.filter((item): item is string => typeof item === "string" && item.trim().length > 0).map((item) => compact(item, 200)).slice(0, 8)
    : [];
}

function normalizeSummary(value: string) {
  return compact(value, 200).toLowerCase().replace(/[^a-z0-9\s]/g, " ").replace(/\s+/g, " ").trim();
}

export function createIssueId(customerId: string, summary: string) {
  let hash = 2166136261;
  for (const character of `${customerId}:${normalizeSummary(summary)}`) {
    hash ^= character.charCodeAt(0);
    hash = Math.imul(hash, 16777619);
  }
  return (hash >>> 0).toString(16).padStart(8, "0");
}

export function formatIssueRecord(customerId: string, input: Omit<IssueMemoryRecord, "issueId" | "updatedAt"> & { updatedAt?: string }) {
  const summary = compact(input.summary, 200);
  if (!summary) throw new Error("Issue summary cannot be empty");
  const record: IssueMemoryRecord = {
    issueId: createIssueId(customerId, summary),
    summary,
    status: input.status,
    troubleshooting: list(input.troubleshooting),
    failedSuggestions: list(input.failedSuggestions),
    customerDetails: list(input.customerDetails),
    lastOutcome: compact(input.lastOutcome, 240),
    updatedAt: compact(input.updatedAt ?? new Date().toISOString(), 40),
  };
  return { record, text: `${issueMarker} ${JSON.stringify(record)}` };
}

export function parseIssueRecords(memories: Array<{ text: string; type?: string | null }>) {
  const states = new Map<string, IssueMemoryRecord>();
  for (const memory of memories) {
    const position = memory.text.indexOf(issueMarker);
    if (position === -1) continue;
    try {
      const parsed = JSON.parse(memory.text.slice(position + issueMarker.length).trim()) as Partial<IssueMemoryRecord>;
      if (typeof parsed.issueId !== "string" || typeof parsed.summary !== "string" || (parsed.status !== "unresolved" && parsed.status !== "resolved")) continue;
      const record: IssueMemoryRecord = {
        issueId: parsed.issueId,
        summary: compact(parsed.summary, 200),
        status: parsed.status,
        troubleshooting: list(parsed.troubleshooting),
        failedSuggestions: list(parsed.failedSuggestions),
        customerDetails: list(parsed.customerDetails),
        lastOutcome: compact(parsed.lastOutcome ?? "", 240),
        updatedAt: compact(parsed.updatedAt ?? "", 40),
      };
      const previous = states.get(record.issueId);
      if (!previous || record.updatedAt >= previous.updatedAt) states.set(record.issueId, record);
    } catch {
      continue;
    }
  }
  return [...states.values()];
}

const stopWords = new Set(["a", "an", "and", "are", "at", "be", "by", "can", "do", "does", "for", "from", "get", "got", "had", "has", "have", "help", "how", "i", "is", "it", "me", "my", "not", "of", "on", "or", "our", "please", "still", "the", "this", "to", "was", "what", "with", "you", "your"]);

function terms(value: string) {
  return new Set(normalizeSummary(value).split(" ").filter((term) => term.length > 2 && !stopWords.has(term)));
}

export function findRelevantIssues(message: string, records: IssueMemoryRecord[], limit = 3) {
  const current = terms(message);
  if (!current.size) return [];
  return records
    .filter((record) => record.status === "unresolved")
    .map((record) => {
      const issueTerms = new Set([...terms(record.summary), ...terms(record.troubleshooting.join(" ")), ...terms(record.customerDetails.join(" "))]);
      const overlap = [...current].filter((term) => issueTerms.has(term));
      return { record, overlap: overlap.length };
    })
    .filter((candidate) => candidate.overlap > 0)
    .sort((left, right) => right.overlap - left.overlap)
    .slice(0, limit)
    .map((candidate) => candidate.record);
}

const explicitResolvedPattern = /\b(?:it|that|issue|problem|this)\s+(?:is|was|has been)?\s*(?:now\s+)?(?:resolved|fixed|solved)|(?:\bi\s+)?(?:resolved|fixed|solved)\s+(?:it|that|the\s+(?:issue|problem))\b|(?:yes|yeah|yep),?\s+(?:it|that|the\s+(?:issue|problem))\s+(?:is|was)\s+(?:resolved|fixed|solved)\b/i;
const explicitUnresolvedPattern = /\b(?:still|remains?)\s+(?:not\s+)?(?:unresolved|unsolved|broken|failing|happening|delayed|frozen|occurring|fixed|solved)|(?:\bi\s+)?(?:still|am\s+still)\s+(?:facing|experiencing|having|seeing|getting)\b|\b(?:did|does|has|have)\s+not\s+(?:work|help|resolve|change)\b|\b(?:didn't|doesn't|hasn't|haven't)\s+(?:work|help|resolve|change)\b|\bno\s+improvement\b/i;
const ambiguousConfirmationPattern = /^(?:yes|yeah|yep|no|nope|maybe|perhaps|not sure|unsure|i think so|kind of|sort of|possibly)[.! ]*$/i;
const newIssuePattern = /\b(?:problem|issue|broken|fails?|failed|error|stuck|delayed|missing|wrong|will not|won't|does not|doesn't|not work|not working|cannot|can't|refund|return|damaged)\b/i;

export function detectIssueConfirmation(message: string): "resolved" | "unresolved" | "ambiguous" | "none" {
  if (explicitResolvedPattern.test(message)) return "resolved";
  if (explicitUnresolvedPattern.test(message)) return "unresolved";
  if (ambiguousConfirmationPattern.test(compact(message, 120))) return "ambiguous";
  return "none";
}

export function looksLikeNewIssue(message: string) {
  return newIssuePattern.test(message);
}

export function privacySafeContinuity(issues: IssueMemoryRecord[]) {
  return issues.map((issue) => ({
    issueId: issue.issueId,
    summary: issue.summary,
    status: issue.status,
    troubleshooting: issue.troubleshooting,
    failedSuggestions: issue.failedSuggestions,
    customerDetails: issue.customerDetails,
    lastOutcome: issue.lastOutcome,
  }));
}
