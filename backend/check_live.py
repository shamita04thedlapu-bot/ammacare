"""One real Sarvam TTS, Sarvam STT and Groq call each. Never prints keys. Run: python check_live.py"""
import asyncio, base64, os, tempfile

os.environ["MOCK"] = "false"
os.environ["DATABASE_PATH"] = os.path.join(tempfile.mkdtemp(), "check.db")

from fastapi import HTTPException
from fastapi.testclient import TestClient

from app.main import app
from app.services.interpret import interpret_reply


def reason(exc):
    while exc.__cause__:
        exc = exc.__cause__
    response = getattr(exc, "response", None)
    return f"HTTP {response.status_code}: {response.text[:300]}" if response is not None else repr(exc)


with TestClient(app) as client:
    from app import main
    try:
        audio = asyncio.run(main.speech(main.SpeechText(text="లేదు")))["audio"]
        print("Sarvam TTS  OK")
        call = client.post("/api/calls", json={"woman_id": "w1"}).json()

        class Clip:
            filename, content_type = "check.wav", "audio/wav"
            async def read(self):
                return base64.b64decode(audio)

        result = asyncio.run(main.submit_voice_reply(call["call_id"], Clip()))
        print("Sarvam STT  OK, heard:", result["heard"])
    except HTTPException as exc:
        print("Sarvam/voice FAIL:", exc.detail, "|", reason(exc))
    try:
        print("Groq        OK:", asyncio.run(interpret_reply("bleeding", "లేదు"))["answer"])
    except Exception as exc:
        print("Groq        FAIL:", reason(exc))
