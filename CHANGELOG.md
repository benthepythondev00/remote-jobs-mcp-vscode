# Changelog

## 0.1.0 — 2026-12-25

- Initial release of the Remote Jobs Recruiting Ops MCP extension for VS Code and GitHub Copilot (`^1.99.0`).
- Zero-config `mcpServerDefinitionProviders` registration (`getfeedrail.remoteJobsMcp`).
- Bundled offline JSON-RPC 2.0 stdio MCP server implementing `fetch_remote_jobs`, `normalize_records`, and `export_csv_diff`.
- Added Command Palette sample verification command (`Remote Jobs MCP: Run Sample Job Feed Check`) and starter pack link command.
- Added automated unit, stdio (NDJSON + Content-Length), and extension host activation tests plus GitHub Actions OIDC VSIX publishing workflow.
