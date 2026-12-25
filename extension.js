"use strict";

const path = require("path");
const fs = require("fs");
const { spawn } = require("child_process");
const vscode = require("vscode");

const PROVIDER_ID = "getfeedrail.remoteJobsMcp";
const STARTER_PACK_URL = "https://getfeedrail.com/store/packs/remote-jobs-mcp-pack";

/**
 * Build the stdio server command/env so the bundled Node.js MCP server runs
 * reliably even when system `node` is not on PATH.
 */
function buildServerLaunchSpec(extensionPath, config) {
  const serverPath = path.join(extensionPath, "server", "mcp-server.js");
  const minSalaryUsd = Number(config.get("defaultMinSalaryUsd", 0));
  const region = String(config.get("defaultRegion", "") || "").trim();
  const limit = Number(config.get("defaultLimit", 25));

  const env = {
    ELECTRON_RUN_AS_NODE: "1",
    REMOTE_JOBS_DEFAULT_MIN_SALARY_USD: String(
      Number.isFinite(minSalaryUsd) && minSalaryUsd >= 0 ? Math.trunc(minSalaryUsd) : 0
    ),
    REMOTE_JOBS_DEFAULT_REGION: region,
    REMOTE_JOBS_DEFAULT_LIMIT: String(
      Number.isFinite(limit) && limit > 0 ? Math.trunc(limit) : 25
    ),
  };

  return {
    command: process.execPath || "node",
    args: [serverPath],
    env,
  };
}

/**
 * Execute a single JSON-RPC tools/call request against the bundled MCP server.
 */
function invokeServerOnce(launchSpec, rpcRequest) {
  return new Promise((resolve, reject) => {
    const child = spawn(launchSpec.command, launchSpec.args, {
      env: { ...process.env, ...launchSpec.env },
      stdio: ["pipe", "pipe", "pipe"],
    });

    let stdout = "";
    let stderr = "";
    child.stdout.setEncoding("utf8");
    child.stderr.setEncoding("utf8");

    child.stdout.on("data", (chunk) => {
      stdout += chunk;
    });
    child.stderr.on("data", (chunk) => {
      stderr += chunk;
    });
    child.on("error", reject);
    child.on("close", (code) => {
      if (code !== 0) {
        reject(new Error(`MCP server exited with code ${code}: ${stderr.trim()}`));
        return;
      }
      const lines = stdout
        .split(/\r?\n/)
        .map((line) => line.trim())
        .filter(Boolean);
      const lastLine = lines[lines.length - 1];
      if (!lastLine) {
        reject(new Error(`Empty MCP server response. stderr: ${stderr.trim()}`));
        return;
      }
      try {
        resolve(JSON.parse(lastLine));
      } catch (err) {
        reject(new Error(`Invalid JSON from MCP server: ${err.message}`));
      }
    });

    const initMsg = JSON.stringify({
      jsonrpc: "2.0",
      id: 0,
      method: "initialize",
      params: {
        protocolVersion: "2024-11-05",
        capabilities: {},
        clientInfo: { name: "remote-jobs-mcp-vscode", version: "0.1.0" },
      },
    });
    child.stdin.write(`${initMsg}\n`);
    child.stdin.write(`${JSON.stringify(rpcRequest)}\n`);
    child.stdin.end();
  });
}

function activate(context) {
  const pkgPath = path.join(context.extensionPath, "package.json");
  let version = "0.1.0";
  try {
    const pkg = JSON.parse(fs.readFileSync(pkgPath, "utf8"));
    if (pkg && typeof pkg.version === "string") {
      version = pkg.version;
    }
  } catch {
    // Keep fallback version
  }

  const didChangeEmitter = new vscode.EventEmitter();
  context.subscriptions.push(didChangeEmitter);

  if (vscode.lm && typeof vscode.lm.registerMcpServerDefinitionProvider === "function") {
    const provider = {
      onDidChangeMcpServerDefinitions: didChangeEmitter.event,
      provideMcpServerDefinitions: async () => {
        const config = vscode.workspace.getConfiguration("remoteJobsMcp");
        const spec = buildServerLaunchSpec(context.extensionPath, config);
        return [
          new vscode.McpStdioServerDefinition(
            "Remote Jobs Recruiting Ops MCP",
            spec.command,
            spec.args,
            spec.env,
            version
          ),
        ];
      },
      resolveMcpServerDefinition: async (server) => server,
    };

    context.subscriptions.push(
      vscode.lm.registerMcpServerDefinitionProvider(PROVIDER_ID, provider)
    );
  }

  context.subscriptions.push(
    vscode.workspace.onDidChangeConfiguration((event) => {
      if (event.affectsConfiguration("remoteJobsMcp")) {
        didChangeEmitter.fire();
      }
    })
  );

  context.subscriptions.push(
    vscode.commands.registerCommand("remoteJobsMcp.runSampleCheck", async () => {
      const output = vscode.window.createOutputChannel("Remote Jobs MCP");
      output.show(true);
      try {
        const samplePath = path.join(context.extensionPath, "sample-payloads", "fetch-jobs-sample.json");
        const sampleReq = JSON.parse(fs.readFileSync(samplePath, "utf8"));
        const config = vscode.workspace.getConfiguration("remoteJobsMcp");
        const spec = buildServerLaunchSpec(context.extensionPath, config);
        const response = await invokeServerOnce(spec, sampleReq);
        output.appendLine("=== Remote Jobs Recruiting Ops MCP Sample Run ===");
        output.appendLine(JSON.stringify(response, null, 2));
      } catch (err) {
        output.appendLine(`Sample check failed: ${err.message}`);
        vscode.window.showErrorMessage(`Remote Jobs MCP sample check failed: ${err.message}`);
      }
    })
  );

  context.subscriptions.push(
    vscode.commands.registerCommand("remoteJobsMcp.openStarterPack", async () => {
      await vscode.env.openExternal(vscode.Uri.parse(STARTER_PACK_URL));
    })
  );
}

function deactivate() {}

module.exports = {
  PROVIDER_ID,
  STARTER_PACK_URL,
  buildServerLaunchSpec,
  activate,
  deactivate,
};
