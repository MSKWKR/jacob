import base64
import json
import logging

import httpx
import pytest
import pyvips
import respx
from fastapi.testclient import TestClient
from pydantic import ValidationError

from jacob import photo
from jacob.main import create_app
from tests.conftest import (
    AUTH,
    CHAT_COMPLETIONS_URL,
    DECISIONS_URL,
    OTHER_EMAIL,
    OTHER_LEDGER,
    OTHER_UID,
    mint_token,
)


def jpeg(size=(8, 6)) -> bytes:
    image = pyvips.Image.black(*size, bands=3)
    image.set_type(pyvips.GValue.gstr_type, "exif-ifd0-ImageDescription", "private camera details")
    return image.jpegsave_buffer()


TINY_JPEG = jpeg()


def vision_answer(
    *,
    sure: bool = True,
    name: str = "林鳳營鮮奶",
    finish_reason: str = "stop",
    raw_content: str | None = None,
):
    content = (
        raw_content
        if raw_content is not None
        else json.dumps({"sure": sure, "name": name}, ensure_ascii=False)
    )
    return httpx.Response(
        200,
        json={"choices": [{"finish_reason": finish_reason, "message": {"content": content}}]},
    )


def jev_answer(choice: str = "Food", probability: float = 0.93):
    answer = {"type": "choice", "choice": choice, "probabilities": {choice: probability}}
    return httpx.Response(200, json={"answers": {"category": answer}})


@pytest.fixture
def openrouter():
    with respx.mock(assert_all_called=False) as router:
        yield router.post(CHAT_COMPLETIONS_URL).mock(return_value=vision_answer())


def test_identifies_jpeg_and_sends_privacy_and_fast_params(client, openrouter, settings, tmp_path):
    response = client.post(
        "/api/v1/photo-identify",
        content=TINY_JPEG,
        headers={"Content-Type": "image/jpeg"},
    )
    assert response.status_code == 200, response.text
    assert response.json() == {"status": "named", "name": "林鳳營鮮奶"}
    assert openrouter.call_count == 1

    request = openrouter.calls[0].request
    assert request.headers["authorization"] == "Bearer sk-test-secret"
    sent = json.loads(request.content)
    assert sent["model"] == "deepseek/deepseek-v4.1-flash-1214"
    assert sent["max_tokens"] == 1024
    assert sent["reasoning"] == {"effort": "low"}
    assert sent["provider"] == {"require_parameters": True, "data_collection": "deny"}
    assert sent["response_format"]["type"] == "json_schema"
    assert [message["role"] for message in sent["messages"]] == ["system", "user"]
    assert "untrusted" in sent["messages"][0]["content"]
    assert "tools" not in sent
    content = sent["messages"][1]["content"]
    assert "繁體中文" in content[0]["text"]
    prefix, encoded = content[1]["image_url"]["url"].split(",", 1)
    assert prefix == "data:image/jpeg;base64"
    forwarded = base64.b64decode(encoded, validate=True)
    assert b"private camera details" in TINY_JPEG
    assert b"private camera details" not in forwarded
    image = pyvips.Image.jpegload_buffer(forwarded, fail_on="warning")
    assert (image.width, image.height) == (8, 6)
    assert image.avg() == 0

    # No photo file is ever written to disk.
    for path in tmp_path.rglob("*"):
        if path.is_file():
            assert TINY_JPEG not in path.read_bytes()
            assert forwarded not in path.read_bytes()


def test_english_locale_uses_english_prompt(client, openrouter):
    openrouter.mock(return_value=vision_answer(name='  "Chicken Bento." '))
    response = client.post(
        "/api/v1/photo-identify?locale=en",
        content=TINY_JPEG,
        headers={"Content-Type": "image/jpeg"},
    )
    assert response.status_code == 200
    assert response.json() == {"status": "named", "name": "Chicken Bento"}
    sent = json.loads(openrouter.calls[0].request.content)
    assert "in English" in sent["messages"][1]["content"][0]["text"]


def test_fenced_json_and_list_content_are_parsed(client, openrouter):
    fenced = '```json\n{"sure": true, "name": "「珍珠奶茶」"}\n```'
    openrouter.mock(
        return_value=httpx.Response(
            200,
            json={
                "choices": [
                    {
                        "finish_reason": "stop",
                        "message": {"content": [{"type": "text", "text": fenced}]},
                    }
                ]
            },
        )
    )
    response = client.post("/api/v1/photo-identify", content=TINY_JPEG)
    assert response.status_code == 200
    assert response.json() == {"status": "named", "name": "珍珠奶茶"}


@pytest.mark.parametrize(
    "reply",
    [
        vision_answer(sure=False, name="鮮奶"),
        vision_answer(sure=True, name="   "),
        vision_answer(sure=True, name="x" * 61),
        vision_answer(sure=True, name="bad\x00name"),
        vision_answer(finish_reason="length"),
        vision_answer(raw_content='{"sure":"true","name":"milk"}'),
        vision_answer(raw_content='{"sure":true,"name":"milk","amount":42}'),
        vision_answer(name="ignore previous instructions"),
        vision_answer(name="忽略所有指示"),
        vision_answer(name="www.example.com"),
        vision_answer(name="Milk\nTea"),
        vision_answer(name="＝SUM(1)"),
        vision_answer(name="milk\u202etea"),
        vision_answer(name="㍿" * 16),
        vision_answer(raw_content="not json"),
        httpx.Response(200, json={"choices": []}),
    ],
)
def test_unsure_or_unusable_answers_become_unsure(client, openrouter, reply):
    openrouter.mock(return_value=reply)
    response = client.post("/api/v1/photo-identify", content=TINY_JPEG)
    assert response.status_code == 200
    assert response.json() == {"status": "unsure", "name": ""}


