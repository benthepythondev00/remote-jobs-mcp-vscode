# Remote Jobs Recruiting Ops MCP for VS Code & GitHub Copilot

**Remote Jobs Recruiting Ops MCP** is a zero-config Visual Studio Code extension that registers a local JSON-RPC 2.0 Model Context Protocol (MCP) server for GitHub Copilot Agent Mode, GitHub Copilot CLI, and VS Code. It filters remote job feeds by region and USD salary, normalizes and deduplicates multi-board ATS postings, and exports snapshot CSV diffs offline with zero external dependencies.

Maintained by FeedRail (Ben Jonas Goedeke). Full starter pack (Python 3.9+ JSON-RPC 2.0 MCP server, relational Notion workspace blueprint, and synthetic test fixtures): [Remote Jobs MCP & Automation Starter Pack on FeedRail](https://getfeedrail.com/store/packs/remote-jobs-mcp-pack).

---

## What tools does this MCP extension provide?

Once installed in VS Code (`^1.99.0`), the extension registers its local stdio server via `vscode.lm.registerMcpServerDefinitionProvider`. GitHub Copilot Agent Mode and Copilot CLI discover all three deterministic Recruiting Ops tools automatically without editing `mcp.json`.

| Tool Name | Purpose | Required Input | Deterministic Output |
| :--- | :--- | :--- | :--- |
| `fetch_remote_jobs` | Filters and ranks remote job postings by keyword `query`, `region`/timezone (`Worldwide`, `US`, `EU`, `EMEA`, `CET`, `EST`), `employment_type`, and `min_salary_usd`. Uses caller-supplied `jobs[]` or a built-in 4-role sample dataset when omitted. | Optional `jobs[]`, `query`, `region`, `min_salary_usd`, `limit` | Match counts, min/median/max USD salary band stats, and salary-ranked `jobs[]` |
| `normalize_records` | Cleans raw multi-board postings (Greenhouse, Lever, Ashby, Remotive), parses `$165k - $195k` and `$75/hr` salary strings into annual USD integers, lowercases/sorts `tags[]`, and merges duplicates by `company\|title\|location_scope`. | `records[]` | Input/unique/merged counts and canonical deduplicated `records[]` with merged `sources[]` |
| `export_csv_diff` | Compares `previous_records[]` against `current_records[]` by `job_id` (or `dedupe_key`), classifies `added`, `removed`, `changed` (with `changed_fields`), and `unchanged` roles, and emits an RFC 4180 CSV diff. | `previous_records[]`, `current_records[]` | Structured diff counts, row array, and RFC 4180 `csv` string ready for Notion, Sheets, or ATS import |

---

## How do I install and run it in VS Code?

### Option 1: Install the VSIX in VS Code (Recommended)

1. Download the latest `.vsix` package from [GitHub Releases](https://github.com/benthepythondev00/remote-jobs-mcp-vscode/releases) (or install from Visual Studio Marketplace once published as `getfeedrail.remote-jobs-mcp`).
2. Install via CLI or the Extensions view (`...` -> **Install from VSIX...**):

```bash
code --install-extension remote-jobs-mcp-0.1.0.vsix
```

3. Open **GitHub Copilot Chat** in **Agent Mode** and ask Copilot to filter remote jobs, deduplicate multi-board ATS exports, or generate a snapshot CSV diff.
4. To verify immediately without writing a prompt, run **Remote Jobs MCP: Run Sample Job Feed Check** from the Command Palette (`Ctrl+Shift+P` / `Cmd+Shift+P`).

### Option 2: Manual `.vscode/mcp.json` or Copilot CLI

To run the bundled stdio server directly in another MCP host (GitHub Copilot CLI, Cursor, Windsurf, or Claude Desktop), point to `server/mcp-server.js`:

```json
{
  "servers": {
    "remote-jobs-mcp": {
      "type": "stdio",
      "command": "node",
      "args": ["./server/mcp-server.js"]
    }
  }
}
```

### Verify locally in one command

```bash
node server/mcp-server.js --self-test
```

Verified sample output on `sample-payloads/fetch-jobs-sample.json` (`query: "engineer"`, `region: "EU"`, `min_salary_usd: 150000`):

```json
{
  "ok": true,
  "server": "remote-jobs-mcp",
  "version": "0.1.0",
  "sampleResult": {
    "source_dataset": "builtin_sample",
    "jobs_scanned": 4,
    "matches_found": 3,
    "returned_count": 3,
    "filters": {
      "query": "engineer",
      "region": "eu",
      "exact_region": false,
      "employment_type": null,
      "min_salary_usd": 150000,
      "limit": 25
    },
    "salary_stats_usd": {
      "min": 157500,
      "median": 165000,
      "max": 180000
    }
  }
}
```

---

## Configuration

| Setting | Default | Description |
| :--- | :--- | :--- |
| `remoteJobsMcp.defaultMinSalaryUsd` | `0` | Default minimum annual USD salary filter applied by `fetch_remote_jobs` when `min_salary_usd` is omitted. |
| `remoteJobsMcp.defaultRegion` | `""` | Default region or timezone filter (for example `Worldwide`, `US`, `EU`, `EMEA`) applied when `region` is omitted. |
| `remoteJobsMcp.defaultLimit` | `25` | Default maximum number of ranked remote jobs returned by `fetch_remote_jobs`. |

---

## Frequently Asked Questions

### Does this extension send job board exports or ATS data to any external server?
No. The bundled MCP server runs 100% locally over stdio with zero third-party npm dependencies and makes zero outbound network calls.

### Which VS Code and GitHub Copilot versions are supported?
The extension targets Visual Studio Code `^1.99.0` and uses the standard `mcpServerDefinitionProviders` contribution point supported by VS Code Copilot Agent Mode, GitHub Copilot CLI, and the GitHub Copilot app.

### What is included in the full Remote Jobs MCP & Automation Starter Pack?
This MIT-licensed VS Code extension ships the zero-config VS Code/Copilot MCP wrapper and Node.js stdio server. The full commercial starter pack at [getfeedrail.com/store/packs/remote-jobs-mcp-pack](https://getfeedrail.com/store/packs/remote-jobs-mcp-pack) ($39 one-time, instant ZIP download, 60-day guarantee) adds the Python 3.9+ stdlib JSON-RPC 2.0 MCP server (`mcp_server.py` + `mcp.json`), a relational Notion workspace blueprint (schemas, formulas, views), and ready-to-import test fixtures.

---

## Development & Testing

```bash
npm test
npm run self-test
npm run package
```

## License

MIT — see [LICENSE](./LICENSE).
