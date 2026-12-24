"""Tests for check_sarif.py on synthetic SARIF. Run: python3 -B test_check_sarif.py"""

import json
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path

SCRIPT = Path(__file__).with_name("check_sarif.py")


def sarif(severity=None, level="warning", result_level=None, rule_id="py/x", in_extension=True):
    rule = {"id": "py/x", "defaultConfiguration": {"level": level}, "properties": {}}
    if severity is not None:
        rule["properties"]["security-severity"] = severity
    result = {
        "ruleId": rule_id,
        "locations": [
            {"physicalLocation": {"artifactLocation": {"uri": "a.py"}, "region": {"startLine": 3}}}
        ],
    }
    if result_level:
        result["level"] = result_level
    # CodeQL puts query rules in an extension (the query pack), not in the driver.
    tool = {"driver": {"name": "CodeQL"}}
    if in_extension:
        tool["extensions"] = [{"name": "pack", "rules": [rule]}]
    else:
        tool["driver"]["rules"] = [rule]
    return {"version": "2.1.0", "runs": [{"tool": tool, "results": [result]}]}


def run(*documents):
    with tempfile.TemporaryDirectory() as directory:
        for index, document in enumerate(documents):
            text = document if isinstance(document, str) else json.dumps(document)
            Path(directory, f"{index}.sarif").write_text(text, encoding="utf-8")
        return subprocess.run(
            [sys.executable, "-I", str(SCRIPT), directory], capture_output=True, text=True
        ).returncode


class CheckSarifTest(unittest.TestCase):
    def test_security_severity_threshold(self):
        self.assertEqual(run(sarif("3.9")), 0)
        self.assertEqual(run(sarif("4.0")), 1)
        self.assertEqual(run(sarif("9.8", in_extension=False)), 1)

    def test_error_level(self):
        self.assertEqual(run(sarif(level="error")), 1)
        self.assertEqual(run(sarif(result_level="error")), 1)
        self.assertEqual(run(sarif(level="note")), 0)

    def test_no_results(self):
        document = sarif("9.0")
        document["runs"][0]["results"] = []
        self.assertEqual(run(document), 0)

    def test_one_bad_file_among_clean_ones(self):
        self.assertEqual(run(sarif(), sarif("5.0")), 1)

    def test_fails_closed(self):
        self.assertEqual(run(), 2)
        self.assertEqual(run("not json"), 2)
        self.assertEqual(run({"runs": []}), 2)
        self.assertEqual(run(sarif(rule_id="py/unknown")), 2)
        document = sarif()
        document["runs"][0]["invocations"] = [{"executionSuccessful": False}]
        self.assertEqual(run(document), 2)


if __name__ == "__main__":
    unittest.main()
