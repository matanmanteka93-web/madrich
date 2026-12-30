/** RFC 9309 parser: merged groups, longest match, allow on ties, `*` and `$`. */
export interface Robots { allows(pathAndQuery: string): boolean; sitemaps: string[] }
interface Line { allow: boolean; pattern: string }

const MAX_BYTES = 512 * 1024;
const norm = (s: string) => s.replace(/%[0-9a-f]{2}/gi, (m) => m.toUpperCase()).replace(/[^\u0000-\u007f]+/g, (c) => { try { return encodeURIComponent(c); } catch { return c; } });

export function parseRobots(text: string, token: string): Robots {
  const groups = new Map<string, Line[]>();
  const sitemaps: string[] = [];
  let agents: string[] = [], inRules = false;
  for (const raw of text.slice(0, MAX_BYTES).replace(/^\uFEFF/, '').split(/\r\n|\r|\n/)) {
    const m = raw.replace(/#.*/, '').match(/^\s*([\w-]+)\s*:\s*(.*?)\s*$/);
    if (!m) continue;
    const key = m[1]!.toLowerCase(), value = m[2]!;
    if (key === 'sitemap') sitemaps.push(value);
    else if (key === 'user-agent') {
      if (inRules) { agents = []; inRules = false; }
      const a = value === '*' ? '*' : (value.match(/^[A-Za-z_-]+/)?.[0] ?? '').toLowerCase();
      agents.push(a);
      if (!groups.has(a)) groups.set(a, []);
    } else if (key === 'allow' || key === 'disallow') {
      inRules = true;
      if (value) for (const a of agents) groups.get(a)!.push({ allow: key === 'allow', pattern: norm(value) });
    }
  }
  const lines = groups.get(token.toLowerCase()) ?? groups.get('*') ?? [];
  return {
    sitemaps,
    allows(p) {
      const path = norm(p);
      if (path === '/robots.txt') return true;
      let best: Line | undefined;
      for (const l of lines) {
        if (!matches(l.pattern, path)) continue;
        if (!best || l.pattern.length > best.pattern.length || (l.pattern.length === best.pattern.length && l.allow)) best = l;
      }
      return best?.allow ?? true;
    },
  };
}

/** Linear-time wildcard match, so a hostile pattern cannot cause backtracking. */
function matches(pattern: string, path: string): boolean {
  const anchored = pattern.endsWith('$');
  const parts = (anchored ? pattern.slice(0, -1) : pattern).split('*');
  if (!path.startsWith(parts[0]!)) return false;
  let at = parts[0]!.length;
  for (let i = 1; i < parts.length; i++) {
    const seg = parts[i]!;
    if (anchored && i === parts.length - 1) return path.length - seg.length >= at && path.endsWith(seg);
    const hit = path.indexOf(seg, at);
    if (hit < 0) return false;
    at = hit + seg.length;
  }
  return !anchored || at === path.length;
}
