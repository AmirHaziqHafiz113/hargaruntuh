/**
 * Public surface of the provider-neutral feed engine — file parsing only
 * (layer A in the task's diagram). Column mapping and Shopee-specific
 * conversion live one layer up, in src/ingestion/adapters/shopee-my/feed/.
 */

export { parseCsv, parseTsv, stripBom } from "./csv";
export { parseJsonArray, parseNdjson } from "./json";
export {
  MAX_FEED_FILE_BYTES,
  MAX_FEED_ROWS,
  MAX_PARSE_ERRORS_SHOWN,
  MAX_PREVIEW_ROWS,
} from "./limits";
export { detectFeedFormat, readFeedText } from "./reader";
export type { FeedFormat, FeedParseError, FeedParseResult, FeedRow, ParsedFeed } from "./types";
