# Third-party tools and content

| What | Source | Pinned at | Licence | Where |
|---|---|---|---|---|
| ponytail plugin + ruleset | https://github.com/DietrichGebert/ponytail | `ebd8654c2c627f721eb8f9c0d1bd4090a29f9e10` (v5.3.3) | MIT, `ponytail.LICENSE` | `.claude/settings.json` (plugin), `CLAUDE.md` (ruleset from its `AGENTS.md`) |
| rtk binary | https://github.com/rtk-ai/rtk | release `v0.49.0`, installer at `96c09ae6a5a7aa634de1b239321b738d58c45112` | Apache-2.0 + BUSL-1.1 engine (not vendored) | `.claude/hooks/` |
| Matt Pocock skills | https://github.com/mattpocock/skills | `c31e1691f9d22911b0819d8bf8e4624fdf190a9f` (plugin v1.3.2) | MIT, `mattpocock-skills.LICENSE` | `.claude/skills/` |

The skills are copied from `skills/{engineering,productivity,misc,in-progress}/` with the Codex-only `agents/openai.yaml` files dropped. `in-progress/` skills are upstream betas.

To update: bump the pin, review the upstream diff, and re-copy.
