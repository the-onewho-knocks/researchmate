# STRaWBERRY-LLM

Checklist-based paper-draft assessment: rules -> small ML -> local Qwen + Gemini, in a fixed pipeline.

- Tier A criteria (counting/parsing) are decided by code.
- Tier B criteria (cue phrases) are decided by rules or a small sentence classifier; uncertain ones escalate.
- Tier C criteria (judgment) and escalated ones go to an LLM, batched per component group.
- Every verdict carries `source` (rule | ml | llm), `provider` (gemini | local), `confidence` and evidence verified against the source text.

## LLM routing

Gemini gets at most one batch per evaluation for three criteria that still need an AI judgment. Those criteria are title specificity (SP1), the abstract's statement of novelty (T4), and the introduction's motivation (W1). The local model handles the other judgments, fix suggestions, and coaching. If Gemini is unavailable or cannot answer, the local model handles its pending checks when available.

Set `GEMINI_MAX_CALLS_PER_EVAL=0` to disable the Gemini batch. Positive values allow one batch. `GEMINI_MAX_INPUT_TOKENS` caps that batch.

- `GEMINI_RPM` / `GEMINI_TPM` / `GEMINI_RPD` are tracked locally; the daily counter is persisted in `data/gemini_quota.json` so restarts do not reset it.
- A real 429 opens a circuit breaker for `GEMINI_CIRCUIT_BREAKER_S`; work silently moves to the local model instead of failing the request.
- Per-provider calls and tokens are stored in `report.usage.by_provider` and in `data/usage.jsonl`; `python -m scripts.cost_report` prints the split.

The local model is any OpenAI-compatible server (LM Studio, Ollama, vLLM). Local judging uses a
compact `{id, met, evidence}` schema with grammar-constrained JSON: a 4B model rambles in free-text
fields and truncates the JSON otherwise.

## Backend
```
cd backend
python -m venv .venv
.venv\Scripts\activate
pip install -r requirements.txt   # or: pip install -e ".[dev]"
copy ..\.env.example .env         # then set GEMINI_API_KEY and the local LLM settings
uvicorn app.main:app --reload --port 8000
```
Without any LLM the app still runs: Tier A/B are answered locally, Tier C shows "needs review".

### Local model (optional but recommended)
Start LM Studio (or Ollama) with an OpenAI-compatible server, then set in `.env`:
```
LOCAL_LLM_ENABLED=true
LOCAL_LLM_BASE_URL=http://localhost:1234/v1
LOCAL_LLM_MODEL=qwen/qwen3-4b-2507
LOCAL_LLM_API_KEY=<token from the LM Studio server tab>
```
Load the model with a context length of at least 8192 and keep it resident; the pipeline calls it
several times per evaluation.

## Frontend

Use Node.js 24 or newer.

```
cd frontend
npm ci
npm run wasmtex:assets
npm run dev
```

Choose **Edit draft** after selecting a `.tex` or `.md` file, or from the top of an eligible report. The LaTeX workspace shows source and a browser-compiled PDF side by side. Upload a complete LaTeX project as a ZIP to make its class, bibliography, figures, and included source files available when you click **Compile PDF preview**. If the ZIP contains several standalone documents, select the main file. You can also add dependencies using **Supporting files**. Word and PDF uploads go directly through the review flow.

## Authentication

The API uses HTTP Basic auth with a login screen in the frontend. Set the shared
credentials in `.env` (or the environment):

```
AUTH_ENABLED=true
AUTH_USERNAME=admin
AUTH_PASSWORD=change-me
AUTH_REALM=STRaWBERRY-LLM
```

With `AUTH_ENABLED=true`, every `/api` route except `/api/health` requires the
`Authorization` header. The frontend stores the credentials in `sessionStorage`
for the tab and returns to the login screen on a `401`. When auth is disabled
(or the env vars are unset), the UI skips the login step.

```bash
curl -u admin:change-me http://localhost:8000/api/framework
```

`/api/health` stays public for monitoring and exposes `auth_required`, which the
UI uses to decide whether to show the login screen. Basic auth only base64-encodes
the credentials, so serve the app over HTTPS in production.

## Machine Learning Model (optional)
The ML layer needs an embedder, which competes with the local LLM for VRAM. When a local LLM is
running, set `ML_ENABLED=false` (the default in `.env.example`): tier B then falls back to rules
and the LLM instead of the zero-shot classifier. To use it:
```
pip install -e ".[ml]"
python scripts/check_ml.py
```

## Tests
```
cd backend
pytest -q
```

Criteria, tiers, rule parameters, ML labels and hints live in `backend/config/framework/strawberry.v1.yaml`.
Bump PROMPT_VERSION in `.env` after changing prompts so cached results are invalidated.

## Using the report

- **Checklist** tab: every criterion with its verdict, quoted evidence, and a concrete fix. "Show in text" jumps to the paragraph.
- **Read along** tab: the paper section by section; evidence is highlighted in the text (green = found, red = problem, amber = needs your check) with the matching criteria beside each section.
- **To fix** sidebar (sticky): open items ranked by impact vs effort. Tick items off yourself; ticks are kept in the browser across revisions.
- **Revised your draft?** Upload the new version; items you fixed are ticked automatically and a comparison tab shows score changes per component and per criterion.

Fix suggestions: the highest-priority failed criteria (max 12) get one batched AI call for a text-specific fix (`config/prompts/suggest.md`). Gemini handles this when its quota allows, otherwise the local model does. Without any LLM, each item shows the checklist hint instead. Effort/impact ranking is plain code (`app/services/report/priority.py`).

## API

| Method | Path | Purpose |
|---|---|---|
| GET | `/api/health` | which layers are available (public; includes `auth_required`) |
| GET | `/api/auth/me` | validate credentials; returns the username |
| GET | `/api/framework` | the checklist (no rule parameters) |
| POST | `/api/uploads` | upload `.pdf`, `.docx`, `.tex` or `.md` |
| POST | `/api/evaluations` | `{document_id, coach?, suggest?}` -> report with `paragraphs` and ranked `todo` |
| GET | `/api/evaluations/{document_id}` | stored report |
| POST | `/api/evaluations/compare` | `{before_id, after_id}` -> score deltas and per-criterion changes |
