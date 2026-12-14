import { MARKETING } from "../config";
import { fitTitle, hookFor, pickVariant, priceLine, type CopyInput } from "./shared";

/** X: deal-first, scannable, no preamble. Hook line, title, one price line, link, one hashtag. Never exceeds 280 characters. */
export function renderX(input: CopyInput, variant = pickVariant(`${input.dealId}|x`)): string {
  const build = (titleMax: number): string =>
    [`${hookFor(input, variant, "x")}:`, fitTitle(input.title, titleMax), priceLine(input, true), input.destinationUrl, "#Cheapskit"].join("\n");

  let titleMax = MARKETING.X_TITLE_MAX;
  let text = build(titleMax);

  // Shrink only the title; the link and the facts are never cut.
  while (text.length > MARKETING.X_MAX_LENGTH && titleMax > 20) {
    titleMax -= 8;
    text = build(titleMax);
  }

  return text;
}