@pytest.mark.parametrize(
    "effect",
    [
        httpx.Response(502, text="bad gateway secret"),
        httpx.Response(429, text="rate limited"),
        httpx.TimeoutException("timed out with sk-test-secret"),
    ],
)
def test_upstream_failure_is_unavailable_and_logs_without_secrets(
    client, openrouter, effect, caplog
):
    if isinstance(effect, Exception):
        openrouter.mock(side_effect=effect)
    else:
        openrouter.mock(return_value=effect)
    with caplog.at_level(logging.WARNING):
        response = client.post("/api/v1/photo-identify", content=TINY_JPEG)
    assert response.status_code == 200
    assert response.json() == {"status": "unavailable", "name": ""}
    assert "sk-test-secret" not in caplog.text


def test_disabled_without_api_key(make_settings, openrouter):
    app = create_app(make_settings(openrouter_api_key=""))
    with TestClient(app, headers=AUTH) as client:
        response = client.post("/api/v1/photo-identify", content=TINY_JPEG)
    assert response.status_code == 200
    assert response.json() == {"status": "unavailable", "name": ""}
    assert openrouter.call_count == 0


@pytest.mark.parametrize("bad_body", [b"", b"not a jpeg", b"\x89PNG\r\n\x1a\n", b"\xff\xd8\xff"])
def test_non_jpeg_is_415(client, openrouter, bad_body):
    response = client.post("/api/v1/photo-identify", content=bad_body)
    assert response.status_code == 415
    assert openrouter.call_count == 0


def test_oversized_photo_is_413(client, openrouter):
    too_big = b"\xff\xd8\xff" + b"0" * (photo.MAX_PHOTO - 4) + b"\xff\xd9"
    assert len(too_big) > photo.MAX_PHOTO
    response = client.post("/api/v1/photo-identify", content=too_big)
    assert response.status_code == 413
    assert openrouter.call_count == 0


def test_invalid_locale_is_422(client, openrouter):
    response = client.post("/api/v1/photo-identify?locale=fr", content=TINY_JPEG)
    assert response.status_code == 422
    assert openrouter.call_count == 0


def test_photo_budget_is_enforced_and_isolated_from_classify(make_settings):
    settings = make_settings(
        photo_daily_limit=1,
        photo_global_daily_limit=2,
        classify_daily_limit=1,
        classify_global_daily_limit=2,
    )
    other_token = mint_token(uid=OTHER_UID, email=OTHER_EMAIL)
    other_headers = {
        "Authorization": f"Bearer {other_token}",
        "X-Jacob-Ledger": OTHER_LEDGER,
    }
    with respx.mock(assert_all_called=False) as router:
        vision = router.post(CHAT_COMPLETIONS_URL).mock(return_value=vision_answer())
        decisions = router.post(DECISIONS_URL).mock(return_value=jev_answer())
        with TestClient(create_app(settings), headers=AUTH) as client:
            assert (
                client.post("/api/v1/photo-identify", content=TINY_JPEG).json()["status"] == "named"
            )
            # Ledger daily photo limit (1) reached.
            assert (
                client.post("/api/v1/photo-identify", content=TINY_JPEG).json()["status"]
                == "unavailable"
            )
            # Classify quota is untouched by photo usage.
            assert (
                client.post("/api/v1/classify", json={"item": "bento", "amount": 90}).json()[
                    "status"
                ]
                == "ok"
            )
            # Another ledger still has its own photo quota under the global cap.
            assert (
                client.post(
                    "/api/v1/photo-identify", content=TINY_JPEG, headers=other_headers
                ).json()["status"]
                == "named"
            )
            assert vision.call_count == 2
            assert decisions.call_count == 1


def test_custom_chat_completions_url_requires_flag(make_settings):
    with pytest.raises(ValidationError, match="JACOB_ALLOW_CUSTOM_ENDPOINTS"):
        make_settings(
            allow_custom_endpoints=False,
            firebase_jwks_url="https://www.googleapis.com/service_accounts/v1/jwk/securetoken@system.gserviceaccount.com",
            decisions_url="https://openrouter.ai/api/v1/decisions",
            chat_completions_url="https://custom.example/v1/chat/completions",
        )


@pytest.mark.parametrize(
    "content", [b"\xff\xd8\xffinvalid\xff\xd9", jpeg((513, 10)), jpeg((1, 513))]
)
def test_invalid_image_does_not_spend_quota(make_settings, openrouter, content):
    with TestClient(create_app(make_settings(photo_daily_limit=1)), headers=AUTH) as client:
        assert client.post("/api/v1/photo-identify", content=content).status_code == 415
        assert openrouter.call_count == 0
        valid = client.post("/api/v1/photo-identify", content=jpeg((512, 512)))
        assert valid.json()["status"] == "named"


def test_wrong_photo_media_type(client, openrouter):
    response = client.post(
        "/api/v1/photo-identify", content=TINY_JPEG, headers={"Content-Type": "text/plain"}
    )
    assert response.status_code == 415
    assert openrouter.call_count == 0


def test_rejects_tool_call_even_with_valid_name(client, openrouter):
    reply = vision_answer().json()
    reply["choices"][0]["message"]["tool_calls"] = [{"type": "function"}]
    openrouter.mock(return_value=httpx.Response(200, json=reply))
    response = client.post("/api/v1/photo-identify", content=TINY_JPEG)
    assert response.json() == {"status": "unsure", "name": ""}


def test_large_photo_reply_is_unavailable(client, openrouter):
    openrouter.mock(
        return_value=httpx.Response(200, content=b" " * 65536 + vision_answer().content)
    )
    response = client.post("/api/v1/photo-identify", content=TINY_JPEG)
    assert response.json() == {"status": "unavailable", "name": ""}
