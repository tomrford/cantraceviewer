# CAN Trace Viewer

Use the [Nix development environment](README.md#development). Run `nix develop -c bun run validate` before handoff. Keep builds serial within a checkout and follow the WASM regeneration instructions there after Rust changes.

Write source state through `update()` so subscribers see consistent derived state. Keep React subscriptions narrow and derivation out of effects.

Use [verify-cantraceviewer](.agents/skills/verify-cantraceviewer/SKILL.md) for browser checks. Test pushed changes on the preview for the exact commit and retain the evidence.

## Reference sources

Clone upstream sources into `.repos/` (gitignored) only when needed; prefer a shallow clone at the noted ref.

- python-can: https://github.com/hardbyte/python-can (trace format readers/writers)
- chartgpu: https://github.com/chartgpu/chartgpu at the version in `package.json`
- blf_asc: crate `blf_asc` 0.2.0
