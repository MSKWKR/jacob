"""Fail if CodeQL's SARIF holds a result of security-severity >= 4.0 or level error.

Usage: check_sarif.py DIRECTORY. Exit 1 on such results, 2 if there is nothing usable to check.
"""

import json
import sys
from pathlib import Path

THRESHOLD = 4.0


def find_rule(run, result):
    reference = result.get("rule", {})
    rule_id = result.get("ruleId") or reference.get("id")
    driver = run["tool"]["driver"]
    components = [driver, *run["tool"].get("extensions", [])]
    for component in components:
        for rule in component.get("rules", []):
            if rule["id"] == rule_id:
                return rule_id, rule
    # An unknown rule has an unknown severity, so it must not pass.
    raise ValueError(f"no rule metadata for result {rule_id!r}")


def blocking(sarif):
    """Yield one line per result that must fail the build."""
    for run in sarif["runs"]:
        for invocation in run.get("invocations", []):
            if invocation.get("executionSuccessful") is False:
                raise ValueError("the analysis did not complete")
        for result in run["results"]:
            rule_id, rule = find_rule(run, result)
            level = result.get("level") or rule.get("defaultConfiguration", {}).get(
                "level", "warning"
            )
            severity = rule.get("properties", {}).get("security-severity")
            if level != "error" and (severity is None or float(severity) < THRESHOLD):
                continue
            where = "unknown location"
            if result.get("locations"):
                physical = result["locations"][0]["physicalLocation"]
                line = physical.get("region", {}).get("startLine", 0)
                where = f"{physical['artifactLocation']['uri']}:{line}"
            yield f"{where} {rule_id} level={level} security-severity={severity or '-'}"


def main(argv):
    if len(argv) != 1:
        print(__doc__, file=sys.stderr)
        return 2
    files = sorted(Path(argv[0]).glob("*.sarif"))
    if not files:
        print(f"no SARIF files in {argv[0]}", file=sys.stderr)
        return 2
    found = []
    for path in files:
        try:
            sarif = json.loads(path.read_text(encoding="utf-8"))
            if not sarif["runs"]:
                raise ValueError("no runs")
            found += blocking(sarif)
        except (KeyError, TypeError, ValueError) as error:
            print(f"cannot check {path.name}: {error!r}", file=sys.stderr)
            return 2
    for line in found:
        print(line)
    print(f"{len(found)} blocking result(s) in {len(files)} SARIF file(s)")
    return 1 if found else 0


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
