import assert from "node:assert/strict";
import { test } from "node:test";
import { detectIssueConfirmation, findRelevantIssues, formatIssueRecord, parseIssueRecords, type IssueMemoryRecord } from "./issueMemory.js";

function issue(summary: string, overrides: Partial<IssueMemoryRecord> = {}): IssueMemoryRecord {
  const base = formatIssueRecord("alice", {
    summary,
    status: "unresolved",
    troubleshooting: [],
    failedSuggestions: [],
    customerDetails: [],
    lastOutcome: "Reported by customer.",
  }).record;
  return { ...base, ...overrides };
}

test("issue records round trip with stable per-customer issue IDs", () => {
  const input = {
    summary: "Delayed order",
    status: "unresolved" as const,
    troubleshooting: ["Waited 24 hours"],
    failedSuggestions: ["Refund"],
    customerDetails: ["Order placed last week"],
    lastOutcome: "Unresolved",
  };
  const first = formatIssueRecord("alice", input);
  assert.equal(formatIssueRecord("alice", { ...input, status: "resolved" }).record.issueId, first.record.issueId);
  assert.notEqual(formatIssueRecord("jordan", { ...input, status: "resolved" }).record.issueId, first.record.issueId);
  const parsed = parseIssueRecords([{ text: first.text, type: "experience" }]);
  assert.deepEqual(parsed, [first.record]);
});

test("latest record wins per issue and resolved state supersedes unresolved state", () => {
  const initial = issue("Delayed order", { updatedAt: "2026-01-01T00:00:00.000Z" });
  const resolved = issue("Delayed order", { status: "resolved", updatedAt: "2026-01-02T00:00:00.000Z" });
  const parsed = parseIssueRecords([
    { text: formatIssueRecord("alice", resolved).text, type: "experience" },
    { text: formatIssueRecord("alice", initial).text, type: "experience" },
  ]);
  assert.equal(parsed.length, 1);
  assert.equal(parsed[0].status, "resolved");
});

test("issue matching links related follow-ups and rejects unrelated new issues", () => {
  const issues = [
    issue("Delayed order", { troubleshooting: ["Waited 24 hours"], failedSuggestions: ["Refund"] }),
    issue("Printer will not print", { customerDetails: ["Paper jam"] }),
  ];
  assert.equal(findRelevantIssues("My order is still delayed", issues)[0]?.summary, "Delayed order");
  assert.deepEqual(findRelevantIssues("My printer has a paper jam", issues).map((item) => item.summary), ["Printer will not print"]);
  assert.deepEqual(findRelevantIssues("I need a password reset", issues), []);
});

test("multiple unresolved issues remain independent", () => {
  const issues = [
    issue("Delayed order", { troubleshooting: ["Waited 24 hours"] }),
    issue("Printer will not print", { customerDetails: ["Paper jam"] }),
  ];
  const matched = findRelevantIssues("The delayed order is still unresolved", issues);
  assert.deepEqual(matched.map((item) => item.summary), ["Delayed order"]);
  assert.equal(issues[1].status, "unresolved");
});

test("confirmation detection distinguishes explicit, ambiguous, and absent responses", () => {
  assert.equal(detectIssueConfirmation("Yes, that issue is resolved."), "resolved");
  assert.equal(detectIssueConfirmation("The order is still not solved."), "unresolved");
  assert.equal(detectIssueConfirmation("Yes"), "ambiguous");
  assert.equal(detectIssueConfirmation("Maybe"), "ambiguous");
  assert.equal(detectIssueConfirmation("What should I try next?"), "none");
});

test("continuity context omits record timestamps and sensitive identifiers", () => {
  const record = issue("Delayed order", { issueId: "123e4567-e89b-42d3-a456-426614174000", customerDetails: ["verification token abcDEF123"] });
  const context = JSON.stringify(parseIssueRecords([{ text: formatIssueRecord("alice", record).text, type: "experience" }]));
  assert.doesNotMatch(context, /abcDEF123|verification token/);
});
