# Agent-readiness scanner

Give it a Shopify or WooCommerce store address. It reads a small public sample and returns a score out of 100, the evidence behind it, and up to three fixes. It is read-only: it never adds to a cart, opens a checkout, logs in, or requests a checkout link.

## Run it

Needs Node 22 or later.

```sh
npm ci
npx playwright install chromium   # once, if Chromium for Playwright isn't installed

npm run demo    # local demo at http://127.0.0.1:3000
npm test        # full test suite, offline
```

The demo runs the web server, worker and an in-memory database in one process, and scans two fictional stores: `shop.example.com` and `woo.example.org`. It makes no outside requests. `DEMO_LIVE=1 npm run demo` scans real public stores instead.

The tests block all non-loopback connections. By default they use an in-process Postgres. To test against a real server, set `TEST_DATABASE_URL` to an **empty, disposable** database: the tests drop its `public` schema.

## Evidence statuses

| Report label | Stored as | Meaning | Effect |
| --- | --- | --- | --- |
| Passed | `PASS` | Seen and correct | Raises the score |
| Needs fix | `FAIL` | Looked in the right place; missing or wrong | Lowers the score |
| Not verified | `UNKNOWN` | Could not tell: blocked, capped, ambiguous or private | Lowers coverage, not the score |
| Not applicable | `N/A` | The check doesn't apply to this item | Ignored |

- Score = passed ÷ (passed + needs fix) points.
- Coverage = (passed + needs fix) ÷ applicable points.
- A score appears only with at least 70% coverage and 3 product pages (or every page of a smaller store). Otherwise the report says “Insufficient evidence”.

Rules and weights are in `src/score.ts`, and report wording by reason code is in `src/report/copy.ts`. Change `RULES_VERSION` in `src/config.ts` whenever a rule changes meaning.

## Caps

All are in `src/config.ts`, and the report names any that affected it.

| Limit | Value |
| --- | --- |
| Product pages / offers / variants per page | 10 / 30 / 3 |
| Requests per scan, including robots.txt, redirects and page scripts | 30, at most 1 per second |
| Time per scan | 90 seconds |
| Pages rendered with JavaScript | 5, up to 8 seconds each |
| Page / feed size | 2 MB / 5 MB |
| Scans per visitor / per store | 10 an hour / 4 a day |
| Same store, country and feed | Reused for 6 hours, with a separate link per person |
| Reports and unconverted help requests | Deleted after 30 days |

The scanner follows robots.txt, stops at bot checks and refusals, and honours `Retry-After`. It does not rotate addresses or hide what it is.

Page scripts use the same 30 requests. On script-heavy stores, markup added by JavaScript may show as “Not verified”.

## Deploy

Run three things: PostgreSQL, the web server, and at least one worker. Copy `.env.example` for the settings.

```sh
npm ci && npm run build
npm run migrate       # on every release
npm run start         # web server
npm run worker        # separate process or container; run more to scan more at once
```

The worker clears expired data every hour. `npm run purge` does it on demand.

Before going public:

1. **Restrict the worker's outbound network.** The code allows only public addresses and pins DNS results, but also block private, link-local and cloud metadata ranges at the firewall. Allow only TCP 443, DNS and the database.
2. **Run the worker as a non-root user.** Chromium's sandbox is turned off when running as root.
3. **Keep tokens out of proxy logs.** A report link is its own password. Redact the path after `/report/` and `/api/report/`, and don't log request bodies. The app itself logs no tokens, emails or feed addresses.
4. **Set `TRUSTED_PROXY_HOPS`** to match your proxies, and don't expose the web server directly. Otherwise visitors can fake the address used for quotas.
5. **Use HTTPS**, and encrypt database storage and backups. Backups should also expire within your retention promise.

Help requests are stored in `leads`; nothing is emailed. Set `converted_at` on a lead to keep it past 30 days.

`scans.stats` records time per stage, request and error counts, and browser time. For duration percentiles:

```sql
SELECT percentile_cont(ARRAY[0.5, 0.95]) WITHIN GROUP (ORDER BY (stats->>'durationMs')::int) AS duration_ms,
       avg((stats->>'renderMs')::int) AS browser_ms
FROM scans WHERE finished_at > now() - interval '7 days';
```

## Pilot, before launch

Tests use fixtures, so real stores still need a check:

1. Get permission from 10 stores across both platforms and scan each one.
2. Have two engineers independently check the top findings by hand.
3. Launch only if both agree with at least 9 of 10. Record every false positive and add it as a fixture.

Checkout links are checked by shape only. Shopify describes looking up a store's checkout endpoint in `/.well-known/ucp`; the scanner doesn't read that file, so a valid shape doesn't prove that a store accepts the link.
