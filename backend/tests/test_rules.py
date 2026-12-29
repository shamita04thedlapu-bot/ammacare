import pytest

from app.rules import QUESTION_IDS, classify_risk


def all_no():
    return {question: "no" for question in QUESTION_IDS}


def test_all_clear_no_is_green():
    decision = classify_risk(all_no())
    assert decision.priority == "green"
    assert decision.alert_recipients == ()

@pytest.mark.parametrize("danger", QUESTION_IDS[:9])
def test_each_danger_sign_yes_is_red(danger):
    answers = all_no()
    answers[danger] = "yes"
    decision = classify_risk(answers)
    assert decision.priority == "red"
    assert decision.alert_recipients == ("ASHA", "ANM")
    assert "108" in decision.patient_message

@pytest.mark.parametrize("routine", QUESTION_IDS[9:])
def test_missed_tablet_or_checkup_is_yellow(routine):
    answers = all_no()
    answers[routine] = "yes"
    assert classify_risk(answers).priority == "yellow"

@pytest.mark.parametrize("status", ["unanswered", "cut_off", "failed"])
def test_unanswered_or_cut_off_is_yellow_even_if_remaining_answers_are_no(status):
    assert classify_risk(all_no(), call_status=status).priority == "yellow"

@pytest.mark.parametrize("answers", [{}, {"bleeding": "maybe"}, {"bleeding": ["no"]}])
def test_missing_or_unrecognized_answer_never_becomes_green(answers):
    assert classify_risk(answers).priority == "yellow"

def test_unclear_answer_is_yellow():
    answers = all_no()
    answers["fits"] = "unclear"
    assert classify_risk(answers).priority == "yellow"

def test_red_overrides_call_status_and_still_alerts_immediately():
    answers = all_no()
    answers["bleeding"] = "yes"
    decision = classify_risk(answers, call_status="cut_off")
    assert decision.priority == "red"
    assert decision.alert_recipients == ("ASHA", "ANM")
