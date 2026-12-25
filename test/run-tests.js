"use strict";

const assert = require("assert");
const fs = require("fs");
const path = require("path");
const { spawnSync } = require("child_process");
const Module = require("module");

const rootDir = path.resolve(__dirname, "..");
const serverPath = path.join(rootDir, "server", "mcp-server.js");
const server = require(serverPath);

let passed = 0;
function test(name, fn) {
  try {
    fn();
    passed += 1;
    console.log(`PASS: ${name}`);
  } catch (err) {
    console.error(`FAIL: ${name}`);
    console.error(err);
    process.exitCode = 1;
  }
}

test("fetch_remote_jobs filters by query, region (including Worldwide), and salary", () => {
  const sample = JSON.parse(
    fs.readFileSync(path.join(rootDir, "sample-payloads", "fetch-jobs-sample.json"), "utf8")
  );
  const res = server.handleFetchRemoteJobs(sample.params.arguments);
  assert.strictEqual(res.source_dataset, "builtin_sample");
  assert.strictEqual(res.jobs_scanned, 4);
  assert.strictEqual(res.matches_found, 3);
  assert.strictEqual(res.jobs[0].job_id, "rj_101");
  assert.strictEqual(res.jobs[1].job_id, "rj_104");
  assert.strictEqual(res.jobs[2].job_id, "rj_102");
  assert.strictEqual(res.salary_stats_usd.max, 180000);
  assert.strictEqual(res.salary_stats_usd.median, 165000);
});

test("fetch_remote_jobs respects exact_region=true and employment_type", () => {
  const res = server.handleFetchRemoteJobs({
    region: "EU",
    exact_region: true,
    employment_type: "full_time",
  });
  assert.strictEqual(res.matches_found, 1);
  assert.strictEqual(res.jobs[0].job_id, "rj_102");
  assert.strictEqual(res.jobs[0].location_scope, "EU");
});

test("normalize_records merges duplicates, parses k-shorthand and hourly salaries, and normalizes tags", () => {
  const sample = JSON.parse(
    fs.readFileSync(path.join(rootDir, "sample-payloads", "normalize-sample.json"), "utf8")
  );
  const res = server.handleNormalizeRecords(sample.params.arguments);
  assert.strictEqual(res.input_count, 3);
  assert.strictEqual(res.unique_count, 2);
  assert.strictEqual(res.duplicates_merged, 1);

  const kestrel = res.records.find((r) => r.company === "Kestrel Analytics");
  assert.ok(kestrel);
  assert.strictEqual(kestrel.location_scope, "EU");
  assert.strictEqual(kestrel.employment_type, "contract");
  assert.strictEqual(kestrel.salary_min_usd, 156000);
  assert.strictEqual(kestrel.salary_max_usd, 156000);
  assert.deepStrictEqual(kestrel.tags, ["dbt", "sql"]);

  const northstar = res.records.find((r) => r.company === "Northstar Cloud");
  assert.ok(northstar);
  assert.strictEqual(northstar.duplicate_count, 1);
  assert.deepStrictEqual(northstar.sources, ["greenhouse", "remotive"]);
  assert.strictEqual(northstar.salary_min_usd, 160000);
  assert.strictEqual(northstar.salary_max_usd, 200000);
  assert.deepStrictEqual(northstar.tags, ["go", "kubernetes", "platform", "terraform"]);
});

test("export_csv_diff detects added, removed, changed, and unchanged roles with RFC 4180 CSV", () => {
  const sample = JSON.parse(
    fs.readFileSync(path.join(rootDir, "sample-payloads", "csv-diff-sample.json"), "utf8")
  );
  const res = server.handleExportCsvDiff(sample.params.arguments);
  assert.strictEqual(res.previous_count, 3);
  assert.strictEqual(res.current_count, 3);
  assert.strictEqual(res.added_count, 1);
  assert.strictEqual(res.removed_count, 1);
  assert.strictEqual(res.changed_count, 1);
  assert.strictEqual(res.unchanged_count, 1);
  assert.strictEqual(res.csv_row_count, 3);
  assert.ok(
    res.csv.startsWith(
      "change_type,job_id,company,title,location_scope,salary_min_usd,salary_max_usd,changed_fields,apply_url\r\n"
    )
  );
  assert.ok(res.csv.includes("changed,rj_102,Kestrel Analytics,Staff Data Engineer (Remote EU),EU,155000,185000,salary_min_usd|salary_max_usd"));
  assert.ok(res.csv.includes("removed,rj_103,Verve Commerce"));
  assert.ok(res.csv.includes("added,rj_104,Loomworks AI"));
});

