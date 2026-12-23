import type { FetchSession } from '../net/session';

export interface RenderRequest { url: string; html: string; session: FetchSession; budgetMs: number }
export type RenderResult =
  /** `incomplete` lists reads that were refused or failed and could have carried product data. */
  | { ok: true; html: string; incomplete: string[]; ms: number }
  | { ok: false; reason: string; ms: number };
export interface Renderer { render(req: RenderRequest): Promise<RenderResult>; close(): Promise<void> }
