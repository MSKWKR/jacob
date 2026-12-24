import json
import sys

import pytest

from jacob.normalize import normalize
from tests.conftest import REPO

CASES = json.loads((REPO / "shared" / "normalize_cases.json").read_text(encoding="utf-8"))


@pytest.mark.parametrize("case", CASES, ids=[str(i) for i in range(len(CASES))])
def test_shared_case(case):
    assert normalize(case["input"]) == case["expected"]


def test_lowercase_result_is_composed():
    assert normalize("J\u030c") == "\u01f0"
    assert normalize(normalize("J\u030c")) == "\u01f0"


@pytest.mark.parametrize("suffix", ["", "\u030c"], ids=["alone", "with-caron"])
def test_idempotent_for_every_code_point(suffix):
    failures = []
    for code in range(sys.maxunicode + 1):
        if 0xD800 <= code <= 0xDFFF:
            continue
        once = normalize(chr(code) + suffix)
        if normalize(once) != once:
            failures.append(f"U+{code:04X}")
    assert failures == []
