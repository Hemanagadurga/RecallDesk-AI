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
