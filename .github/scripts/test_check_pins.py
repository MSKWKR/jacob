"""Regression tests for third-party container pins."""

import tempfile
import unittest
from pathlib import Path

from check_pins import check_images, check_versions

PIN = "@sha256:" + "a" * 64


class ImagePinsTest(unittest.TestCase):
    def setUp(self):
        temp = tempfile.TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.root = Path(temp.name)
        (self.root / "server").mkdir()
        (self.root / "deploy").mkdir()
        (self.root / "server/Dockerfile").write_text(
            f"FROM python:3{PIN} AS base\nFROM base AS build\nfrom uvicorn.config import LOGGING_CONFIG\nFROM base\n"
        )
        (self.root / "ci.yml").write_text(f"  TOOL_IMAGE: tool:1{PIN}\n")
        self.tailscale = f"  image: tailscale/tailscale:v1{PIN}\n"
        for path in ["compose.yaml", "deploy/truenas.example.yaml"]:
            (self.root / path).write_text(self.tailscale)

    def test_ci_tracks_the_runtime_versions(self):
        directory = self.root / ".github/workflows"
        directory.mkdir(parents=True)
        (directory / "ci.yml").write_text(
            '  NODE_VERSION: "26"\n  UV_VERSION: "0.14.0"\n  python: ["3.12", "3.15"]\n'
        )
        dockerfile = self.root / "server/Dockerfile"
        dockerfile.write_text(
            f"FROM node:26.1-alpine{PIN} AS app\nFROM python:3.15.2{PIN}\n"
            f"FROM ghcr.io/astral-sh/uv:0.14.0{PIN} AS uv\n"
        )
        self.assertEqual(check_versions(self.root), [])
        dockerfile.write_text(
            dockerfile.read_text().replace("26.1", "27.1").replace("3.15", "3.16")
            .replace("0.14.0", "0.14.1")
        )
        self.assertEqual(len(check_versions(self.root)), 3)

    def test_stages_are_local(self):
        self.assertEqual(check_images(self.root, ["ci.yml"]), [])

    def test_unpinned_images_and_malformed_digests(self):
        (self.root / "ci.yml").write_text("  TOOL_IMAGE: tool:latest\n")
        (self.root / "server/Dockerfile").write_text("FROM base\n")
        (self.root / "compose.yaml").write_text(self.tailscale + "  image: tool@sha256:abc\n")
        self.assertEqual(len(check_images(self.root, ["ci.yml"])), 3)

    def test_different_valid_tailscale_pins(self):
        (self.root / "compose.yaml").write_text(self.tailscale.replace("v1", "v2"))
        self.assertEqual(len(check_images(self.root, ["ci.yml"])), 1)


if __name__ == "__main__":
    unittest.main()
