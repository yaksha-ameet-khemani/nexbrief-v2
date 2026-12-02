export interface Article {
  id: string;
  title: string;
  url: string;
  source: string;
  category: string;
  language: string;
  thumbnailUrl: string | null;
  author: string | null;
  description: string | null;
  publishedAt: string; // ISO 8601
  rawContent: string | null;
  summary: string | null;
  // Which lane produced `summary` — null while pending, or if it was never
  // set (legacy articles from before this field existed).
  summarizedBy: "groq" | "cloudflare" | null;
  searchQuery: string | null;
  links: Record<string, string> | null;
  createdAt: string; // ISO 8601
  // How many times fetching this article's page has come up empty. Only set
  // for articles that ended up with no content at all (scrape failed and no
  // feed description to fall back on) — Phase 0's retryFailedScrapes uses it
  // to retry a few runs and then give up.
  scrapeAttempts?: number;
}

// Shape produced by the RSS-fetch phase, before scraping/summarizing has happened.
export type FetchedArticle = Omit<
  Article,
  "id" | "rawContent" | "summary" | "summarizedBy" | "searchQuery" | "links" | "createdAt" | "scrapeAttempts"
>;

export interface PageResponse<T> {
  content: T[];
  totalElements: number;
  totalPages: number;
  number: number;
  size: number;
}

export interface GroqRateLimitInfo {
  limitRequests: string | null;
  remainingRequests: string | null;
  resetRequests: string | null;
  limitTokens: string | null;
  remainingTokens: string | null;
  resetTokens: string | null;
  capturedAt: string; // ISO 8601
}

export interface PipelineMeta {
  lastRunAt: string; // ISO 8601
  lastRunNewArticles: number;
  lastRunBacklogCleared: number;
  lastRunRateLimited: boolean;
  // Combined across backlog (Phase 0) and new-article (Phase 2+3)
  // summarization this run, split by which lane produced each summary.
  lastRunSummarizedByGroq: number;
  lastRunSummarizedByCloudflare: number;
  groqRateLimit: GroqRateLimitInfo | null;
}

// Lets a source be paused without a redeploy — e.g. to stop a source with a
// huge backlog from eating the shared Groq quota for a while. Paused sources
// are skipped entirely: no new-article fetching, no backlog summarization.
// Their already-fetched articles stay visible on the site as-is.
export interface SourceConfig {
  disabledSources: string[];
}

// Per-source record of whether the feed fetch itself is working, kept across
// runs so a feed that's silently dead (e.g. a publisher retiring its RSS URL)
// shows up on /status instead of just quietly producing zero articles.
export interface FeedHealthEntry {
  consecutiveFailures: number;
  lastError: string | null;
  lastFailureAt: string | null; // ISO 8601
  lastSuccessAt: string | null; // ISO 8601
}
export type FeedHealth = Record<string, FeedHealthEntry>;

export interface Env {
  NEXBRIEF_KV: KVNamespace;
  AI: Ai;
  GROQ_API_KEY: string;
  GROQ_API_URL: string;
  GROQ_API_MODEL: string;
  REFRESH_SECRET: string;
}
