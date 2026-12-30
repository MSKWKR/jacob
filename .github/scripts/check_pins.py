"""Check action commits, tool image digests and shared deployment pins.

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
DIGEST = re.compile(r"[^@\s]+@sha256:[0-9a-f]{64}")
FROM = re.compile(
    r"^\s*FROM\s+(?:--platform=\S+\s+)?(\S+)(?:\s+AS\s+(\S+))?\s*(?:#.*)?$", re.I
)
IMAGE = re.compile(r"^\s*(\w+_IMAGE|image):\s+(.+)$")
# First-party images are built locally or filled in with the release digest by the operator.
LOCAL_IMAGES = {
    ("compose.yaml", "image"): "${JACOB_IMAGE:-jacob-server:local}",
    ("deploy/truenas.example.yaml", "image"): "mskwkr/jacob@sha256:REPLACE_WITH_PUBLISHED_DIGEST",
    (".github/workflows/ci.yml", "JACOB_IMAGE"): "jacob-server:${{ github.sha }}",
}


def image_refs(path, lines):
    """Read single-line image declarations, skipping previously defined build stages."""
    stages = set()
    for number, line in enumerate(lines, 1):
        if path == "server/Dockerfile":
            match = FROM.match(line)
            if match:
                image, stage = match.groups()
                if image.lower() not in stages:
                    yield number, image
                if stage:
                    stages.add(stage.lower())
        elif match := IMAGE.match(line):
            key, value = match.groups()
            image = value.split(" #", 1)[0].strip().strip("'\"")
            if image != LOCAL_IMAGES.get((path, key)):
                yield number, image


def check_images(root, workflows):
    errors = []
    compose = ["compose.yaml", "deploy/truenas.example.yaml"]
    tailscale = {}
    for path in [*workflows, "server/Dockerfile", *compose]:
        lines = (root / path).read_text(encoding="utf-8").splitlines()
        for number, image in image_refs(path, lines):
            if not DIGEST.fullmatch(image):
                errors.append(f"{path}:{number}: missing or invalid image digest")
            if path in compose and image.startswith("tailscale/tailscale:"):
                tailscale[path] = image
    if len(tailscale) != 2 or len(set(tailscale.values())) != 1:
        errors.append("Compose and TrueNAS must use the same Tailscale image")
    return errors


def check_versions(root):
    """CI tests the container's Node major, Python minor and exact uv version."""
    workflow = (root / ".github/workflows/ci.yml").read_text(encoding="utf-8")
    dockerfile = (root / "server/Dockerfile").read_text(encoding="utf-8")
    versions = dict(re.findall(r"^FROM (\S+?):([\d.]+)", dockerfile, re.M))
    env = dict(re.findall(r'^\s*(NODE_VERSION|UV_VERSION):\s*["\x27]?([\d.]+)', workflow, re.M))
    matrix = re.search(r"^\s*python:\s*\[(.+)\]", workflow, re.M)
    python_versions = re.findall(r"\d+\.\d+", matrix[1]) if matrix else []
    errors = []
    if env.get("NODE_VERSION") != versions.get("node", "").split(".")[0]:
        errors.append("CI NODE_VERSION must match the Node image major")
    if env.get("UV_VERSION") != versions.get("ghcr.io/astral-sh/uv", ""):
        errors.append("CI UV_VERSION must match the uv image tag")
    minor = ".".join(versions.get("python", "").split(".")[:2])
    if minor not in python_versions:
        errors.append("CI Python matrix must include the Python image minor")
    return errors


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
    root = Path(__file__).resolve().parents[2]
    directory = root / ".github/workflows"
    workflows = sorted([*directory.glob("*.yml"), *directory.glob("*.yaml")])
    pins = set()
    errors = check_images(root, [path.relative_to(root).as_posix() for path in workflows])
    errors.extend(check_versions(root))
    for path in workflows:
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
    print(f"{len(pins)} distinct action pin(s), {len(errors)} problem(s)")
    return 1 if errors or not pins else 0


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
