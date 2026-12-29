# AmmaCare

A hackathon MVP for Telugu follow-up calls with fictional high-risk pregnancy demo profiles. AmmaCare records answers, applies deterministic routing rules, and alerts ASHA/ANM workers. **It does not diagnose, and it is not for real patient care.**

## Demo behavior

- Eight fictional women are seeded into local SQLite on first API startup; no real patient data is included. Before their first check-in, they are shown as due for follow-up (never presumed green).
- `MOCK=true` is the default and needs no API keys: reply by typing or using the quick Telugu yes/no buttons; speech output stays as on-screen Telugu text.
- The browser Call flow uses a microphone only when `MOCK=false`; it does not place telephone calls.
- Danger-sign yes → red immediately, ASHA + ANM alerted, and the woman sees the fixed Telugu 108/hospital message.
- Missed tablets/checkup, unclear/missing answers, and ended calls → yellow / ASHA. Green is possible only when all 11 answers are clearly no.
- Groq is used only to turn a single Telugu/Tenglish reply into `{symptom, answer}`. All risk decisions are in deterministic `backend/app/rules.py`.
- APScheduler logs one simulated retry for an unacknowledged alert and adds ANM after `DEMO_MINUTES`. No real outbound call is made.

## Run locally (Windows)

1. A local `.env` is included with `MOCK=true`, blank API keys, and `DEMO_MINUTES=0.1` for escalation after about six seconds. Adjust it for your demo; `.env.example` is the template.
2. In a terminal, install and start the backend:

   ```powershell
   cd backend
   py -m venv .venv
   .\.venv\Scripts\Activate.ps1
   pip install -r requirements.txt
   uvicorn app.main:app --reload --port 8000
   ```

3. In a second terminal, start the Vite dashboard:

   ```powershell
   cd frontend
   npm install
   npm run dev
   ```

4. Open the Vite URL (normally `http://localhost:5173`). Allow microphone access only if using non-mock mode. Open the browser dashboard and select **Call** on a demo profile.

The API is at `http://localhost:8000`; its interactive API page is `/docs`. SQLite data is stored in `backend/ammacare.db`.

## Optional live speech / LLM mode

Set `MOCK=false` in `.env`, then provide `SARVAM_API_KEY` and `GROQ_API_KEY`. Model IDs are configurable in `.env`:

- `SARVAM_STT_MODEL=saaras:v4`
- `SARVAM_TTS_MODEL=bulbul:v4-flash`
- `GROQ_MODEL=openai/gpt-oss-120b`
- `SARVAM_TTS_SPEAKER=kavitha_te_conversation`

Speech-to-text sends a multipart file to Sarvam `/speech-to-text` with `api-subscription-key`, `model`, `mode=transcribe`, and `language_code=te-IN`. Text-to-speech sends JSON (`text`, `language_code=te-IN`, `model`) to `/text-to-speech` and plays the returned base64 WAV. A failed STT or Groq classification is stored as unclear and can never produce green.

## Tests

From `backend`, run `python -m pytest -q` after activating the virtual environment. The tests cover the decision rules, demo API flows, no-key voice fallback, and escalation/acknowledgement.

## Reference and limits

The danger-sign list follows the warning-sign section of the [MoHFW / National Health Mission Mother and Child Protection Card](https://nhm.gov.in/images/pdf/programmes/child-health/Manual-Formats-CH/Revised_India_MCP_Card-English.pdf). Missed tablets and checkups are adherence prompts, not danger signs. The checklist and routing require clinical review before any real-world deployment.

Sarvam request formats were checked against its current [speech-to-text](https://docs.sarvam.ai/api-reference/speech-to-text/transcribe) and [text-to-speech](https://docs.sarvam.ai/api-reference/text-to-speech/convert) API references. Keep API keys in the local `.env`; do not commit secrets.
