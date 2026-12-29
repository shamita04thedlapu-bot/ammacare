"""Deterministic, non-diagnostic follow-up rules for the AmmaCare demo.

Danger-sign checklist reference: Ministry of Health and Family Welfare (India),
Mother and Child Protection Card (Revised India MCP Card, English, 28-05-2018),
"If you or anyone in your family sees any of these danger signs, take the pregnant
woman to the hospital immediately":
https://nhm.gov.in/images/pdf/programmes/child-health/Manual-Formats-CH/Revised_India_MCP_Card-English.pdf

The danger prompts follow the card's pregnancy warning-sign section. Missed tablets
and missed checkups are separate adherence prompts, not danger signs. The product-
specified list should be clinically reviewed before real-world use. This MVP does
not diagnose or replace care.
"""

from dataclasses import dataclass
from typing import Literal, Mapping

Answer = Literal["yes", "no", "unclear"]
Priority = Literal["red", "yellow", "green"]

DANGER_SIGNS = (
    "bleeding",
    "fluid_leaking",
    "severe_headache_blurred_vision",
    "fits",
    "high_fever",
    "severe_stomach_pain",
    "breathing_difficulty",
    "face_hand_swelling",
    "reduced_baby_movement",
)
FOLLOW_UP_ITEMS = ("missed_tablets", "missed_checkup")
QUESTION_IDS = DANGER_SIGNS + FOLLOW_UP_ITEMS

RED_MESSAGE_TE = "ఇది అత్యవసర పరిస్థితి కావచ్చు. వెంటనే 108కు కాల్ చేసి ఆసుపత్రికి వెళ్లండి."


@dataclass(frozen=True)
class RiskDecision:
    priority: Priority
    fired_rule: str
    alert_recipients: tuple[str, ...]
    patient_message: str | None = None


def classify_risk(
    answers: Mapping[str, str], *, call_status: str = "completed"
) -> RiskDecision:
    """Apply explicit rules; missing, malformed, or failed extraction is never green."""
    normalized = {key: value if isinstance(value, str) and value in {"yes", "no", "unclear"} else "unclear"
                  for key, value in answers.items() if key in QUESTION_IDS}

    positive_danger = [key for key in DANGER_SIGNS if normalized.get(key) == "yes"]
    if positive_danger:
        return RiskDecision(
            priority="red",
            fired_rule=f"danger_sign_yes:{','.join(positive_danger)}",
            alert_recipients=("ASHA", "ANM"),
            patient_message=RED_MESSAGE_TE,
        )

    if call_status != "completed":
        reason = "call_unanswered_or_cut_off"
    elif any(normalized.get(key) == "yes" for key in FOLLOW_UP_ITEMS):
        reason = "missed_tablets_or_checkup"
    elif any(normalized.get(key, "unclear") == "unclear" for key in QUESTION_IDS):
        reason = "unclear_or_missing_answer"
    elif any(normalized.get(key) != "no" for key in QUESTION_IDS):
        reason = "invalid_or_missing_answer"
    else:
        return RiskDecision(
            priority="green",
            fired_rule="all_questions_clearly_no",
            alert_recipients=(),
        )

    return RiskDecision(
        priority="yellow",
        fired_rule=reason,
        alert_recipients=("ASHA",),
    )
