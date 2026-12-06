# Startup & Founder Data Sourcing Log

Document every public source used to populate `data/startups.csv` and `data/founders.csv`. Only collect publicly available factual information and respect each site's terms of use and `robots.txt`.

## Sources Table

| Source | URL | Date Accessed | What I Took From It | Terms-of-Use / robots.txt Note |
| --- | --- | --- | --- | --- |
| Entrepreneur India (Composio) | https://india.entrepreneur.com/news-and-trends/composio-raises-usd-25-mn-from-lightspeed-to-advance/494938 | 2026-12-06 | Series A ($25M, Lightspeed), SF + Bengaluru offices, founder names | Public news article; manual factual extraction |
| Composio Website | https://composio.dev/ | 2026-12-06 | Confirmed domain `composio.dev`, product positioning (2,000+ app tool-use layer) | `robots.txt` (`Allow: /`); public homepage check only |
| Latent Space Wiki (Soham Ganatra) | https://latent.space/wiki/soham-ganatra/ | 2026-12-06 | Soham Ganatra bio, confirmed past companies (`Cogno AI`, `Bureau`) | Public wiki profile; manual factual extraction |
| TechCrunch Author (Karan Vaidya) | https://techcrunch.com/author/karan-vaidya | 2026-12-06 | Karan Vaidya role, IIT Bombay CS, Rubrik / Nirvana Insurance / Google | Public author bio |
| Entrepreneur India (Gnani.ai) | https://india.entrepreneur.com/?p=95013 | 2026-12-06 | Series B ($10M, Aavishkaar Capital), founded 2016, Indic voice AI | Public news article; manual factual extraction |
| Gnani.ai About Page | https://www.gnani.ai/about-us | 2026-12-06 | Confirmed domain `gnani.ai`, leadership titles (`Ganesh Gopalan`, `Ananth Nagaraj`) | `robots.txt` checked; public `/about-us` metadata only |
| Business Standard & YourStory (Gnani.ai) | https://business-standard.com/technology/tech-news/gnani-ai-on-a-mission-to-enhance-customer-experience-using-voice-first-ai-124073101094_1.html | 2026-12-06 | Secondary ex-employer history (`Texas Instruments`, `IBM`, `Aricent`); medium confidence | Public news articles; secondary sources |
| Inc42 (Clueso) | https://inc42.com/buzz/clueso-bags-10-mn-to-automate-enterprise-video-creation-with-ai-agents/ | 2026-12-06 | Series A details, customer traction, IIT Madras founder context | Public news article |
| Clueso About Page | https://www.clueso.io/about | 2026-12-06 | Confirmed domain `clueso.io`, team size (`40`), `Prajwal Prakash` (`Co-founder & CTO`), `Akash Anand` (`CEO`), `Neel Balar` (`CBO`) | `robots.txt` (`Allow: /`); public `/about` page |
| Y Combinator & DT Next (Clueso) | https://ycombinator.com/companies/clueso | 2026-12-06 | YC W23 batch, IIT Madras background, Desklamp background | Public YC directory listing |
| Entrepreneur India (DPDzero) | https://india.entrepreneur.com/news-and-trends/gmo-venture-partners-smbc-blume-lead-usd-7-mn-investment/495518 | 2026-12-06 | $7M Series A (GMO, SMBC, Blume), Bengaluru HQ, Setu founder origin | Public news article |
| DPDzero About Page | https://www.dpdzero.com/about-us | 2026-12-06 | Confirmed domain `dpdzero.com`, `Ananth Shroff` (`CEO`) & `Ranjith BR` (`CTO`), Setu roles | `robots.txt` checked; public `/about-us` page |
| Inc42 (DPDzero) | https://inc42.com/startups/can-dpdzeros-ai-bet-end-the-fear-around-debt-recovery-collections/ | 2026-12-06 | Founder origin at Setu, debt collection focus | Public news article |
| Entrepreneur India & TechCrunch (Decentro) | https://india.entrepreneur.com/news-and-trends/decentro-raises-inr-30-cr-in-series-b-round-to-strengthen/492861 | 2026-12-06 | Series B (Info Edge Ventures), YC S20, Mypoolin background | Public news articles |
| Decentro About Page | https://decentro.tech/about | 2026-12-06 | Confirmed domain `decentro.tech`, `Rohit Taneja` (`Co-Founder & CEO`) | `robots.txt` checked; public `/about` page |
| Inc42 (Spyne) | https://inc42.com/buzz/spyne-bags-16-mn-to-build-genai-suite-for-automotive-dealers | 2026-12-06 | $16M Series A (Vertex, Accel), Gurugram HQ, US expansion, automotive visual AI | Public news article |
| Spyne About Page | https://www.spyne.ai/about-us | 2026-12-06 | Confirmed domain `spyne.ai`, CEO listed as `Sanjay Kumar` (`Sanjay Varnwal` in Inc42) | `robots.txt` checked; public `/about-us` page |

