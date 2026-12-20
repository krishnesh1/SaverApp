import { validateUrl } from './urlValidator';

const URL_IN_TEXT_RE = /https:\/\/[^\s<>"'`]+/i;
const TRAILING_PUNCT_RE = /[.,;:!?"')>\]]+$/;

/**
 * Extracts and validates the first safe HTTPS URL from shared text or clipboard content.
 * Returns the normalized URL string, or null if no valid public HTTPS URL is found.
 */
export function extractLink(raw: string | null | undefined): string | null {
  if (!raw) return null;
  const match = raw.match(URL_IN_TEXT_RE);
  if (!match) return null;

  const candidate = match[0].replace(TRAILING_PUNCT_RE, '');
  try {
    return validateUrl(candidate).toString();
  } catch {
    return null;
  }
}
