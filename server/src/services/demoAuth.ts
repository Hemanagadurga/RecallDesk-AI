import { createHash, randomBytes, scryptSync, timingSafeEqual } from "node:crypto";

const keyLength = 64;

export function createDemoPasswordHash(password: string, salt = randomBytes(16)) {
  return `${salt.toString("hex")}:${scryptSync(password, salt, keyLength).toString("hex")}`;
}

export function verifyDemoPassword(password: string, encodedHash: string | undefined) {
  if (!encodedHash) return false;
  const [saltHex, hashHex, extra] = encodedHash.split(":");
  if (extra !== undefined || !/^[a-f\d]{32}$/i.test(saltHex ?? "") || !/^[a-f\d]{128}$/i.test(hashHex ?? "")) return false;
  const expected = Buffer.from(hashHex, "hex");
  const actual = scryptSync(password, Buffer.from(saltHex, "hex"), keyLength);
  return timingSafeEqual(actual, expected);
}

export function createSessionToken() {
  return randomBytes(32).toString("base64url");
}

export function hashSessionToken(token: string) {
  return createHash("sha256").update(token).digest("hex");
}
