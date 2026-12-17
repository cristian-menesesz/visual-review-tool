# Visual Review Tool

Implements `blueprint-extended.md` (v6). The reasons behind decisions are in `decision-log.md`.

## Run

```
npm install
npm run dev
```

- Web: http://localhost:5173 · API: http://localhost:3001
- Sign in with any email. In development the sign-in link is shown on screen and printed to the API console.
- Data lives in `data/` (SQLite database, files, downloaded open-source models). Delete that folder to start fresh.
- First use downloads the open-source models into `data/models/`: Whisper small (~250 MB, speech to text) and Tesseract language data (~17 MB, text recognition). Nothing is sent to paid services.

## Configuration (environment variables, all optional)

| Variable | Use |
|---|---|
| `PUBLIC_URL` | Base URL used in links inside messages (default `http://localhost:5173`) |
| `SMTP_URL`, or `SMTP_HOST` / `SMTP_PORT` / `SMTP_USER` / `SMTP_PASS`, plus `MAIL_FROM` | Real email delivery. Without them, emails are written as `.eml` files to `data/mail/` |
| `EMAIL_MONTHLY_CAP` | Monthly email allowance (default 3000). When reached, messages wait and the creator is warned |
| `WHATSAPP_ENABLED=1` | Turns on the self-hosted WhatsApp sender (pairing QR printed in the console; session in `data/whatsapp/`). Every WhatsApp reviewer has a backup email that takes over on failure |
| `APP_SECRET` | Signs unsubscribe links (a random one is kept in `data/secret` otherwise) |
| `STORAGE_QUOTA_BYTES` | Storage per creator (default 2 GB; the real value is an open decision) |
| `WHISPER_MODEL`, `WHISPER_DTYPE` | Speech model (default `onnx-community/whisper-small`, q8) |

## Stack

| Part | Choice | Why |
|---|---|---|
| Server | Node 24 + Fastify + TypeScript (run with tsx) | One language end to end, fast, free |
| Database | SQLite through Node's built-in `node:sqlite` | No native build or Docker; swap to Postgres later if needed |
| Files | Local disk (`data/files`), originals untouched | S3-compatible storage later |
| Images | sharp: validation, display copies, CMYK→sRGB, full-resolution crops, deep-zoom tiles | |
| PDFs | pdf.js in the browser (sharp viewport rendering, text layer) and on the server with @napi-rs/canvas (crops, agent images, scanned-page OCR) | |
| Speech to text | Whisper via transformers.js (ONNX, on our server) | Open source, no paid API |
| Text recognition | Tesseract via tesseract.js | Open source |
| Messages | nodemailer (any SMTP), Baileys (self-hosted WhatsApp), Slack/Discord incoming webhooks | Free allowances only |
| Sign-off record | PDFKit | |
| Agent access | MCP server (`/mcp`, Streamable HTTP) with named access tokens | |
| Web | React 19 + Vite + perfect-freehand for strokes | |
| Languages | English, Spanish, Portuguese, French, German, Italian (interface, messages, errors) | |

## Built

- **Creator:** email sign-in; home sorted by what needs you; draft setup with per-file upload errors, reviewers (name + one contact; WhatsApp with backup email; optional message language), the Approver chip, pre-filled due date, preview as a reviewer, confirmed send.
- **Reviewer links:** Hand / Pen / Box / Arrow / Highlighter (snaps to words in the PDF text layer or recognized text, magnifier, falls back to an area), touch rules (150 ms second finger, inert edge, stylus-only), marks grouped per comment with chips and handles, undo/redo, tool lock, keyboard map, server-side draft autosave, Save / Save & start new / Discard with Undo, general comments, nearby-comment suggestion, phone bottom sheet with three heights.
- **Voice:** tap to record, 5-minute clips that roll over at 4:50, consent once per link, clips kept on the device until uploaded, transcription on our server (transcript editable before sending), audio deleted 12 months after completion.
- **Sharpness:** marks redrawn from points; PDFs re-rendered at the current zoom; huge images load deep-zoom tiles; crisp pixels beyond 100%.
- **Sending, visibility, threads:** saved vs sent, send summary, sending more later, "No changes from me"; co-reviewers see saved comments live; People layers and earlier marks; questions with held delivery, grouped messages and one combined reminder; skip/undo; reply drafts.
- **Decisions and lifecycle:** decisions with subtitles, approve-all, the lock at the due date, more time (grace), asking to move a date, reopening approved items, small-fixes path with final file, round records, completion; "Check changes" queue in round 2+.
- **Compare:** Flip (hold button / key O), Slider, Overlay, Side by side, version picker, shape rules.
- **Notifications:** in-app panels for everyone; email / WhatsApp / Slack / Discord with backup channel, delivery status, unsubscribe, monthly cap; messages in the recipient's language and time zone.
- **Creator tools:** list ↔ canvas linking, filters, mark done with note, reviewers tab (status, opens, delivery, new link, roles, remove keep/discard), add items any time, archive / delete with 30-day restore, sign-off PDF, storage quota, account deletion, settings (channels, language, agent tokens).
- **Agent (MCP):** read tools (reviews, items, images clean or annotated, comments with crops, regions) and write tools (reply, mark addressed, follow-up round, create review); actions tagged "via {token}" for the creator only.

## Not built / open

- Open decisions in the blueprint: storage quota value, crop padding values, color palette, email sending service.
- Speech in Portuguese, French, German and Italian is supported by the model but was only verified with English and Spanish test voices.
- Reviewers inside a creator's Slack/Discord workspace (the creator's own channels work).
