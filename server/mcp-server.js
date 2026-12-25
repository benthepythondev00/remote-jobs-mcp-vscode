#!/usr/bin/env node
"use strict";

/**
 * Remote Jobs Recruiting Ops MCP Server (stdio, JSON-RPC 2.0)
 *
 * Zero external dependencies. Runs locally inside VS Code / GitHub Copilot
 * Agent Mode, Copilot CLI, or any MCP-compatible client.
 *
 * Full starter pack (Python MCP server + Notion workspace blueprint + fixtures):
 * https://getfeedrail.com/store/packs/remote-jobs-mcp-pack
 */

const SERVER_NAME = "remote-jobs-mcp";
const SERVER_VERSION = "0.1.0";
const PROTOCOL_VERSION = "2024-11-05";

const DEFAULT_MIN_SALARY_USD = Math.max(
  0,
  Number.parseInt(process.env.REMOTE_JOBS_DEFAULT_MIN_SALARY_USD || "0", 10) || 0
);
const DEFAULT_REGION = String(process.env.REMOTE_JOBS_DEFAULT_REGION || "").trim();
const DEFAULT_LIMIT = Math.max(
  1,
  Number.parseInt(process.env.REMOTE_JOBS_DEFAULT_LIMIT || "25", 10) || 25
);

const BUILTIN_SAMPLE_JOBS = [
  {
    job_id: "rj_101",
    company: "Northstar Cloud",
    title: "Senior Platform Engineer",
    location_scope: "Worldwide",
    timezone: "UTC-5..UTC+2",
    employment_type: "full_time",
    salary_min_usd: 165000,
    salary_max_usd: 195000,
    tags: ["kubernetes", "go", "terraform", "platform"],
    source: "greenhouse",
    posted_at: "2026-12-20",
    apply_url: "https://boards.example.com/northstar/rj_101",
  },
  {
    job_id: "rj_102",
    company: "Kestrel Analytics",
    title: "Staff Data Engineer (Remote EU)",
    location_scope: "EU",
    timezone: "CET",
    employment_type: "full_time",
    salary_min_usd: 145000,
    salary_max_usd: 170000,
    tags: ["python", "dbt", "snowflake", "data"],
    source: "ashby",
    posted_at: "2026-12-21",
    apply_url: "https://jobs.example.com/kestrel/rj_102",
  },
  {
    job_id: "rj_103",
    company: "Verve Commerce",
    title: "Lead Recruiting Operations Analyst",
    location_scope: "US",
    timezone: "EST",
    employment_type: "full_time",
    salary_min_usd: 120000,
    salary_max_usd: 140000,
    tags: ["recruiting-ops", "greenhouse", "sql", "analytics"],
    source: "lever",
    posted_at: "2026-12-22",
    apply_url: "https://jobs.example.com/verve/rj_103",
  },
  {
    job_id: "rj_104",
    company: "Loomworks AI",
    title: "Founding Full-Stack TypeScript Engineer",
    location_scope: "Worldwide",
    timezone: "Async",
    employment_type: "contract",
    salary_min_usd: 150000,
    salary_max_usd: 180000,
    tags: ["typescript", "react", "node", "mcp"],
    source: "remotive",
    posted_at: "2026-12-23",
    apply_url: "https://jobs.example.com/loomworks/rj_104",
  },
];