## SELECTION RUBRIC

Every startup in `data/startups.csv` was screened against these five criteria:

- [x] **Funded or revenue-positive**: All 6 startups have raised institutional Series A or Series B rounds (`$7M`–`$25M` / `INR 30 Cr`) and report live enterprise/B2B customers.
- [x] **Team size 10-200**: All 6 entries sit within `40`–`151` on baseline estimates (`Composio` ~68, `Clueso` 40 per `clueso.io/about`, `Decentro` ~60, plus conflicted ranges noted below for `Gnani.ai`, `Spyne`, and `DPDzero`).
- [x] **Hard problem**: Agentic tool auth/execution (`Composio`), Indic voice AI (`Gnani.ai`), agentic product video synthesis (`Clueso`), regulated AI collections (`DPDzero`), banking/KYC APIs (`Decentro`), and automotive computer vision/voice AI (`Spyne`).
- [x] **Founders reachable**: Active co-founders identified for every startup (`11` founders total). Email discovery/verification runs later via the Rust verifier.
- [x] **Internship-friendly**: Lean engineering-led teams (`Composio`, `Clueso`, `Decentro`, `DPDzero`, `Gnani.ai`, `Spyne`) actively hiring builders across Bengaluru and Gurugram.

## Data Quality, Gaps & Confidence Notes

- **Intentional blanks (no guessing)**: `linkedin_url` is blank on all 11 founders; `education` is filled for `5/11` (`45.5%`); `past_companies` is filled for `10/11` (`90.9%`); `interests` is blank for `Prajwal Prakash`.
- **Soham Ganatra `past_companies` trimmed to primary-confirmed entries**: Kept `Bureau|Cogno AI` (confirmed via primary interviews in `latent.space/wiki/soham-ganatra/`). Dropped secondary aggregator entries (`Trexquant`, `Indeed`, `American Express` from CB Insights / The Org) because neither `composio.dev` nor Soham's public interviews corroborate them.
- **Clueso roles and headcount updated from primary source**: `https://www.clueso.io/about` explicitly confirms `Prajwal Prakash` as `Co-founder & CTO` and reports `40` people across San Francisco and Bengaluru (Inc42 cited `~39`).
- **Conflicting team sizes where company pages publish no headcount**: `gnani.ai/about-us`, `dpdzero.com/about-us`, and `spyne.ai/about-us` do not list employee counts on their websites. Kept conservative baseline estimates (`Gnani.ai`: `96` vs `263`; `Spyne`: `100` vs `100–180`; `DPDzero`: `151` vs higher telecalling/field-ops estimates).
- **Gnani.ai founder bios (medium confidence)**: Ex-employer details (`Texas Instruments`, `IBM`, `Aricent`) for `Ganesh Gopalan` and `Ananth Nagaraj` come from secondary press articles (`Business Standard`, `YourStory`) and are treated as medium confidence.
- **Spyne CEO name variation**: `Inc42` cites `Sanjay Varnwal`, while `spyne.ai/about-us` lists `Sanjay Kumar` (`CEO & Co-Founder`).

## Excluded / Reach Companies (Not in CSV)

- **Sarvam AI (`sarvam.ai`)**: Excluded from `data/startups.csv` because its Inc42 profile reports `~425` employees, exceeding the `10-200` team-size rubric. Tracked here as a **reach** target only rather than padding the curated CSV.
