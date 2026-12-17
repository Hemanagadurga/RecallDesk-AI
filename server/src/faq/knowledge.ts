export type FaqEntry = { id: string; question: string; answer: string };

// Keep these general and factual. Add seller-specific policies only from an approved source.
export const faqKnowledge: FaqEntry[] = [
  { id: "order-details", question: "What information should I have ready when asking about an order?", answer: "Have your order reference, seller name, order date, and any tracking link or recent status available. Share only details you are comfortable providing." },
  { id: "tracking-link", question: "Where can I find order tracking information?", answer: "Check the order confirmation or dispatch message from the seller. If it includes a carrier link, use that carrier's official tracking page." },
  { id: "tracking-stale", question: "What should I do if tracking has not updated?", answer: "Check the carrier's official page again and contact the seller or carrier with your order reference to ask for the latest status. This demo cannot check tracking for you." },
  { id: "assistant-limits", question: "Can RecallDesk issue a refund or contact a seller?", answer: "No. This demo can offer general guidance, but it cannot access order systems, issue refunds, contact sellers, or open investigations." },
];

export function searchFaq(query: string) {
  const terms = query.toLocaleLowerCase().match(/[\p{L}\p{N}]+/gu) ?? [];
  if (terms.length === 0) return faqKnowledge;
  return faqKnowledge
    .map((entry) => {
      const text = `${entry.question} ${entry.answer}`.toLocaleLowerCase();
      const score = terms.reduce((total, term) => total + (text.includes(term) ? 1 : 0), 0);
      return { entry, score };
    })
    .filter(({ score }) => score > 0)
    .sort((a, b) => b.score - a.score)
    .slice(0, 10)
    .map(({ entry }) => entry);
}

const groundingAliases: Record<string, string[]> = {
  "order-details": ["order reference", "seller name", "order date", "ఆర్డర్", "ऑर्डर"],
  "tracking-link": ["tracking link", "track", "carrier", "dispatch", "ట్రాకింగ్", "ట్రాక్", "ट्रैकिंग", "ट्रैक"],
  "tracking-stale": ["tracking not updated", "stale tracking", "latest status", "delayed", "delivery update", "డెలివరీ", "डिलीवरी"],
  "assistant-limits": ["refund", "payment", "contact seller", "investigation", "రిఫండ్", "रिफंड"],
};
const groundingStopWords = new Set(["a", "an", "and", "are", "at", "be", "by", "can", "do", "does", "for", "from", "get", "has", "have", "how", "i", "in", "is", "it", "me", "my", "of", "on", "or", "please", "should", "the", "to", "was", "what", "where", "with", "you", "your"]);

export function getGroundingFaqs(query: string, knowledge: FaqEntry[] = faqKnowledge) {
  const terms = (query.toLocaleLowerCase().match(/[\p{L}\p{N}]+/gu) ?? []).filter((term) => !groundingStopWords.has(term));
  if (terms.length === 0) return [];
  return knowledge
    .map((entry) => {
      const text = `${entry.question} ${entry.answer} ${(groundingAliases[entry.id] ?? []).join(" ")}`.toLocaleLowerCase();
      const score = terms.reduce((total, term) => total + (text.includes(term) ? 1 : 0), 0);
      return { entry, score };
    })
    .filter(({ score }) => score > 0)
    .sort((left, right) => right.score - left.score)
    .slice(0, 3)
    .map(({ entry }) => entry);
}
