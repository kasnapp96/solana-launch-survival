# Launch Survival — submit checklist (11 Dec 2026, 08:50 WIB)

Track: Long Tail CoinGecko, Trading & Financial Markets (Superteam Earn).
Entry: "Launch Survival" in `~/workspace/hackathons/long-tail-coingecko/`.

## Deadlines (verified)

- **Claim free CoinGecko Analyst key: 13 Dec 2026 06:59 WIB** (12 Dec 23:59 UTC).
  Form: tally.so/r/4arjxO. Needs Superteam profile link + display name.
  If missed: key lapses, entry still proceeds on the Demo key — not a blocker.
- **Submit on Superteam Earn: 16 Dec 2026 06:59 WIB.** Needs a Superteam account.

## Done (verified 11 Dec 2026)

- [x] App built: backtester, 3 presets, fee models, live mode, honesty/limitations section.
- [x] Real data: snapshot 44 pools / 37,615 candles, generated 10 Dec 16:15 WIB.
- [x] Tests: 11/11 passed (`node tests/engine.test.mjs`, re-run 11 Dec).
- [x] Screenshots: `docs/screenshots/01-overview.png`, `02-results-study-b.png`,
      `03-results-snipe.png`.
- [x] README complete (quick start, data sources, rules, limitations, MIT).
- [x] Repo-safety check 11 Dec: no secrets in code (key only via `COINGECKO_API_KEY`
      env var); `.gitignore` covers `.env` and `data/cache/`; `data/snapshot.json`
      (6 MB, the bundled dataset) is intended to be committed.

## Still to do

1. **Superteam login — BLOCKER for key claim + submit, not for the build.**
   Failed 3x: 10 Dec afternoon, 10 Dec ~20:43 WIB, 11 Dec 08:03–08:09 WIB.
   Every time: Cloudflare Turnstile "Verification failed" before Google/email
   login is even attempted (reload + different browser did not help; user also
   sees the same check in their own browser). Next attempt to try: phone on
   cellular data, incognito, no VPN (suggested to user 11 Dec 08:11 WIB).
   Do NOT use Turnstile solver services.
2. **Public GitHub repo** — project is not a git repo yet (`git status`: not a
   repository). Needs: `git init`, commit, push to a new public repo.
   The saved GitHub token (kasnapp24) is expired and its scope was repo-only
   for kasnapp96/kasnapp, so repo creation goes via the browser / user's GitHub.
3. **Demo video ≤ 3 min** — script draft ready: `docs/demo-script.md`
   (~2:45, shots mapped to the 3 existing screenshots + live UI).
4. **Claim Analyst key** — fill tally.so/r/4arjxO once login works (needs the
   Superteam profile link from step 1). Deadline 13 Dec 06:59 WIB.
5. **Submit** — Superteam Earn, link public repo + demo video, by 16 Dec 06:59 WIB.

## Update 13 Dec 2026 (pagi WIB)

- Analyst key claim deadline (13 Dec 06:59 WIB) has passed unclaimed; entry
  stays on the Demo key, as planned. No action left on this item.
- Superteam login: user said "skip aja" on 12 Dec after the 4th failed
  attempt. No further login retries unless the user asks. Submit on
  16 Dec 06:59 WIB still needs a Superteam account — user decision pending.
- Local git repo initialized and committed 13 Dec (branch main, tests 11/11
  re-verified, no secrets, data/cache excluded). Remaining for submit:
  push to a new public GitHub repo, record demo video ≤3 min from
  docs/demo-script.md, and the Superteam account + submit itself.
