/** Every number here is a product choice from the MVP spec, not a vendor requirement. */
export const RULES_VERSION = '2026-07.1';
export const SCORE_VERSION = 1;
export const CONSENT_VERSION = 'help-contact-v1';
export const CONSENT_TEXT =
  'Contact me by email about fixing the issues in this report. This does not sign me up for marketing.';

export const USER_AGENT = 'AgentReadinessScanner/0.1 (read-only storefront audit)';
/** Product token matched against robots.txt groups (RFC 9309). */
export const ROBOTS_TOKEN = 'AgentReadinessScanner';

export const LIMITS = {
  targetPdps: 10,
  maxOffers: 30,
  variantsPerPdp: 3,
  maxCandidates: 500,
  maxPolicyPages: 4,
  maxCollections: 3,
  maxSitemaps: 6,
  maxRenders: 5,
  maxFetches: 30,
  maxRedirects: 5,
  minIntervalMs: 1_000,
  wallMs: 90_000,
  /** Reserved at the end of the wall budget for scoring and persistence. */
  finishReserveMs: 5_000,
  requestTimeoutMs: 10_000,
  renderMs: 8_000,
  maxHtmlBytes: 2 * 1024 * 1024,
  maxFeedBytes: 5 * 1024 * 1024,
  maxRetryAfterMs: 5_000,
  feedFreshMs: 48 * 3_600_000,
  feedFutureSkewMs: 5 * 60_000,
  feedCompareRows: 10,
  feedMinRows: 3,
  minCoverage: 70,
  minPdps: 3,
} as const;

export const RETENTION_DAYS = 30;
export const DEDUPE_HOURS = 6;
