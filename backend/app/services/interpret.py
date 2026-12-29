import json

import httpx

from ..config import GROQ_API_KEY, GROQ_MODEL, MOCK
from ..rules import QUESTION_IDS


class InterpretationError(Exception):
    pass


def _mock_answer(text: str) -> str:
    """Offline demo parser. It only maps typed replies to yes/no/unclear."""
    value = text.strip().lower().strip(" .,!?।")
    yes = {"yes", "y", "అవును", "ఉంది", "వచ్చింది", "కారుతోంది", "అయ్యింది", "మిస్ అయ్యాను", "missed", "haan", "ha", "avunu"}
    no = {"no", "n", "లేదు", "కాదు", "లేవు", "లేదు అండి", "లేదు అక్క", "ledhu", "ledu", "kaadu", "nope"}
    if value in yes:
        return "yes"
    if value in no:
        return "no"
    return "unclear"


async def interpret_reply(symptom: str, text: str) -> dict:
    if symptom not in QUESTION_IDS:
        raise InterpretationError("Unknown symptom id")
    if not text.strip():
        return {"symptom": symptom, "answer": "unclear"}
    if MOCK:
        return {"symptom": symptom, "answer": _mock_answer(text)}
    if not GROQ_API_KEY:
        raise InterpretationError("GROQ_API_KEY is missing")

    prompt = (
        "Classify this one reply to a fixed pregnancy follow-up question. "
        "Return ONLY JSON with exactly keys symptom and answer. symptom must be "
        f"{symptom!r}; answer must be yes, no, or unclear. Understand Telugu, "
        "Telugu written in Latin letters, and code-mixing. unclear means ambiguous, "
        "unrelated, or insufficient. Do not assess risk, advise, or add text.\n"
        f"Question id: {symptom}\nPatient reply: {text}"
    )
    try:
        async with httpx.AsyncClient(timeout=20) as client:
            response = await client.post(
                "https://api.groq.com/openai/v1/chat/completions",
                headers={"Authorization": f"Bearer {GROQ_API_KEY}"},
                json={
                    "model": GROQ_MODEL,
                    "messages": [{"role": "user", "content": prompt}],
                    "temperature": 0,
                    "response_format": {"type": "json_object"},
                    **({"reasoning_effort": "low"} if "gpt-oss" in GROQ_MODEL else {}),
                },
            )
            response.raise_for_status()
            payload = response.json()
            data = json.loads(payload["choices"][0]["message"]["content"])
            answer = data.get("answer")
            if data.get("symptom") != symptom or answer not in {"yes", "no", "unclear"}:
                raise ValueError("Invalid model classification")
            return {"symptom": symptom, "answer": answer}
    except Exception as exc:
        raise InterpretationError("Reply classification failed") from exc