test("stdio subprocess handles NDJSON initialize -> tools/list -> tools/call for all 3 tools", () => {
  const payloads = [
    { jsonrpc: "2.0", id: 0, method: "initialize", params: { protocolVersion: "2024-11-05" } },
    { jsonrpc: "2.0", method: "notifications/initialized" },
    { jsonrpc: "2.0", id: 10, method: "tools/list", params: {} },
    JSON.parse(fs.readFileSync(path.join(rootDir, "sample-payloads", "fetch-jobs-sample.json"), "utf8")),
    JSON.parse(fs.readFileSync(path.join(rootDir, "sample-payloads", "normalize-sample.json"), "utf8")),
    JSON.parse(fs.readFileSync(path.join(rootDir, "sample-payloads", "csv-diff-sample.json"), "utf8")),
  ];
  const input = payloads.map((p) => JSON.stringify(p)).join("\n") + "\n";
  const proc = spawnSync(process.execPath, [serverPath], {
    input,
    encoding: "utf8",
    timeout: 10000,
  });
  assert.strictEqual(proc.status, 0, proc.stderr);
  const lines = proc.stdout.trim().split(/\r?\n/).map((l) => JSON.parse(l));
  assert.strictEqual(lines.length, 5);
  assert.strictEqual(lines[0].result.serverInfo.name, "remote-jobs-mcp");
  assert.strictEqual(lines[1].result.tools.length, 3);
  assert.strictEqual(lines[2].result.structuredContent.matches_found, 3);
  assert.strictEqual(lines[3].result.structuredContent.duplicates_merged, 1);
  assert.strictEqual(lines[4].result.structuredContent.changed_count, 1);
});

test("stdio subprocess handles Content-Length framed JSON-RPC messages", () => {
  const req = JSON.stringify({ jsonrpc: "2.0", id: 99, method: "ping", params: {} });
  const framed = `Content-Length: ${Buffer.byteLength(req, "utf8")}\r\n\r\n${req}`;
  const proc = spawnSync(process.execPath, [serverPath], {
    input: framed,
    encoding: "utf8",
    timeout: 10000,
  });
  assert.strictEqual(proc.status, 0, proc.stderr);
  assert.ok(proc.stdout.startsWith("Content-Length:"));
  const body = proc.stdout.split("\r\n\r\n")[1];
  const parsed = JSON.parse(body);
  assert.strictEqual(parsed.id, 99);
  assert.deepStrictEqual(parsed.result, {});
});

test("VS Code extension activates and registers matching mcpServerDefinitionProvider", async () => {
  const pkg = JSON.parse(fs.readFileSync(path.join(rootDir, "package.json"), "utf8"));
  const declaredProviderId = pkg.contributes.mcpServerDefinitionProviders[0].id;

  const registeredProviders = [];
  const registeredCommands = [];

  class MockEventEmitter {
    constructor() {
      this.event = () => {};
    }
    fire() {}
    dispose() {}
  }

  class MockMcpStdioServerDefinition {
    constructor(label, command, args, env, version) {
      this.label = label;
      this.command = command;
      this.args = args;
      this.env = env;
      this.version = version;
    }
  }

  const mockVscode = {
    EventEmitter: MockEventEmitter,
    McpStdioServerDefinition: MockMcpStdioServerDefinition,
    lm: {
      registerMcpServerDefinitionProvider(id, provider) {
        registeredProviders.push({ id, provider });
        return { dispose() {} };
      },
    },
    workspace: {
      getConfiguration() {
        return { get: (_k, def) => def };
      },
      onDidChangeConfiguration() {
        return { dispose() {} };
      },
    },
    commands: {
      registerCommand(name, cb) {
        registeredCommands.push({ name, cb });
        return { dispose() {} };
      },
    },
    window: {
      createOutputChannel() {
        return { show() {}, appendLine() {} };
      },
      showErrorMessage() {},
    },
    env: { openExternal: async () => true },
    Uri: { parse: (u) => u },
  };

  const origLoad = Module._load;
  Module._load = function patchedLoad(request, parent, isMain) {
    if (request === "vscode") return mockVscode;
    return origLoad.apply(this, arguments);
  };

  try {
    const ext = require(path.join(rootDir, "extension.js"));
    const context = { extensionPath: rootDir, subscriptions: [] };
    ext.activate(context);

    assert.strictEqual(registeredProviders.length, 1);
    assert.strictEqual(registeredProviders[0].id, declaredProviderId);
    assert.strictEqual(registeredCommands.length, 2);

    const defs = await registeredProviders[0].provider.provideMcpServerDefinitions();
    assert.strictEqual(defs.length, 1);
    assert.strictEqual(defs[0].env.ELECTRON_RUN_AS_NODE, "1");
    assert.ok(defs[0].args[0].endsWith(path.join("server", "mcp-server.js")));
    assert.strictEqual(defs[0].version, pkg.version);
  } finally {
    Module._load = origLoad;
  }
});

setImmediate(() => {
  if (process.exitCode && process.exitCode !== 0) {
    console.error(`Tests failed after ${passed} passing checks.`);
  } else {
    console.log(`All ${passed} tests passed.`);
  }
});
