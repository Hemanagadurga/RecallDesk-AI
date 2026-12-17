const sensitivePatterns = [
  /\b(?:hsk_|gsk_|sk-)[A-Za-z0-9_-]{8,}\b/gi,
  /\bBearer\s+[A-Za-z0-9._~+/-]{12,}/gi,
  /\beyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\b/gi,
  /\b[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}\b/gi,
  /\b((?:customer\s+)?verification|security|one[- ]time|authentication)\s+(token|code|passcode|otp)\s*(?:is|:|=|#|-)?\s*[A-Za-z0-9_-]{4,}\b/gi,
];

export function sanitizeSensitiveText(text: string) {
  return sensitivePatterns.reduce((safeText, pattern) => safeText.replace(pattern, (match) => {
    const label = /verification|security|one[- ]time|authentication/i.exec(match)?.[0];
    if (label) return `${label} credential [redacted]`;
    return "[redacted identifier]";
  }), text);
}
