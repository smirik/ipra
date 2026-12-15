# API contract (frontend ↔ worker)

Single Cloudflare Worker serves static files from `public/` and the API under `/api/`. UI language: Russian.

## Auth
- `GET /api/session` → `200 {"authenticated": true|false, "label": "<who>"|null}`
- `POST /api/login` JSON `{"password": "..."}` → `200 {"ok": true, "label": "..."}` and sets HttpOnly cookie `ipra_session`; `401 {"error": "Неверный пароль"}`; `429 {"error": "Слишком много попыток, подождите минуту"}`.
- `POST /api/logout` → `200 {"ok": true}`, clears cookie.
- Any `/api/analyze` call without a valid cookie → `401`.

## Analyze
`POST /api/analyze`, `multipart/form-data`:
- `file` — PDF or DOCX, ≤ 20 MB (scans are fine: the model reads PDF pages as images).
- `context` — one of `new` (новый план, 1-й год), `topic_change` (смена/уточнение темы), `academic_leave` (выход из академического отпуска), `annual` (ежегодная аттестация), `resubmission` (повторная подача после возврата), `predefense` (перед защитой).
- `year` — optional, current year of study (1–4).
- `notes` — optional free text (e.g. what the commission said last time).

Response: `text/event-stream` (SSE). Events, in order:
- `event: status` `data: {"stage": "upload"|"extract"|"model"|"parse", "message": "Читаю документ…"}` — may repeat.
- `event: progress` `data: {"chars": 12345}` — model output length so far, sent every ~1 s while the model writes (takes 1–4 minutes). Use it to show liveness; expected total is ~15 000–30 000 chars.
- `event: report` `data: <report JSON>` — final, shape in `report.schema.json`, example in `sample-report.json`.
- `event: error` `data: {"message": "..."}` — terminal.

Errors before streaming starts are plain JSON with 4xx/5xx (`{"error": "..."}`).

## Report
See `report.schema.json`. Severity: `critical` 🔴, `warning` 🟡, `info` 🔵. Verdict codes: `approve`, `approve_with_remarks`, `revise`.
PDF export: browser print (`window.print()`) with a print stylesheet; the report page must print cleanly on A4.
