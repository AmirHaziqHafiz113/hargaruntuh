import { MARKETING } from "../config";
import { fitTitle, hookFor, pickVariant, priceLine, type CopyInput } from "./shared";

/** Threads: conversational, a little more explanatory, short paragraphs. Never exceeds 500 characters. */
export function renderThreads(input: CopyInput, variant = pickVariant(`${input.dealId}|threads`)): string {
  const intro = [`${hookFor(input, variant, "threads")} 👀`, `Found this on ${input.merchant}: ${"{title}"}`];
  const closing = ["Check the latest price here:", input.destinationUrl, "", "#Cheapskit #Deals"];

  const build = (titleMax: number): string =>
    [intro[0], "", intro[1].replace("{title}", fitTitle(input.title, titleMax)), "", priceLine(input, false), "", ...closing].join("\n");

  let titleMax = MARKETING.THREADS_TITLE_MAX;
  let text = build(titleMax);

  while (text.length > MARKETING.THREADS_MAX_LENGTH && titleMax > 20) {
    titleMax -= 10;
    text = build(titleMax);
  }

  return text;
}
