import os
from pathlib import Path

from dotenv import load_dotenv

PROJECT_DIR = Path(__file__).resolve().parents[2]
BACKEND_DIR = Path(__file__).resolve().parents[1]
load_dotenv(PROJECT_DIR / ".env")

MOCK = os.getenv("MOCK", "true").strip().lower() == "true"
DEMO_MINUTES = max(0.01, float(os.getenv("DEMO_MINUTES", "1")))
DATABASE_PATH = os.getenv("DATABASE_PATH", str(BACKEND_DIR / "ammacare.db"))
SARVAM_API_KEY = os.getenv("SARVAM_API_KEY", "")
SARVAM_STT_MODEL = os.getenv("SARVAM_STT_MODEL", "saaras:v4")
SARVAM_TTS_MODEL = os.getenv("SARVAM_TTS_MODEL", "bulbul:v4-flash")
GROQ_API_KEY = os.getenv("GROQ_API_KEY", "")
GROQ_MODEL = os.getenv("GROQ_MODEL", "openai/gpt-oss-120b")
if GROQ_MODEL == "llama-3.3-70b-versatile":  # shut down by Groq on 2026-08-16
    GROQ_MODEL = "openai/gpt-oss-120b"
SARVAM_TTS_SPEAKER = os.getenv("SARVAM_TTS_SPEAKER", "kavitha_te_conversation")

_default_origins = ["http://localhost:5173", "http://127.0.0.1:5173"]
_extra_origins = [origin.strip().rstrip("/") for origin in os.getenv("CORS_ORIGINS", "").split(",") if origin.strip()]
CORS_ORIGINS = list(dict.fromkeys(_default_origins + _extra_origins))
CORS_ORIGIN_REGEX = os.getenv("CORS_ORIGIN_REGEX", r"https?://(localhost|127\.0\.0\.1):517\d+")