const TOOLS = [
  {
    name: "fetch_remote_jobs",
    description:
      "Filter and rank remote job postings by keyword query, region/timezone, employment type, and minimum USD salary. Uses caller-supplied jobs[] or a built-in deterministic Recruiting Ops benchmark set when jobs is omitted.",
    inputSchema: {
      type: "object",
      properties: {
        jobs: {
          type: "array",
          description:
            "Optional array of remote job records to query. When omitted, runs against the built-in 4-role Recruiting Ops sample dataset.",
          items: {
            type: "object",
            properties: {
              job_id: { type: "string" },
              company: { type: "string" },
              title: { type: "string" },
              location_scope: { type: "string" },
              timezone: { type: "string" },
              employment_type: { type: "string" },
              salary_min_usd: { type: "integer" },
              salary_max_usd: { type: "integer" },
              tags: { type: "array", items: { type: "string" } },
              source: { type: "string" },
              posted_at: { type: "string" },
              apply_url: { type: "string" },
            },
          },
        },
        query: {
          type: "string",
          description: "Case-insensitive keyword filter matched across title, company, and tags.",
        },
        region: {
          type: "string",
          description:
            "Region or timezone filter (e.g. Worldwide, US, EU, EMEA, CET, EST). Worldwide roles match any region unless exact_region is true.",
        },
        exact_region: {
          type: "boolean",
          default: false,
          description: "If true, exclude Worldwide roles when filtering for a specific region.",
        },
        employment_type: {
          type: "string",
          description: "Optional employment type filter (full_time, contract, part_time).",
        },
        min_salary_usd: {
          type: "integer",
          default: 0,
          description: "Minimum annual USD salary (matched against salary_max_usd or salary_min_usd).",
        },
        limit: {
          type: "integer",
          default: 25,
          description: "Maximum number of ranked jobs to return.",
        },
      },
    },
  },
  {
    name: "normalize_records",
    description:
      "Normalize raw multi-board remote job postings (Greenhouse, Lever, Ashby, Remotive, etc.) into a canonical schema, parse mixed salary formats into annual USD integers, and deduplicate by company + title + location scope.",
    inputSchema: {
      type: "object",
      properties: {
        records: {
          type: "array",
          description: "Raw remote job records from one or more job boards or ATS exports.",
          items: {
            type: "object",
            properties: {
              job_id: { type: "string" },
              id: { type: "string" },
              company: { type: "string" },
              company_name: { type: "string" },
              title: { type: "string" },
              role: { type: "string" },
              location: { type: "string" },
              location_scope: { type: "string" },
              salary: { type: "string" },
              salary_min_usd: { type: ["integer", "number", "string"] },
              salary_max_usd: { type: ["integer", "number", "string"] },
              employment_type: { type: "string" },
              tags: { type: ["array", "string"] },
              source: { type: "string" },
              apply_url: { type: "string" },
              url: { type: "string" },
            },
          },
        },
      },
      required: ["records"],
    },
  },
  {
    name: "export_csv_diff",
    description:
      "Compare previous_records[] and current_records[] job snapshots by job_id (or dedupe_key), classify added, removed, changed, and unchanged roles, and emit an RFC 4180 CSV diff ready for Notion, Sheets, or ATS import.",
    inputSchema: {
      type: "object",
      properties: {
        previous_records: {
          type: "array",
          description: "Baseline snapshot of remote job records.",
          items: { type: "object" },
        },
        current_records: {
          type: "array",
          description: "New snapshot of remote job records to compare against baseline.",
          items: { type: "object" },
        },
        include_unchanged: {
          type: "boolean",
          default: false,
          description: "Whether to include unchanged rows in the exported CSV.",
        },
      },
      required: ["previous_records", "current_records"],
    },
  },
];

function toInt(val, fallback = 0) {
  if (typeof val === "number" && Number.isFinite(val)) {
    return Math.trunc(val);
  }
  if (typeof val === "string") {
    const cleaned = val.trim().replace(/[$,_\s]/g, "").toLowerCase();
    if (!cleaned) return fallback;
    const kMatch = cleaned.match(/^(\d+(?:\.\d+)?)k$/);
    if (kMatch) {
      return Math.round(Number.parseFloat(kMatch[1]) * 1000);
    }
    const num = Number.parseFloat(cleaned);
    if (Number.isFinite(num)) {
      return Math.round(num);
    }
  }
  return fallback;
}

function cleanWhitespace(str) {
  return String(str || "")
    .replace(/\s+/g, " ")
    .trim();
}

