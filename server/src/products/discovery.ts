import { BUSINESS_CATALOGUE_NOTICE, BUSINESS_CATALOGUE_SOURCE, businessCatalogue, type BusinessProduct } from "./catalogue.js";

export type ProductDiscoveryContext = {
  business: {
    source: typeof BUSINESS_CATALOGUE_SOURCE;
    notice: string;
    matches: BusinessProduct[];
  };
  external: {
    source: "External Demo Source (DummyJSON)";
    configured: false;
    status: "not_configured";
    message: string;
  };
};

const STOP_WORDS = new Set(["a", "an", "and", "any", "anything", "are", "at", "be", "below", "best", "bought", "budget", "but", "by", "can", "cheap", "cheaper", "compare", "comparison", "cost", "do", "does", "for", "from", "get", "have", "how", "i", "in", "is", "it", "list", "look", "looking", "max", "maximum", "me", "more", "my", "need", "of", "on", "or", "paid", "please", "price", "prices", "product", "products", "recommend", "show", "something", "specs", "specifications", "tell", "that", "the", "their", "there", "these", "this", "to", "under", "up", "want", "what", "which", "who", "with", "you", "your"]);

const PRODUCT_NOUN_PATTERN = /\b(?:products?|catalogue|catalog|earbuds?|headphones?|headsets?|smartwatch(?:es)?|watches|watch|chargers?|sleeves?|audio|wearables?|accessories)\b/i;
const PRODUCT_INTENT_PATTERN = /\b(?:show|find|search|look for|recommend|suggest|list|tell me about|compare|comparison|versus|vs|difference|better|price|prices|cost|how much|specs|specifications|features|available|availability|in stock|do you have|do you sell|sell|offer|under|below|less than|up to|budget|maximum|max)\b/i;
const BUDGET_PATTERN = /(?:under|below|less\s+than|at\s+most|up\s+to|max(?:imum)?(?:\s+of)?|budget(?:\s+of)?)\s*(?:\$|usd\s*)?(\d+(?:\.\d{1,2})?)/i;

function tokenize(text: string) {
  return (text.toLocaleLowerCase().match(/[\p{L}\p{N}.+-]+/gu) ?? []).filter((term) => term.length > 1 && !STOP_WORDS.has(term));
}

function tokenSet(text: string) {
  return new Set(tokenize(text.replace(/([a-z])([A-Z])/g, "$1 $2")));
}

function parseBudget(query: string) {
  const match = query.match(BUDGET_PATTERN);
  if (!match) return null;
  const value = Number(match[1]);
  return Number.isFinite(value) && value > 0 ? { value, text: match[0] } : null;
}

function scoreProduct(product: BusinessProduct, terms: string[]) {
  const nameTokens = tokenSet(product.name);
  const categoryTokens = tokenSet(product.category);
  const specTokens = tokenSet(Object.entries(product.specs).map(([key, value]) => `${key} ${value}`).join(" "));
  let score = 0;
  for (const term of terms) {
    if (nameTokens.has(term)) score += 5;
    else if (categoryTokens.has(term)) score += 4;
    else if (specTokens.has(term)) score += 3;
  }
  return score;
}

export function hasProductDiscoveryIntent(query: string) {
  const text = query.trim();
  return Boolean(text && PRODUCT_INTENT_PATTERN.test(text) && PRODUCT_NOUN_PATTERN.test(text));
}

export function searchBusinessCatalogue(query: string, limit = 5) {
  const budget = parseBudget(query);
  const terms = tokenize(budget ? query.replace(budget.text, " ") : query);
  if (!terms.length) return [];

  return businessCatalogue
    .map((product) => ({ product, score: scoreProduct(product, terms) }))
    .filter((entry) => entry.score > 0 && (budget === null || entry.product.price <= budget.value))
    .sort((left, right) => right.score - left.score || left.product.price - right.product.price || left.product.id.localeCompare(right.product.id))
    .slice(0, limit)
    .map((entry) => entry.product);
}

export function discoverProducts(query: string): ProductDiscoveryContext {
  return {
    business: {
      source: BUSINESS_CATALOGUE_SOURCE,
      notice: BUSINESS_CATALOGUE_NOTICE,
      matches: searchBusinessCatalogue(query),
    },
    external: {
      source: "External Demo Source (DummyJSON)",
      configured: false,
      status: "not_configured",
      message: "External online product search is not configured in Batch 1. No external products were searched or fabricated.",
    },
  };
}

export function formatProductContext(context: ProductDiscoveryContext) {
  const businessLines = context.business.matches.length
    ? context.business.matches.map((product) => `- name: ${product.name}
  source: ${context.business.source}
  category: ${product.category}
  price: ${product.currency} ${product.price.toFixed(2)}
  availability: ${product.availability === "out_of_stock" ? "out_of_stock (unavailable; do not recommend as purchasable)" : product.availability}
  description: ${product.description}
  specs: ${Object.entries(product.specs).map(([key, value]) => `${key}=${value}`).join("; ")}`).join("\n")
    : "- No matching products found in the Demo Business Catalogue.";

  return [
    `Business catalogue source: ${context.business.source}`,
    `Business catalogue notice: ${context.business.notice}`,
    "Business catalogue matches:",
    businessLines,
    `External source: ${context.external.source}`,
    `External source status: ${context.external.status}`,
    `External source message: ${context.external.message}`,
  ].join("\n");
}
