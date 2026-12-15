# ipra

Проверка индивидуальных планов работы аспирантов (ИПРА) для научной комиссии СПбГУ по психологическим наукам. Cloudflare Worker + static frontend; analysis via OpenRouter (default `anthropic/claude-sonnet-5.5`, reads PDF scans natively). Files are not stored.

- `src/index.ts` — API (`docs/CONTRACT.md`), `src/prompt.md` — review instructions, `docs/report.schema.json` — report shape.
- `public/` — frontend; `?mock=1` runs it without a backend.

## Develop
```sh
npm install
cp .dev.vars.example .dev.vars   # fill in
npx wrangler dev                  # http://localhost:8787
bun test && npx tsc --noEmit
```

## Deploy
Push to `main` → GitHub Actions (`.github/workflows/deploy.yml`) runs typecheck, tests and a dry-run build, then `wrangler deploy`. Needs the repo secret `CLOUDFLARE_API_TOKEN` (Cloudflare token from the "Edit Cloudflare Workers" template); without it the deploy step is skipped with a warning. Manual deploy: `npx wrangler deploy`.

Worker secrets (set once, kept in Cloudflare, not in git): `PASSWORDS` (`label:password,label2:password2`), `SESSION_SECRET` (random), `OPENROUTER_API_KEY`. Custom domain `ipra.smirik.com` is set in `wrangler.toml`.

Examples for demos (fictional, no personal data): `docs/examples/`.
