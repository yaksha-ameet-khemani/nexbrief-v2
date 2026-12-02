export interface GroqRateLimitInfo {
  limitRequests: string | null;
  remainingRequests: string | null;
  resetRequests: string | null;
  limitTokens: string | null;
  remainingTokens: string | null;
  resetTokens: string | null;
  capturedAt: string;
}

export interface SourceStats {
  total: number;
  summarized: number;
  pending: number;
  groqSummarized: number;
  cloudflareSummarized: number;
}

export interface PendingArticleSummary {
  title: string;
  source: string;
  url: string;
  publishedAt: string;
}

export interface FailingSource {
  source: string;
  consecutiveFailures: number;
  lastError: string | null;
  lastSuccessAt: string | null;
}

export interface StatusResponse {
  serverTime: string;
  nextRunAt: string;
  totalArticles: number;
  summarized: number;
  pending: number;
  summarizedByGroq: number;
  summarizedByCloudflare: number;
  bySource: Record<string, SourceStats>;
  pendingArticles: PendingArticleSummary[];
  lastRunAt: string | null;
  lastRunNewArticles: number | null;
  lastRunBacklogCleared: number | null;
  lastRunRateLimited: boolean | null;
  lastRunSummarizedByGroq: number | null;
  lastRunSummarizedByCloudflare: number | null;
  groqRateLimit: GroqRateLimitInfo | null;
  disabledSources: string[];
  autoPausedSources: string[];
  autoPauseThreshold: number;
  // Optional so the page still renders against a worker deployed before
  // feed-health tracking existed.
  failingSources?: FailingSource[];
  feedFailureThreshold?: number;
}
