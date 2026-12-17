import assert from "node:assert/strict";
import { test } from "node:test";
import { sanitizeSensitiveText } from "./sensitiveText.js";

test("sensitive verification credentials, provider keys, and UUIDs are redacted", () => {
  const text = "Phase 2 verification token abcDEF123, UUID 123e4567-e89b-42d3-a456-426614174000, key hsk_1234567890abcdef, bearer Bearer abcdefghijklmnop123, JWT eyJabcdefghijk.eyJabcdefghijk.eyJabcdefghijk";
  const safe = sanitizeSensitiveText(text);
  assert.doesNotMatch(safe, /abcDEF123|123e4567-e89b-42d3-a456-426614174000|hsk_1234567890abcdef|abcdefghijklmnop123|eyJabcdefghijk/);
  assert.match(safe, /verification credential \[redacted\]/);
});

test("the browser-reported regression UUID is redacted exactly", () => {
  const uuid = "7f77fb7f-576a-458c-9bae-2fbc872b99e4";
  assert.equal(sanitizeSensitiveText(`remember ${uuid}`), "remember [redacted identifier]");
});
