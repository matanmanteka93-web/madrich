# Open data, legal access and competitive landscape: Israeli real estate software (as of 23 December 2026)

**Evidence limit, applies to every line below.** The research session's network policy blocked page fetches (data.gov.il, nadlan.gov.il, iplan.gov.il, cbs.gov.il, nadlancenter.co.il, yad2, madlan and apify were all tried and failed; this was the session's own network block, NOT a refusal by those sites). Findings rest on search-engine extracts of the linked pages, not on a full read. Licence wording must be read on the live page before anyone relies on it. Labels: [official] = government page extract; [press]; [vendor] = vendor claim; [secondary] = blog, law-firm or third-party summary.

## 1. For each source: what it holds, access, licence, commercial use, freshness

### Takeaway
data.gov.il is the safest legal base: its general licence allows commercial use, and it carries parcels, companies and urban-renewal compounds. The most valuable dataset, Tax Authority transactions, became harder to obtain in autumn 2026, and GovMap's own terms reportedly bar commercial and bulk use without written approval. A product should not depend on live scraping of either.

### Cited Findings

**data.gov.il (general)**
- [official] Data is governed by a separate licence, not the gov.il site terms. It permits commercial and non-commercial use, worldwide, royalty-free and irrevocable, with no fitness warranty, and forbids unlawful use — [data.gov.il terms](https://data.gov.il/he/terms-of-use)
- [official] Access by browsing, file download or API — [data.gov.il about](https://data.gov.il/he/about). The platform is CKAN-based (2016 report, old) — [inter-ministerial report](https://www.gov.il/BlobFolder/policy/report_inter_ministerial_improve_access_to_public_databases/he/DataBaseAccessibilityReport290716a.pdf)
- [secondary] Individual datasets can carry their own terms; check each one — [integration guide](https://www.media-deal.co.il/blog/gov-open-data-integration-guide). An old forum quote of the FAQ says apps must name the site, datasets and update dates — [OSM forum](https://community.openstreetmap.org/t/new-gov-data-source/61963)

**Tax Authority transactions (מידע נדל"ן / Karmen) and nadlan.gov.il**
- Two government sites publish deals, sometimes with different data: the Tax Authority system and the Government Real Estate Site run by the Survey of Israel — [Nadlan Center guide](https://www.nadlancenter.co.il/article/2724). Browsing is free to the public — [gov.il service page](https://www.gov.il/he/service/real_estate_information)
- [press] In September 2026 transparency activist Guy Zomer published an open copy of about 3.8 million deals since 1998. Days later the Tax Authority added an identification requirement, which prevents updating that copy — [TheMarker, 29 Sep 2026](https://www.themarker.com/realestate/2026-09-29/ty-article/.premium/000001a0-edd1-d259-a3b4-edd921890000)
- [press] The Authority says it did not block information and allows only "human access" after identification — [Globes](https://www.globes.co.il/news/article.aspx?did=1001557987). The login is reported to involve a credit card, and the system returns at most 150 deals per search — [Globes](https://www.globes.co.il/news/article.aspx?did=1001558362)
- [press] The Authority's director, Shay Aharonovich, said unusual download volume loaded the systems, the step is temporary, and a policy change, possibly legislation, is being considered — [TheMarker, 6 Oct 2026](https://www.themarker.com/realestate/2026-10-06/ty-article/.premium/000001a1-1095-d371-a1fd-3adf9e340000). TheMarker's technology column disputes the "AI attack" explanation — [TheMarker, 1 Oct 2026](https://www.themarker.com/captain-internet/2026-10-01/ty-article/.premium/000001a0-f284-dbb2-a9f8-fbcf54340000)
- The open copy remains described at [over.org.il](https://www.over.org.il/projects/deals), which shows 3,217,592 deals to 17 Sep 2026 on the Government Real Estate site; another site cites 3.84 million — [Shukshuk](https://shukshuk.co.il/he/guides/real-estate-deals-data). Counts conflict, probably different scopes. An older copy is on [odata.org.il](https://www.odata.org.il/dataset/nadlan)
- Fields reported: date, price, address, type, area, rooms, floor, year built, block/parcel — [Nadlanit](https://nadlanit.co.il/news/israel-real-estate-transactions-open-data)
- Quality: the State Comptroller (older report) found 903,858 condominium apartments missing from the Karmen file against 1,837,382 in the land registry — [State Comptroller](https://library.mevaker.gov.il/sites/DigitalLibrary/Pages/Reports/9139-2.aspx)
- [vendor] Third parties sell scrapers of nadlan.gov.il; one says the site answers only Israeli residential IPs — [Apify](https://apify.com/swerve/nadlan-gov-deals.md). That is a technical barrier a lawful product should not evade.

**GovMap / Survey of Israel**
- [official] A JavaScript API exists. It needs a registered token bound to one domain — [GovMap docs](https://api.govmap.gov.il/docs/javascript-functions/create-map); every search call needs the key — [GovMap search docs](https://api.govmap.gov.il/docs/intro/search-functions)
- [secondary] Developers quoting the terms say commercial or non-personal use needs the Survey's prior written approval and unauthorised API use counts as scraping — [GitHub issue](https://github.com/NaimElijah/DispatchFlow/issues/153). An October 2026 reading adds a ban on automated layer collection and bulk download — [GitHub PR 895](https://github.com/tomerytz-del/ShukNadlan/pull/895). An older copy of the terms agrees on commercial use — [PDF copy](http://mapateva.org.il/pdf/deshedocuments/govmap.pdf)
- Legal route to parcels: the Survey's parcel layers are on data.gov.il under an open licence. Tax-parcel layer updated 21 June 2026 — [govil.ai mirror](https://govil.ai/datasets/%D7%A9%D7%9B%D7%91%D7%AA-%D7%97%D7%9C%D7%A7%D7%95%D7%AA-%D7%A9%D7%95%D7%9E%D7%94-7a2d683b/); parcel shapefile — [govil.ai mirror](https://govil.ai/datasets/%D7%97%D7%9C%D7%A7%D7%95%D7%AA-shape-dff8a168/). One Israeli real-estate developer already moved to it — [GitHub PR 897](https://github.com/tomerytz-del/ShukNadlan/pull/897). Not valid for boundary restoration.

**Planning Administration (mavat / iplan / XPLAN)**
- [official] XPLAN is public and covers plans filed online since 2011; background layers are aids without statutory force — [XPLAN](https://ags.iplan.gov.il/xplan/)
- [official] The May 2025 guide describes ArcGIS Server web map services and download of a plan's geographic files — [XPLAN guide](https://www.gov.il/BlobFolder/generalpage/x_plan_updates/he/mavat_xplan_shortguide0525.pdf). The Administration's own QGIS guide gives a public REST address (`PlanningPublic/Xplan/MapServer`, layer 0 = blue lines) — [QGIS guide](https://www.gov.il/BlobFolder/generalpage/symbology_qgis/he/mavat_use_software_qgis.pdf)
- [official] On mavat, copyright belongs to the State, information is "as is", and official publications prevail — [mavat](https://mavat.iplan.gov.il/). No clause found that permits or bars automated or commercial use.

**Local engineering archives**
- Access varies by city. Tel Aviv's archive is searchable and free to view and download, though old files may be unscanned — [Tel Aviv guide](https://mazekal.co.il/blog/%D7%90%D7%99%D7%AA%D7%95%D7%A8-%D7%AA%D7%99%D7%A7-%D7%91%D7%A0%D7%99%D7%99%D7%9F-%D7%AA%D7%9C-%D7%90%D7%91%D7%99%D7%91/); a directory covers 31 cities — [Lapid](https://lapid-shamaut.co.il/guides/building-file)
- People pay to skip this: [vendor] building file by email within a business day, NIS 149 for permits and plans, NIS 249 for the full catalogued file — [tikbinyan.co.il](https://tikbinyan.co.il/)

**Land registry (Tabu)**
- [secondary, consistent] Online signed extract about NIS 18 in 2026; office-issued NIS 88 — [Martindale](https://www.martindale.co.il/%D7%A0%D7%A1%D7%97-%D7%98%D7%90%D7%91%D7%95/). Another source says NIS 17 — [houses-for-sale](https://houses-for-sale.co.il/nadlan-tools/). Online consolidated and historical fees conflict between sources.
- Resellers charge two to three times the fee — [Magdilim](https://magdilim.co.il/240820251341/). No open bulk download or public API found. Extracts contain owners' names, so they are personal data.

**CBS**
- [official] Open licence: worldwide, royalty-free, unlimited in time, non-exclusive, subject to conditions — [CBS licence](https://www.cbs.gov.il/en/Pages/Enduser-license.aspx); commercial use permitted — [Hebrew version](https://www.cbs.gov.il/he/Pages/%D7%A8%D7%99%D7%A9%D7%99%D7%95%D7%9F-%D7%A9%D7%99%D7%9E%D7%95%D7%A9.aspx)

**Israel Land Authority tenders**
- [official] Tender list, results and map are public — [ILA tenders](https://land.gov.il/Land_Tenders/Pages/Land_Tenders.aspx), [map](https://www.gov.il/he/pages/map-micrazim). No official API or reuse licence found.
- Third parties already aggregate: over.org.il versions all tenders since 2000 by scraping — [over.org.il](https://www.over.org.il/sources/michrazim); Karkaly has full closed-tender history, with export and API "coming soon" [vendor] — [Karkaly](https://karkaly.co.il/)

**Urban renewal**
- The Housing Ministry's compounds file on data.gov.il is widely reused — [govil.ai mirror](https://govil.ai/datasets/%D7%94%D7%AA%D7%97%D7%93%D7%A9%D7%95%D7%AA-%D7%A2%D7%99%D7%A8%D7%95%D7%A0%D7%99%D7%AA-0bfc2b7f/), [Bizportal tool](https://www.bizportal.co.il/additives/2818/urban-renewal-check.html). Reusers report 943 to 980 compounds, so snapshots differ.
- The State Comptroller's June 2026 report says public information on renewal projects should be kept current and accurate — [Comptroller](https://library.mevaker.gov.il/sites/DigitalLibrary/Documents/2026/Shilton/2026-Shilton-401-Urban-Renewal.pdf)

**Company and developer registers**
- Companies Registrar file on data.gov.il, CSV about 244.5 MB, current to 14 Dec 2026 — [govil.ai mirror](https://govil.ai/datasets/%D7%9E%D7%90%D7%92%D7%A8-%D7%97%D7%91%D7%A8%D7%95%D7%AA-%D7%A8%D7%A9%D7%9D-%D7%94%D7%97%D7%91%D7%A8%D7%95%D7%AA-246d949c/). Said to update daily — [Bizportal](https://www.bizportal.co.il/additives/2810/company-check.html). Basic lookup is free, full extract is paid — [gov.il](https://www.gov.il/he/service/company_extract)

### Inferences
- Use freely after checking dataset licences: data.gov.il parcels, companies and renewal compounds, plus CBS. Ask in writing first: GovMap layers, bulk XPLAN/mavat, ILA tenders. Treat as unstable: live Tax Authority access.
- User-supplied documents (the client's own extract, plan, contract or appraisal) avoid most access problems. This is the strongest legal design for a small firm.
- The Zomer copy is a possible historical base, but its freshness stops around September 2026 and its own reuse terms are unverified.

### Gaps
- nadlan.gov.il terms, XPLAN/mavat commercial and bulk terms, ILA reuse terms: not found.
- Whether Tax Authority access changed again in November-December 2026: nothing found.
- Contractors registry open dataset, and copyright in archive plans: not confirmed.

## 2. Yad2 and Madlan terms, Israeli scraping law, Amendment 13

### Takeaway
Both sites contractually prohibit automated collection. Israeli case law is mixed rather than a blanket ban, but contract, unjust-enrichment and privacy risk is real. Do not build on scraped listings.

### Cited Findings
- [official site terms] Yad2: users undertake not to collect data in any way beyond ordinary ad viewing, expressly naming robots, spiders and scrapers, and not to bypass technical blocks — [Yad2 terms](https://my.yad2.co.il/Takanon.php), [Yad2 EULA](https://www.2.yad2.co.il/en/eula)
- [official site terms] Madlan: ordinary browser viewing only; no computerised or automated collection — [Madlan terms](https://help.madlan.co.il/hc/he/articles/30007987824925-%D7%AA%D7%A0%D7%90%D7%99-%D7%94%D7%A9%D7%99%D7%9E%D7%95%D7%A9-%D7%91%D7%90%D7%AA%D7%A8-%D7%9E%D7%93%D7%9C%D7%9F)
- Pro-scraping: a 2026 legal guide describes an Israeli ruling about ads moved from one real-estate website to another, indicating scraping itself is not prohibited and the focus is on later use — [Legal 500 Israel AI 2026](https://www.legal500.com/guides/wp-content/uploads/sites/1/2026/08/Israel-AI.pdf). Case name, court and date not identified; do not cite as settled.
- Older cases: in Maariv v. All You Need, copying job-ad facts was allowed as they are not copyrightable, while a lower-court case (Margalit) found unjust enrichment — [Meitar](https://meitar.com/wp-content/uploads/2023/02/Not-Even-a-Close-Scrape-hiQ-Wins-Important-Data.pdf). Conflict: Meitar's extract calls Maariv a 2006 Supreme Court case; the judgment found is Tel Aviv District Court 1074-05 — [judgment](https://www.psakdin.co.il/kAnnex/nws_niuw_1.pdf)
- 2017 press: a magistrate judge likened data mining to trespass, while a district court allowed mining public information — [TheMarker, 2017](https://www.themarker.com/markerweek/2017-10-01/ty-article/0000017f-e366-d568-ad7f-f36f3b5a0000)
- Against: a small-claims ruling awarded NIS 5,000 for privacy harm when an aggregator (ad.co.il) republished a private Yad2 ad. Low precedential weight. The extract did not tie the ruling to a single page; likely [Cohen v. Israel Lands, 27339-09-15](https://www.law.co.il/computer-law/2016/04/17/cohen-v-israel-lands-real-estate-marketing-ltd/) or [Viton v. Margalit, 29551-06-20](https://www.law.co.il/computer-law/2020/12/12/viton-v-margalit/). Verify.
- Amendment 13 took effect 14 Aug 2025; "personal information" is data on an identified or identifiable person — [IDI](https://www.idi.org.il/books/64369)
- Section 8(c) bars processing data from a database without its controller's authorisation; one legal analysis says scraping against site terms may raise criminal exposure — [ozkabala](https://ozkabala.com/he/ai-privacy)
- Registration remains for public bodies and for data traders: databases whose main purpose is supplying personal data to others for payment, on 10,000+ people — [guide](https://alaw.co.il/privacy/law/amendment-13/)
- Fines reported: NIS 150,000 for failing to register or notify; unlawful processing NIS 4 per person (NIS 8 if sensitive), minimum NIS 200,000; cap 5% of annual turnover — [Cybertis](https://www.cybertis.co.il/cyber-insights/amendment-13-fines-amounts). Per-person figures vary between sources; confirm in the statute or the [Justice Ministry guide](https://www.gov.il/BlobFolder/reports/guide_tikon13_professional/he/tikun%2013%20_170825.pdf)
- First Amendment 13 fine reported July 2026 — [SEC-IT](https://sec-it.co.il/tikun-13-penalties/)
- The Privacy Protection Authority's 28 April 2025 draft guidance says mining personal data from the web to train AI without informed consent is a prohibited privacy violation, and publishing online does not itself imply consent — [draft](https://www.gov.il/BlobFolder/rfp/ai_reg/he/ai_regu_draft.pdf). Final adoption not confirmed — [gov.il page](https://www.gov.il/he/pages/ai_reg)

### Inferences
- Owner lists, tenant lists and "likely seller" scoring are the riskiest products: they may make the firm a data trader. Property-level data without names is far safer, though an address plus price may still identify an owner.

### Gaps
- No Yad2 v. Madlan judgment found. A lawyer should identify the Legal 500 case.

## 3. Israeli proptech and AI products, 2025-2026

### Takeaway
Address-to-planning-report and broker CRM are already crowded at low prices, and Madlan dominates developer market data by its own account. No product was found that was clearly established for deal-specific, document-based work (for example, urban-renewal feasibility and agreement checking), but the search was not exhaustive.

### Cited Findings

| Product | What it does | Price / customers | Source |
|---|---|---|---|
| Madlan for Professionals (developers) | BI: deals, unit mix, price lists, competitor sales pace | Price not published. [vendor] used by most Israeli real-estate companies, plus appraisal firms, banks, REITs, ministries | [product](https://www.madlan.co.il/professional), [claim](https://www.madlan.co.il/lp/promotion), [help](https://help.madlan.co.il/hc/he/articles/360008092118-%D7%9E%D7%A2%D7%A8%D7%9B%D7%AA-%D7%9E%D7%93%D7%9C%D7%9F-%D7%9C%D7%9E%D7%A7%D7%A6%D7%95%D7%A2%D7%A0%D7%99%D7%9D) |
| Taba-Net (תב"ע-נט) | [vendor] Address or parcel to report on plans, nearby permits, pipeline; cites source documents; separates approved from future rights | Not found | [Maariv](https://www.maariv.co.il/economy/realestate/article-1399266) |
| DataCheck / TabuAI | [vendor] Building-rights report in 2-10 minutes from extract, plans, drawings; says it does not determine rights | Not found | [DataCheck](https://datacheck.co.il/TabuAI.py?k=3) |
| Tabainfo | Plan search: 20,821 active plan pages, 885 places; free watchlist, no alerts yet | Free account | [Tabainfo](https://www.tabainfo.co.il/) |
| ShukNadlan | Tools for real-estate advisers | NIS 199 and NIS 399 a month + VAT | [pricing](https://shuknadlan.co.il/pricing) |
| BMBY data for appraisers | Listings and transaction data | Not found | [BMBY](https://bmby.co.il/%D7%94%D7%9E%D7%95%D7%A6%D7%A8%D7%99%D7%9D-%D7%A9%D7%9C%D7%A0%D7%95/%D7%9E%D7%99%D7%93%D7%A2-%D7%A0%D7%93%D7%9C%D7%9F-%D7%A9%D7%9E%D7%90%D7%99%D7%9D-%D7%9E%D7%97%D7%A7%D7%A8/) |
| Lendover | Off-market land sourcing service using GIS filters and owner outreach | Not found | [Lendover](https://www.lendover.co.il/opportunities.html) |
| Kones | Listings site for brokers, developers, investors | NIS 79 a month | [Kones](https://kones.info/signup-pricing) |
| DCM | [vendor] Smart contract management for construction and real estate | Not found | [DCM](https://dcm-ai.co/) |
| Tabu extract decoder | Free AI explainer of extracts | Free | [agentskills](https://agentskills.co.il/he/skills/legal-tech/israeli-tabu-extract-decoder) |
| Deal360, ARCH, Matchi, Bot 10 | Broker AI, CRM, WhatsApp and voice agents | Bot 10 from NIS 33 a day [vendor] | [Deal360](https://www.themarker.com/labels/themasters/2026-05-06/ty-article-labels/0000019d-fd20-dda2-adff-ff2d91820000), [ARCH](https://arch-tech.co.il/?lang=en), [Matchi](https://matchi.co.il/blog/broker-software-comparison-2026), [Bot 10](https://bot-10.com/) |

- Madlan history: it ended US operations (Localize) after investing $70 million — [Ynet](https://www.ynetnews.com/business/article/s1uu7adoa); Israeli activity was to continue — [Calcalist 2024](https://www.calcalistech.com/ctechnews/article/h1ifa49st). Funding totals conflict: about $70 million — [Dealroom](https://app.dealroom.co/companies/madlan) versus $36 million — [Caplight](https://www.caplight.com/company/madlan-co)
- Funding elsewhere skews to foreign markets: Dono raised $6.5 million for US property records — [Geektime tag page](https://www.geektime.co.il/tag/%D7%A1%D7%98%D7%90%D7%A8%D7%98%D7%90%D7%A4-%D7%99%D7%A9%D7%A8%D7%90%D7%9C%D7%99/feed/) (attribution to that page is uncertain; verify)
- Closure: RealX, a broker-bypass startup that raised $1.5 million, is reported shut (old; date unclear) — [Geektime](https://www.geektime.co.il/realx-raised-1-5m/)
- State as AI valuer: the Israel Land Council approved wider use of AI land pricing for low-rise construction, additions and plots up to one dunam after a two-year run — [Calcalist](https://www.calcalist.co.il/real-estate/article/hko0j9z6jl). Appraisers call it unlawful — [Globes](https://www.globes.co.il/news/article.aspx?did=1001515802) and asked the Attorney General to bar it, citing no transparency or appeal — [TheMarker, 11 Jan 2026](https://www.themarker.com/realestate/2026-01-11/ty-article/.premium/0000019b-ad9a-d2d7-a79b-efdef67d0000)
- The Appraisers' Association issued AI principles: every AI output must be verified — [Magdilim, Nov 2026](https://magdilim.co.il/151120261438/)

### Inferences
- "Type an address, get a zoning report" is no longer a breakthrough by itself. Source-cited, reviewable output matches the appraisers' new principles.

### Gaps
- No 2025-2026 funding round, acquisition or closure confirmed for an Israel-focused property-data startup. No commercial Israeli AVM vendor or price surfaced. Accuracy claims of all vendors are unverified.

## 4. Planning Administration's use of AI

### Takeaway
The State is automating completeness and compliance checks. This closes the long-term opening for a generic "permit checker" but opens one for tools that prepare submissions to pass, since responsibility is shifting to applicants.

### Cited Findings
- [press] A new submission system automatically checks threshold conditions for plans filed to district committees; humans still check land rights — [Nadlan Center 14626](https://www.nadlancenter.co.il/article/14626)
- [press] Director General Rafi Elmaliah: AI will check submitted documents and help analyse objections; threshold responsibility moves to developers; estimated saving up to or around a year (an official forecast, not a result) — [Nadlan Center 14473](https://www.nadlancenter.co.il/article/14473)
- [press] Permit pilot with Tel Aviv, Jerusalem and Kiryat Gat committees and the fire authority: BIM-based automatic checks of rights, height, setbacks, areas and some fire rules; architecture firms invited to join — [Nadlan Center 16077](https://www.nadlancenter.co.il/article/16077)
- [press] A senior official earlier said the permit checker "will be mostly AI" in three local committees — [Nadlan Center 13098](https://www.nadlancenter.co.il/article/13098). A system to replace all existing ones is in development — [Nadlan Center 14963](https://www.nadlancenter.co.il/article/14963)

### Inferences
- Closing: generic rights, setback and height checks. Open: pre-submission readiness, reply to deficiency notices, objections, and comparing plan, contract and appraisal in a private deal.
- Risk: replacement of core systems may break integrations that rely on current map services.

### Gaps
- No tender, named contractor, public API for the checks, or measured pilot results found.

## 5. Which professionals pay, and how much

### Takeaway
Brokers clearly pay (listing sites live on them). Developers pay Madlan, price undisclosed. For appraisers, lawyers, lenders and municipalities there is evidence of paid services but not of software budgets.

### Cited Findings
- **Brokers:** brokers' ads produce about 50% of Yad2's real-estate revenue; brokers and car dealers together about 45% of all company revenue, with 2026 revenue forecast at EUR 93.7 million (article roughly 14 months old) — [Calcalist](https://www.calcalist.co.il/market/article/o40pj3o5m)
- Independent agent's Yad2 package: NIS 1,800-3,500 a month, plus Madlan and ads. Single source, a brokerage recruiter with a commercial interest — [Merkaz HaNechasim](https://merkaz-h.co.il/careers/calculator)
- **Developers, banks, appraisers, ministries:** [vendor] named as Madlan Professional customers — [Madlan](https://www.madlan.co.il/lp/promotion)
- **Appraisal value per job:** NIS 2,000-5,000 for a typical home — [Appra](https://www.appra.co.il/%D7%9E%D7%97%D7%99%D7%A8%D7%95%D7%9F-%D7%A9%D7%9E%D7%90%D7%99-%D7%9E%D7%A7%D7%A8%D7%A7%D7%A2%D7%99%D7%9F); betterment-levy reduction work averages NIS 4,000-6,000 — [Midrag](https://www.midrag.co.il/Content/Price/8151). A plan check is usually bundled into the appraiser's job, not sold alone — [Midrag](https://www.midrag.co.il/Content/Tip/28382)
- **Lawyers:** sale handling typically NIS 7,000-9,500, minimum NIS 3,500 (directory marketing figure) — [Experts](https://experts.co.il/%D7%A2%D7%95%D7%A8%D7%9A-%D7%93%D7%99%D7%9F/%D7%A2%D7%95%D7%A8%D7%9A-%D7%93%D7%99%D7%9F-%D7%9E%D7%9B%D7%A8-%D7%93%D7%99%D7%A8%D7%94)
- **One-off documents:** NIS 149-249 per building file — [tikbinyan.co.il](https://tikbinyan.co.il/)
- **Municipalities:** they buy GIS by tender, for example Baqa al-Gharbiyye 50/2025; no award value found — [tender](https://www.baqa.co.il/gd_md/%D7%9E%D7%9B%D7%A8%D7%96-%D7%9E%D7%A1-50-2025-%D7%90%D7%A1%D7%A4%D7%A7%D7%AA-%D7%9E%D7%A2%D7%A8%D7%9B%D7%AA-gis-%D7%9C%D7%A2%D7%99%D7%A8%D7%99%D7%99%D7%AA-%D7%91%D7%90%D7%A7%D7%94-%D7%90%D7%9C%D7%92/)

### Inferences
- Visible price anchors: NIS 150-250 per document pack, NIS 200-400 a month for light professional tools, NIS 1,800+ a month where the product brings leads. Case-based pricing against a NIS 4,000-9,500 professional job looks more promising than a data subscription. Willingness to pay for it is untested.

### Gaps
- No contract values for lenders, developers or municipalities, and no Madlan Professional price. These need direct interviews or price quotes.
