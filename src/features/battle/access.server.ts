import "server-only";

// Compatibility name for existing callers. The shared session/RPC guards require
// a verified Google identity and real Auth session; email allowlists are retired.
export function isBattleValidationAccount(email: string): boolean {
  const normalized = email.trim().toLowerCase();
  return /^[^@\s]+@[^@\s]+$/.test(normalized);
}