function normalizeLocationScope(raw) {
  const text = cleanWhitespace(raw).toLowerCase();
  if (!text || /\b(worldwide|global|anywhere|remote\s*-\s*global|async)\b/.test(text)) {
    return "Worldwide";
  }
  if (/\b(us|usa|united states|north america|est|pst|cst|mst|us only)\b/.test(text)) {
    return "US";
  }
  if (/\b(eu|europe|european union|cet|cest|dach|germany|uk|united kingdom)\b/.test(text)) {
    return "EU";
  }
  if (/\b(emea)\b/.test(text)) {
    return "EMEA";
  }
  if (/\b(apac|asia|australia|singapore)\b/.test(text)) {
    return "APAC";
  }
  if (/\b(americas|latam|canada)\b/.test(text)) {
    return "Americas";
  }
  return cleanWhitespace(raw);
}

function normalizeEmploymentType(raw) {
  const text = cleanWhitespace(raw).toLowerCase().replace(/[\s-]+/g, "_");
  if (!text || text === "fulltime" || text === "full_time" || text === "permanent" || text === "fte") {
    return "full_time";
  }
  if (text.includes("contract") || text.includes("freelance") || text === "b2b") {
    return "contract";
  }
  if (text.includes("part")) {
    return "part_time";
  }
  return text;
}

function parseSalaryBand(rec) {
  let minVal = toInt(rec.salary_min_usd, 0);
  let maxVal = toInt(rec.salary_max_usd, 0);

  if (minVal === 0 && maxVal === 0 && typeof rec.salary === "string" && rec.salary.trim()) {
    const raw = rec.salary.toLowerCase();
    const isHourly = /\/hr|per\s*hour|\bhr\b|\bhour\b/.test(raw);
    const isMonthly = /\/mo|per\s*month|\bmonth\b/.test(raw);
    const matches = raw.match(/\$?\s*\d+(?:,\d{3})*(?:\.\d+)?\s*k?/g) || [];
    const nums = matches
      .map((m) => toInt(m, 0))
      .filter((n) => n > 0)
      .map((n) => {
        if (isHourly && n < 1000) return n * 2080;
        if (isMonthly && n < 40000) return n * 12;
        return n;
      });
    if (nums.length >= 2) {
      minVal = Math.min(nums[0], nums[1]);
      maxVal = Math.max(nums[0], nums[1]);
    } else if (nums.length === 1) {
      minVal = nums[0];
      maxVal = nums[0];
    }
  }

  if (minVal > 0 && maxVal === 0) maxVal = minVal;
  if (maxVal > 0 && minVal === 0) minVal = maxVal;
  if (minVal > maxVal) {
    const tmp = minVal;
    minVal = maxVal;
    maxVal = tmp;
  }
  return { salary_min_usd: minVal, salary_max_usd: maxVal };
}

function normalizeTags(rawTags) {
  let arr = [];
  if (Array.isArray(rawTags)) {
    arr = rawTags;
  } else if (typeof rawTags === "string") {
    arr = rawTags.split(/[,;|]/);
  }
  const seen = new Set();
  const out = [];
  for (const item of arr) {
    const tag = cleanWhitespace(item).toLowerCase();
    if (tag && !seen.has(tag)) {
      seen.add(tag);
      out.push(tag);
    }
  }
  return out.sort();
}

function buildDedupeKey(company, title, locationScope) {
  const norm = (s) =>
    cleanWhitespace(s)
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-+|-+$/g, "");
  return `${norm(company)}|${norm(title)}|${norm(locationScope)}`;
}

