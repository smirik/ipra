# ipra

Проверка индивидуальных планов работы аспирантов (ИПРА) для научной комиссии СПбГУ по психологическим наукам. Cloudflare Worker + static frontend; analysis via OpenRouter (default `anthropic/claude-opus-5.5`, reads PDF scans natively). Files are not stored.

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
Secrets (once): `npx wrangler secret put PASSWORDS` (`label:password,label2:password2`), `SESSION_SECRET` (random), `OPENROUTER_API_KEY`. Then `npx wrangler deploy`. Custom domain `ipra.smirik.com` is set in `wrangler.toml`.
