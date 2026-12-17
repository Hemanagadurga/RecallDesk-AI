import assert from "node:assert/strict";
import { test } from "node:test";
import { faqKnowledge, getGroundingFaqs, searchFaq } from "./knowledge.js";

test("public FAQ search still returns all entries for an empty query", () => {
  assert.deepEqual(searchFaq(""), faqKnowledge);
});

test("grounding retrieval returns no entries for empty or unrelated queries", () => {
  assert.deepEqual(getGroundingFaqs(""), []);
  assert.deepEqual(getGroundingFaqs("I need a password reset"), []);
});

test("grounding retrieval selects actual FAQ entries for a tracking question", () => {
  const results = getGroundingFaqs("Where can I find tracking information?");
  assert.ok(results.some((entry) => entry.id === "tracking-link"));
  assert.ok(results.every((entry) => faqKnowledge.some((known) => known.id === entry.id)));
  assert.ok(results.every((entry) => typeof entry.question === "string" && typeof entry.answer === "string"));
});

test("grounding retrieval can expose conflicting supplied entries for prompt-level handling", () => {
  const conflicting = [
    { id: "policy-a", question: "Refund window", answer: "Refunds are always approved." },
    { id: "policy-b", question: "Refund exception", answer: "Refunds are never approved." },
  ];
  const results = getGroundingFaqs("What is the refund policy?", conflicting);
  assert.deepEqual(results.map((entry) => entry.id), ["policy-a", "policy-b"]);
});
