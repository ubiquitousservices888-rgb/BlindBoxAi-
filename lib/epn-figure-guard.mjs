// Fail closed for known unreviewed/placeholder identities before creating an EPN target.
// This is a targeted safety guard, not proof of complete market-evidence verification.
const PLACEHOLDER = /\b(?:ADD|INSERT|REPLACE|YOUR)_[A-Z0-9_]+\b|\bplaceholder\b|example\.com/i;

export function figureHasUnreviewedIdentity(figure) {
  if (!figure || typeof figure.name !== "string") return true;
  if (figure.needsReview === true) return true;
  return PLACEHOLDER.test(figure.name);
}