function escapeCsvCell(val) {
  const str = val === null || val === undefined ? "" : String(val);
  if (/[",\r\n]/.test(str)) {
    return `"${str.replace(/"/g, '""')}"`;
  }
  return str;
}

function toCsv(rows) {
  if (!Array.isArray(rows) || rows.length === 0) {
    return "";
  }
  const headers = Object.keys(rows[0]);
  const lines = [headers.map(escapeCsvCell).join(",")];
  for (const row of rows) {
    lines.push(headers.map((h) => escapeCsvCell(row[h])).join(","));
  }
  return lines.join("\r\n");
}

function median(sortedNums) {
  if (sortedNums.length === 0) return 0;
  const mid = Math.floor(sortedNums.length / 2);
  if (sortedNums.length % 2 === 1) return sortedNums[mid];
  return Math.round((sortedNums[mid - 1] + sortedNums[mid]) / 2);
}

function handleFetchRemoteJobs(args) {
  const safeArgs = args || {};
  const usingBuiltin = !Array.isArray(safeArgs.jobs) || safeArgs.jobs.length === 0;
  const sourceJobs = usingBuiltin ? BUILTIN_SAMPLE_JOBS : safeArgs.jobs;

  const query = cleanWhitespace(safeArgs.query || "").toLowerCase();
  const region = cleanWhitespace(
    safeArgs.region !== undefined ? safeArgs.region : DEFAULT_REGION
  ).toLowerCase();
  const exactRegion = Boolean(safeArgs.exact_region);
  const empType = cleanWhitespace(safeArgs.employment_type || "").toLowerCase();
  const minSalary = Math.max(
    0,
    safeArgs.min_salary_usd !== undefined
      ? toInt(safeArgs.min_salary_usd, DEFAULT_MIN_SALARY_USD)
      : DEFAULT_MIN_SALARY_USD
  );
  const limit = Math.max(
    1,
    Math.min(
      500,
      safeArgs.limit !== undefined ? toInt(safeArgs.limit, DEFAULT_LIMIT) : DEFAULT_LIMIT
    )
  );

  const matched = [];
  for (let i = 0; i < sourceJobs.length; i += 1) {
    const raw = sourceJobs[i] || {};
    const band = parseSalaryBand(raw);
    const locationScope = normalizeLocationScope(raw.location_scope || raw.location);
    const employmentType = normalizeEmploymentType(raw.employment_type);
    const tags = normalizeTags(raw.tags);
    const title = cleanWhitespace(raw.title || raw.role);
    const company = cleanWhitespace(raw.company || raw.company_name);
    const timezone = cleanWhitespace(raw.timezone || "");
    const jobId = cleanWhitespace(raw.job_id || raw.id || `job_${i + 1}`);

    if (query) {
      const haystack = `${title} ${company} ${tags.join(" ")}`.toLowerCase();
      if (!haystack.includes(query)) continue;
    }

    if (region) {
      const locLower = locationScope.toLowerCase();
      const tzLower = timezone.toLowerCase();
      const isWorldwide = locLower === "worldwide";
      const directMatch = locLower.includes(region) || tzLower.includes(region);
      if (!directMatch && (exactRegion || !isWorldwide)) continue;
    }

    if (empType && employmentType !== normalizeEmploymentType(empType)) {
      continue;
    }

    if (minSalary > 0 && band.salary_max_usd < minSalary) {
      continue;
    }

    matched.push({
      job_id: jobId,
      company,
      title,
      location_scope: locationScope,
      timezone: timezone || "Unspecified",
      employment_type: employmentType,
      salary_min_usd: band.salary_min_usd,
      salary_max_usd: band.salary_max_usd,
      tags,
      source: cleanWhitespace(raw.source || "unknown").toLowerCase(),
      posted_at: cleanWhitespace(raw.posted_at || ""),
      apply_url: cleanWhitespace(raw.apply_url || raw.url || ""),
    });
  }

  matched.sort((a, b) => {
    if (b.salary_max_usd !== a.salary_max_usd) return b.salary_max_usd - a.salary_max_usd;
    if (b.salary_min_usd !== a.salary_min_usd) return b.salary_min_usd - a.salary_min_usd;
    return a.job_id.localeCompare(b.job_id);
  });

  const sliced = matched.slice(0, limit);
  const salaryMidpoints = sliced
    .filter((j) => j.salary_max_usd > 0)
    .map((j) => Math.round((j.salary_min_usd + j.salary_max_usd) / 2))
    .sort((a, b) => a - b);

  return {
    source_dataset: usingBuiltin ? "builtin_sample" : "caller_supplied",
    jobs_scanned: sourceJobs.length,
    matches_found: matched.length,
    returned_count: sliced.length,
    filters: {
      query: query || null,
      region: region || null,
      exact_region: exactRegion,
      employment_type: empType || null,
      min_salary_usd: minSalary,
      limit,
    },
    salary_stats_usd: {
      min: salaryMidpoints.length ? salaryMidpoints[0] : 0,
      median: median(salaryMidpoints),
      max: salaryMidpoints.length ? salaryMidpoints[salaryMidpoints.length - 1] : 0,
    },
    jobs: sliced,
  };
}

function handleNormalizeRecords(args) {
  const records = Array.isArray(args && args.records) ? args.records : [];
  const byKey = new Map();
  let duplicatesMerged = 0;

  for (let i = 0; i < records.length; i += 1) {
    const raw = records[i] || {};
    const company = cleanWhitespace(raw.company || raw.company_name || "Unknown Company");
    const title = cleanWhitespace(raw.title || raw.role || "Untitled Role");
    const locationScope = normalizeLocationScope(raw.location_scope || raw.location);
    const employmentType = normalizeEmploymentType(raw.employment_type);
    const band = parseSalaryBand(raw);
    const tags = normalizeTags(raw.tags);
    const source = cleanWhitespace(raw.source || "unknown").toLowerCase();
    const jobId = cleanWhitespace(raw.job_id || raw.id || `norm_${i + 1}`);
    const applyUrl = cleanWhitespace(raw.apply_url || raw.url || "");
    const dedupeKey = buildDedupeKey(company, title, locationScope);

    if (byKey.has(dedupeKey)) {
      duplicatesMerged += 1;
      const existing = byKey.get(dedupeKey);
      if (source && !existing.sources.includes(source)) {
        existing.sources.push(source);
        existing.sources.sort();
      }
      existing.duplicate_count += 1;
      existing.tags = normalizeTags([...existing.tags, ...tags]);
      if (band.salary_min_usd > 0 && (existing.salary_min_usd === 0 || band.salary_min_usd < existing.salary_min_usd)) {
        existing.salary_min_usd = band.salary_min_usd;
      }
      if (band.salary_max_usd > existing.salary_max_usd) {
        existing.salary_max_usd = band.salary_max_usd;
      }
      if (!existing.apply_url && applyUrl) {
        existing.apply_url = applyUrl;
      }
    } else {
      byKey.set(dedupeKey, {
        job_id: jobId,
        dedupe_key: dedupeKey,
        company,
        title,
        location_scope: locationScope,
        employment_type: employmentType,
        salary_min_usd: band.salary_min_usd,
        salary_max_usd: band.salary_max_usd,
        tags,
        sources: [source],
        duplicate_count: 0,
        apply_url: applyUrl,
      });
    }
  }

  const normalized = Array.from(byKey.values()).sort((a, b) =>
    a.dedupe_key.localeCompare(b.dedupe_key)
  );

  return {
    input_count: records.length,
    unique_count: normalized.length,
    duplicates_merged: duplicatesMerged,
    records: normalized,
  };
}

function canonicalRecordForDiff(raw, index) {
  const company = cleanWhitespace(raw.company || raw.company_name || "");
  const title = cleanWhitespace(raw.title || raw.role || "");
  const locationScope = normalizeLocationScope(raw.location_scope || raw.location);
  const band = parseSalaryBand(raw);
  const jobId = cleanWhitespace(raw.job_id || raw.id || "");
  const key = jobId || cleanWhitespace(raw.dedupe_key || "") || buildDedupeKey(company, title, locationScope) || `row_${index}`;
  return {
    key,
    job_id: jobId || key,
    company,
    title,
    location_scope: locationScope,
    salary_min_usd: band.salary_min_usd,
    salary_max_usd: band.salary_max_usd,
    apply_url: cleanWhitespace(raw.apply_url || raw.url || ""),
  };
}

function handleExportCsvDiff(args) {
  const prevRaw = Array.isArray(args && args.previous_records) ? args.previous_records : [];
  const currRaw = Array.isArray(args && args.current_records) ? args.current_records : [];
  const includeUnchanged = Boolean(args && args.include_unchanged);

  const prevMap = new Map();
  prevRaw.forEach((r, idx) => {
    const rec = canonicalRecordForDiff(r || {}, idx);
    prevMap.set(rec.key, rec);
  });

  const currMap = new Map();
  currRaw.forEach((r, idx) => {
    const rec = canonicalRecordForDiff(r || {}, idx);
    currMap.set(rec.key, rec);
  });

  const allKeys = Array.from(new Set([...prevMap.keys(), ...currMap.keys()])).sort();
  const counts = { added: 0, removed: 0, changed: 0, unchanged: 0 };
  const diffRows = [];

  const comparedFields = ["company", "title", "location_scope", "salary_min_usd", "salary_max_usd"];

  for (const key of allKeys) {
    const prev = prevMap.get(key);
    const curr = currMap.get(key);

    if (!prev && curr) {
      counts.added += 1;
      diffRows.push({
        change_type: "added",
        job_id: curr.job_id,
        company: curr.company,
        title: curr.title,
        location_scope: curr.location_scope,
        salary_min_usd: curr.salary_min_usd,
        salary_max_usd: curr.salary_max_usd,
        changed_fields: "",
        apply_url: curr.apply_url,
      });
    } else if (prev && !curr) {
      counts.removed += 1;
      diffRows.push({
        change_type: "removed",
        job_id: prev.job_id,
        company: prev.company,
        title: prev.title,
        location_scope: prev.location_scope,
        salary_min_usd: prev.salary_min_usd,
        salary_max_usd: prev.salary_max_usd,
        changed_fields: "",
        apply_url: prev.apply_url,
      });
    } else if (prev && curr) {
      const changedFields = comparedFields.filter((f) => prev[f] !== curr[f]);
      if (changedFields.length > 0) {
        counts.changed += 1;
        diffRows.push({
          change_type: "changed",
          job_id: curr.job_id,
          company: curr.company,
          title: curr.title,
          location_scope: curr.location_scope,
          salary_min_usd: curr.salary_min_usd,
          salary_max_usd: curr.salary_max_usd,
          changed_fields: changedFields.join("|"),
          apply_url: curr.apply_url,
        });
      } else {
        counts.unchanged += 1;
        if (includeUnchanged) {
          diffRows.push({
            change_type: "unchanged",
            job_id: curr.job_id,
            company: curr.company,
            title: curr.title,
            location_scope: curr.location_scope,
            salary_min_usd: curr.salary_min_usd,
            salary_max_usd: curr.salary_max_usd,
            changed_fields: "",
            apply_url: curr.apply_url,
          });
        }
      }
    }
  }

  return {
    previous_count: prevMap.size,
    current_count: currMap.size,
    added_count: counts.added,
    removed_count: counts.removed,
    changed_count: counts.changed,
    unchanged_count: counts.unchanged,
    csv_row_count: diffRows.length,
    rows: diffRows,
    csv: toCsv(diffRows),
  };
}

function dispatchTool(name, args) {
  switch (name) {
    case "fetch_remote_jobs":
      return handleFetchRemoteJobs(args);
    case "normalize_records":
      return handleNormalizeRecords(args);
    case "export_csv_diff":
      return handleExportCsvDiff(args);
    default:
      return null;
  }
}

function handleRpcMessage(msg) {
  if (!msg || typeof msg !== "object") {
    return {
      jsonrpc: "2.0",
      id: null,
      error: { code: -32600, message: "Invalid Request" },
    };
  }

  const hasId = Object.prototype.hasOwnProperty.call(msg, "id") && msg.id !== undefined;
  const id = hasId ? msg.id : null;
  const method = msg.method;

  if (method === "notifications/initialized" || method === "notifications/cancelled") {
    return null;
  }

  if (method === "initialize") {
    return {
      jsonrpc: "2.0",
      id,
      result: {
        protocolVersion: PROTOCOL_VERSION,
        capabilities: { tools: {} },
        serverInfo: {
          name: SERVER_NAME,
          version: SERVER_VERSION,
        },
      },
    };
  }

  if (method === "ping") {
    return {
      jsonrpc: "2.0",
      id,
      result: {},
    };
  }

  if (method === "tools/list") {
    return {
      jsonrpc: "2.0",
      id,
      result: { tools: TOOLS },
    };
  }

  if (method === "tools/call") {
    const params = msg.params || {};
    const toolName = String(params.name || "");
    const toolArgs = params.arguments || {};
    const result = dispatchTool(toolName, toolArgs);
    if (result === null) {
      return {
        jsonrpc: "2.0",
        id,
        error: { code: -32601, message: `Unknown tool: ${toolName}` },
      };
    }
    return {
      jsonrpc: "2.0",
      id,
      result: {
        content: [{ type: "text", text: JSON.stringify(result, null, 2) }],
        structuredContent: result,
        isError: false,
      },
    };
  }

  if (!hasId) {
    return null;
  }

  return {
    jsonrpc: "2.0",
    id,
    error: { code: -32601, message: `Method not found: ${String(method || "")}` },
  };
}

function startStdioServer() {
  let buffer = Buffer.alloc(0);

  function writeResponse(resp, framed) {
    if (!resp) return;
    const body = JSON.stringify(resp);
    if (framed) {
      const byteLen = Buffer.byteLength(body, "utf8");
      process.stdout.write(`Content-Length: ${byteLen}\r\n\r\n${body}`);
    } else {
      process.stdout.write(`${body}\n`);
    }
  }

  function processBuffer() {
    while (buffer.length > 0) {
      const textStart = buffer.slice(0, Math.min(buffer.length, 32)).toString("utf8");
      if (/^Content-Length:/i.test(textStart)) {
        const headerEnd = buffer.indexOf("\r\n\r\n");
        if (headerEnd === -1) return;
        const headerText = buffer.slice(0, headerEnd).toString("utf8");
        const match = headerText.match(/Content-Length:\s*(\d+)/i);
        if (!match) {
          buffer = buffer.slice(headerEnd + 4);
          continue;
        }
        const contentLen = Number.parseInt(match[1], 10);
        const totalLen = headerEnd + 4 + contentLen;
        if (buffer.length < totalLen) return;
        const jsonBuf = buffer.slice(headerEnd + 4, totalLen);
        buffer = buffer.slice(totalLen);
        try {
          const msg = JSON.parse(jsonBuf.toString("utf8"));
          writeResponse(handleRpcMessage(msg), true);
        } catch (err) {
          writeResponse(
            { jsonrpc: "2.0", id: null, error: { code: -32700, message: `Parse error: ${err.message}` } },
            true
          );
        }
        continue;
      }

      const nlIndex = buffer.indexOf("\n");
      if (nlIndex === -1) return;
      const line = buffer.slice(0, nlIndex).toString("utf8").trim();
      buffer = buffer.slice(nlIndex + 1);
      if (!line) continue;
      try {
        const msg = JSON.parse(line);
        writeResponse(handleRpcMessage(msg), false);
      } catch (err) {
        writeResponse(
          { jsonrpc: "2.0", id: null, error: { code: -32700, message: `Parse error: ${err.message}` } },
          false
        );
      }
    }
  }

  process.stdin.on("data", (chunk) => {
    buffer = Buffer.concat([buffer, Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk, "utf8")]);
    processBuffer();
  });

  process.stdin.on("end", () => {
    if (buffer.length > 0) {
      const trailing = buffer.toString("utf8").trim();
      if (trailing) {
        try {
          const msg = JSON.parse(trailing);
          writeResponse(handleRpcMessage(msg), false);
        } catch {
          // Ignore incomplete trailing bytes on EOF
        }
      }
    }
  });
}

function runSelfTest() {
  const out = handleFetchRemoteJobs({
    query: "engineer",
    region: "EU",
    min_salary_usd: 150000,
  });
  if (out.matches_found !== 3 || out.jobs[0].job_id !== "rj_101" || out.salary_stats_usd.max !== 180000) {
    console.error("Self-test failed:", JSON.stringify(out));
    process.exit(1);
  }
  console.log(
    JSON.stringify({ ok: true, server: SERVER_NAME, version: SERVER_VERSION, sampleResult: out }, null, 2)
  );
}

if (require.main === module) {
  if (process.argv.includes("--self-test")) {
    runSelfTest();
  } else {
    startStdioServer();
  }
}

module.exports = {
  SERVER_NAME,
  SERVER_VERSION,
  TOOLS,
  BUILTIN_SAMPLE_JOBS,
  handleFetchRemoteJobs,
  handleNormalizeRecords,
  handleExportCsvDiff,
  handleRpcMessage,
};
