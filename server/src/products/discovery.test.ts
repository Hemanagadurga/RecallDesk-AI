import assert from "node:assert/strict";
import { test } from "node:test";
import type { BusinessProduct } from "./catalogue.js";
import { discoverProducts, formatProductContext, hasProductDiscoveryIntent, searchBusinessCatalogue } from "./discovery.js";

function names(products: BusinessProduct[]) {
  return products.map((product) => product.name);
}

test("relevant product names and categories are matched without description-only hits", () => {
  assert.deepEqual(names(searchBusinessCatalogue("earbuds")), ["RecallDesk Wireless Earbuds"]);
  assert.deepEqual(names(searchBusinessCatalogue("audio")), ["RecallDesk Wireless Earbuds", "RecallDesk Noise-Cancel Headphones"]);
  assert.deepEqual(searchBusinessCatalogue("tablet"), []);
});

test("budget-only queries return no matches", () => {
  assert.deepEqual(searchBusinessCatalogue("under $60"), []);
  assert.deepEqual(searchBusinessCatalogue("budget of $60"), []);
});

test("unrelated searches never return matches through budget fallback", () => {
  assert.deepEqual(searchBusinessCatalogue("mountain bike"), []);
  assert.deepEqual(searchBusinessCatalogue("mountain bike under $100"), []);
});

test("explicit budget ceilings filter relevant matches", () => {
  assert.deepEqual(names(searchBusinessCatalogue("earbuds under $60")), ["RecallDesk Wireless Earbuds"]);
  assert.deepEqual(names(searchBusinessCatalogue("headphones below $150")), ["RecallDesk Noise-Cancel Headphones"]);
  assert.deepEqual(names(searchBusinessCatalogue("charger budget of $30")), ["RecallDesk USB-C Charger 30W"]);
  assert.deepEqual(searchBusinessCatalogue("earbuds under $10"), []);
});

test("ordinary price mentions are not treated as budget ceilings", () => {
  assert.deepEqual(names(searchBusinessCatalogue("I paid $10 for a charger")), ["RecallDesk USB-C Charger 30W"]);
  assert.deepEqual(names(searchBusinessCatalogue("I paid $60 for earbuds")), ["RecallDesk Wireless Earbuds"]);
});

test("out-of-stock availability is preserved and not presented as purchasable", () => {
  const matches = searchBusinessCatalogue("laptop sleeve");
  assert.deepEqual(names(matches), ["RecallDesk Laptop Sleeve 14-inch"]);
  assert.equal(matches[0]?.availability, "out_of_stock");
  const context = formatProductContext(discoverProducts("show me laptop sleeves"));
  assert.match(context, /out_of_stock \(unavailable; do not recommend as purchasable\)/);
});

test("comparisons return only relevant products", () => {
  assert.deepEqual(names(searchBusinessCatalogue("compare earbuds and headphones")), ["RecallDesk Wireless Earbuds", "RecallDesk Noise-Cancel Headphones"]);
});

test("result limits are deterministic", () => {
  assert.deepEqual(names(searchBusinessCatalogue("audio", 1)), ["RecallDesk Wireless Earbuds"]);
  assert.deepEqual(names(searchBusinessCatalogue("audio", 2)), ["RecallDesk Wireless Earbuds", "RecallDesk Noise-Cancel Headphones"]);
});

test("product intent requires both intent and a product subject", () => {
  assert.equal(hasProductDiscoveryIntent("Show me earbuds under $60"), true);
  assert.equal(hasProductDiscoveryIntent("compare earbuds and headphones"), true);
  assert.equal(hasProductDiscoveryIntent("Are earbuds in stock?"), true);
  assert.equal(hasProductDiscoveryIntent("How much are your earbuds?"), true);
  assert.equal(hasProductDiscoveryIntent("My order is delayed"), false);
  assert.equal(hasProductDiscoveryIntent("I paid $60 for earbuds"), false);
  assert.equal(hasProductDiscoveryIntent("Is the corner chipped?"), false);
  assert.equal(hasProductDiscoveryIntent(""), false);
  assert.equal(hasProductDiscoveryIntent("నాకు ఇయర్ బడ్స్ కావాలి"), false);
});

test("external discovery remains explicitly not configured", () => {
  assert.deepEqual(discoverProducts("show me external products").external, {
    source: "External Demo Source (DummyJSON)",
    configured: false,
    status: "not_configured",
    message: "External online product search is not configured in Batch 1. No external products were searched or fabricated.",
  });
});
