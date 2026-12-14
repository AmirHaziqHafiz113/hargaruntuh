/** Pure unit-anchored spec/capacity token extraction ("2.0HP", "30L", "55 inch") shared by matching and query building. */

/**
 * Numeric spec/capacity tokens ("30L", "1500W", "220V", "6.7 inch",
 * "10000mAh") — a generic, unit-anchored pattern so it never matches a bare
 * number (a model number, a year, a price) without a recognisable unit
 * suffix attached.
 */
const SIZE_TOKEN_PATTERN = /\b(\d+(?:\.\d+)?)\s?(l|ml|kg|g|w|kw|v|mah|tb|gb|mm|cm|hp|inch|in)\b/gi;
const INCH_QUOTE_PATTERN = /\b(\d+(?:\.\d+)?)"/g;

export interface SizeToken {
  unit: string;
  value: number;
}

/** Never throws. Returns [] for text with no unit-anchored numeric token. */
export function extractSizeTokens(text: string): SizeToken[] {
  const tokens: SizeToken[] = [];
  const lower = text.toLowerCase();

  SIZE_TOKEN_PATTERN.lastIndex = 0;
  let match: RegExpExecArray | null;

  while ((match = SIZE_TOKEN_PATTERN.exec(lower)) !== null) {
    const value = Number(match[1]);
    const unit = match[2] === "in" ? "inch" : match[2];

    if (Number.isFinite(value)) {
      tokens.push({ unit, value });
    }
  }

  INCH_QUOTE_PATTERN.lastIndex = 0;

  while ((match = INCH_QUOTE_PATTERN.exec(lower)) !== null) {
    const value = Number(match[1]);

    if (Number.isFinite(value)) {
      tokens.push({ unit: "inch", value });
    }
  }

  return tokens;
}

