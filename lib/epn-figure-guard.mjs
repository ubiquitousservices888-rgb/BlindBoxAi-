// Fail closed for known unreviewed/placeholder identities before creating an EPN target.
// This is a targeted safety guard, not proof of complete market-evidence verification.
const PLACEHOLDER_TOKEN = /\b(?:ADD|INSERT|REPLACE|YOUR)_[A-Z0-9_]+\b/;
const PLACEHOLDER_TEXT = /\bplaceholder\b|example\.com/i;

export function figureHasUnreviewedIdentity(figure) {
  if (!figure || typeof figure.name !== "string" || !figure.name.trim()) return true;
  // Only explicitly reviewed identities may be used in outbound commerce routes.
  if (figure.needsReview !== false) return true;
  return PLACEHOLDER_TOKEN.test(figure.name) || PLACEHOLDER_TEXT.test(figure.name);
}
