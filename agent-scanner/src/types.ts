export type Status = 'PASS' | 'FAIL' | 'UNKNOWN' | 'N/A';
export type Group = 'A' | 'B' | 'C' | 'D' | 'E' | 'F' | 'G';
export type RuleUnit = 'page' | 'product' | 'offer' | 'store';
export type Stage = 'raw' | 'rendered' | 'both';
export type Platform = 'shopify' | 'woocommerce' | 'unknown';

export interface Evidence {
  /** Sanitised page URL: no query other than a variant selector. */
  url?: string;
  stage?: Stage;
  observed: Record<string, string | number | boolean | null>;
  warnings?: string[];
}

export interface Finding {
  ruleId: string;
  unitKey: string;
  status: Status;
  reasonCode: string;
  evidence: Evidence;
  checkedAt: string;
  parserPath: string;
}
