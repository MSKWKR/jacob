"""Every `uses:` in the workflows must name a full commit SHA with a version comment.

--upstream also asks GitHub (git ls-remote) that the version tag points at that commit.
"""

import re
import subprocess
import sys
from pathlib import Path

USES = re.compile(r"^\s*(?:-\s+)?uses:")
PINNED = re.compile(
    r"^\s*(?:-\s+)?uses:\s+([\w.-]+/[\w.-]+)(?:/[\w./-]+)?@([0-9a-f]{40})\s+#\s+(v\d+\.\d+\.\d+)$"
)


def tag_commit(repository, tag):
    refs = [f"refs/tags/{tag}", f"refs/tags/{tag}^{{}}"]
    output = subprocess.run(
        ["git", "ls-remote", f"https://github.com/{repository}", *refs],
        capture_output=True,
        text=True,
        check=True,
    ).stdout
    found = {ref: sha for sha, ref in (line.split("\t") for line in output.splitlines())}
    # An annotated tag's commit is the peeled (^{}) entry.
    return found.get(refs[1]) or found.get(refs[0])


def main(argv):
    workflows = Path(__file__).resolve().parents[1] / "workflows"
    pins, errors = set(), []
    for path in sorted([*workflows.glob("*.yml"), *workflows.glob("*.yaml")]):
        for number, line in enumerate(path.read_text(encoding="utf-8").splitlines(), 1):
            if not USES.match(line):
                continue
            match = PINNED.match(line.rstrip())
            if match:
                pins.add(match.groups())
            else:
                errors.append(f"{path.name}:{number}: not pinned: {line.strip()}")
    if "--upstream" in argv:
        for repository, sha, tag in sorted(pins):
            actual = tag_commit(repository, tag)
            print(f"{repository} {tag} {sha} {'ok' if actual == sha else f'upstream={actual}'}")
            if actual != sha:
                errors.append(f"{repository}@{sha} is not {tag}")
    for error in errors:
        print(error, file=sys.stderr)
    print(f"{len(pins)} distinct pin(s), {len(errors)} problem(s)")
    return 1 if errors or not pins else 0


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
