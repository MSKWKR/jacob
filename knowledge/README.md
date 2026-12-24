# Docs

| File | Read it for |
|---|---|
| [setup.md](setup.md) | Getting it running, start to finish |
| [operations.md](operations.md) | Backup, restore, upgrade, rollback, rotation, categories, CI |
| [security.md](security.md) | Threat model and what is not protected |
| [architecture.md](architecture.md) | Parts and how they fit |
| [sync.md](sync.md) | Sync protocol and merge rules |
| [original-plan.md](original-plan.md) | The first phase plan. A record; the code and the files above are current |

## Unverified

Nothing below has been tried. Treat it as likely, not proven.

- Real Jev calls, and accuracy on Chinese item names. All tests use a fake or mocked Jev.
- Tailscale login, HTTPS certificate and `tailscale serve` with `compose.yaml`.
- A real iPhone: install, offline start, storage persistence, share sheet export.
- A GitHub Actions run, the Pages deployment and the GHCR publish.
- Your real CSV. The importer is tested on synthetic files only.
- TrueNAS SCALE as the host.
