/**
 * Pure email normalization/validation for price alerts. No database.
 *
 * Normalization exists so "Foo@Example.com " and "foo@example.com" are
 * recognized as the SAME subscriber (one active alert per email+product+
 * trigger-mode combination — see service.ts) rather than silently creating
 * duplicates that differ only by case/whitespace.
 */

const MAX_EMAIL_LENGTH = 254; // RFC 5321 maximum mailbox length.

/**
 * A conservative, deliberately simple RFC-5322-ish check — this project has
 * no need to validate every edge case the spec allows (quoted strings,
 * comments, ...), only to reject obviously malformed input before it reaches
 * a database write or an eventual outbound send. One "@", a non-empty local
 * part, and a domain part containing at least one "." are enough to catch
 * real mistakes without rejecting real addresses.
 */
const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

/** Trims and lowercases — email addresses are effectively case-insensitive in practice (the domain part always is; treating the local part the same way is the standard pragmatic choice essentially every mail provider and web app makes). Never throws. */
export function normalizeEmail(raw: string): string {
  return raw.trim().toLowerCase();
}

export function isValidEmail(normalizedEmail: string): boolean {
  return (
    normalizedEmail.length > 0 &&
    normalizedEmail.length <= MAX_EMAIL_LENGTH &&
    EMAIL_PATTERN.test(normalizedEmail)
  );
}

/**
 * Masks an email for display in an operational context where the full
 * address isn't necessary (the admin table — see this task's own "do not
 * show full email addresses unnecessarily" rule). Keeps the first character
 * of the local part and the whole domain, e.g. "f***@gmail.com". A
 * single-character local part still masks to at least one placeholder
 * character, never revealing the address is exactly one character long by
 * producing an empty mask.
 */
export function maskEmail(email: string): string {
  const atIndex = email.indexOf("@");

  if (atIndex <= 0) {
    // Malformed input reaching this function is a defensive-only case —
    // isValidEmail() should have already rejected it — but this function
    // must still never throw or echo the raw value back unmasked.
    return "***";
  }

  const localPart = email.slice(0, atIndex);
  const domain = email.slice(atIndex + 1);

  return `${localPart[0]}***@${domain}`;
}
