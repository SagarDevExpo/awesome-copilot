#!/usr/bin/env node
/**
 * Plugin Validation Framework for Awesome Copilot
 *
 * Validates plugin definitions against schemas, checks dependencies,
 * verifies compatibility matrices, and generates reports.
 *
 * Usage:
 *   node eng/test-plugins.mjs [options]
 *
 * Options:
 *   --plugins-dir <dir>   Directory containing plugin YAML files (default: plugins/)
 *   --format <fmt>        Output format: json | text (default: text)
 *   --strict              Treat warnings as errors
 *   --output <file>       Write report to file instead of stdout
 */

import { readFileSync, readdirSync, writeFileSync, existsSync, statSync } from "fs";
import { join, basename, extname, resolve } from "path";

// ── Schema Definitions ──────────────────────────────────────────────────────

const REQUIRED_PLUGIN_FIELDS = ["name", "description", "version"];
const OPTIONAL_PLUGIN_FIELDS = [
  "author",
  "license",
  "homepage",
  "repository",
  "keywords",
  "dependencies",
  "engines",
  "categories",
  "icon",
  "main",
  "contributes",
];
const VALID_LICENSES = [
  "MIT",
  "Apache-2.0",
  "GPL-3.0",
  "BSD-2-Clause",
  "BSD-3-Clause",
  "ISC",
  "MPL-2.0",
  "UNLICENSED",
];
const SEMVER_RE = /^\d+\.\d+\.\d+(-[\w.]+)?$/;
const URL_RE = /^https?:\/\/.+/;

// ── Issue Tracking ──────────────────────────────────────────────────────────

class Issue {
  constructor(severity, file, message, field = null) {
    this.severity = severity; // "error" | "warning" | "info"
    this.file = file;
    this.message = message;
    this.field = field;
  }
}

// ── Minimal YAML Front-Matter Parser ────────────────────────────────────────

function parseSimpleYaml(content) {
  const result = {};
  const lines = content.split("\n");
  let currentKey = null;
  let listBuffer = [];

  for (const raw of lines) {
    const line = raw.trimEnd();
    if (!line || line.startsWith("#")) continue;

    const listMatch = line.match(/^\s+-\s+(.+)/);
    if (listMatch && currentKey) {
      listBuffer.push(listMatch[1].trim());
      result[currentKey] = [...listBuffer];
      continue;
    }

    if (listBuffer.length > 0) {
      listBuffer = [];
    }

    const kvMatch = line.match(/^(\w[\w-]*):\s*(.*)/);
    if (kvMatch) {
      currentKey = kvMatch[1];
      const value = kvMatch[2].trim();
      if (value) {
        result[currentKey] = value.replace(/^["']|["']$/g, "");
      } else {
        result[currentKey] = null;
        listBuffer = [];
      }
    }
  }
  return result;
}

// ── Validators ──────────────────────────────────────────────────────────────

function validateSchema(plugin, filename) {
  const issues = [];

  for (const field of REQUIRED_PLUGIN_FIELDS) {
    if (!plugin[field] || String(plugin[field]).trim() === "") {
      issues.push(
        new Issue("error", filename, `Missing required field: ${field}`, field)
      );
    }
  }

  // Check for unknown fields
  const allKnown = new Set([...REQUIRED_PLUGIN_FIELDS, ...OPTIONAL_PLUGIN_FIELDS]);
  for (const key of Object.keys(plugin)) {
    if (!allKnown.has(key)) {
      issues.push(
        new Issue("warning", filename, `Unknown field: ${key}`, key)
      );
    }
  }

  // Validate version format
  if (plugin.version && !SEMVER_RE.test(plugin.version)) {
    issues.push(
      new Issue(
        "error",
        filename,
        `Invalid version format: "${plugin.version}" (expected semver)`,
        "version"
      )
    );
  }

  // Validate license
  if (plugin.license && !VALID_LICENSES.includes(plugin.license)) {
    issues.push(
      new Issue(
        "warning",
        filename,
        `Non-standard license: "${plugin.license}"`,
        "license"
      )
    );
  }

  // Validate URLs
  for (const urlField of ["homepage", "repository"]) {
    if (plugin[urlField] && !URL_RE.test(plugin[urlField])) {
      issues.push(
        new Issue(
          "error",
          filename,
          `Invalid URL in ${urlField}: "${plugin[urlField]}"`,
          urlField
        )
      );
    }
  }

  // Validate description length
  if (plugin.description && plugin.description.length < 10) {
    issues.push(
      new Issue(
        "warning",
        filename,
        "Description is very short (< 10 chars)",
        "description"
      )
    );
  }

  return issues;
}

function checkDependencies(plugin, filename, allPluginNames) {
  const issues = [];
  if (!plugin.dependencies) return issues;

  const deps = Array.isArray(plugin.dependencies)
    ? plugin.dependencies
    : String(plugin.dependencies).split(",").map((s) => s.trim());

  for (const dep of deps) {
    const depName = dep.split("@")[0].trim();
    if (depName && !allPluginNames.has(depName)) {
      issues.push(
        new Issue(
          "warning",
          filename,
          `Dependency "${depName}" not found among known plugins`,
          "dependencies"
        )
      );
    }
  }

  return issues;
}

function checkCompatibility(plugin, filename) {
  const issues = [];

  if (plugin.engines) {
    const engines = String(plugin.engines);
    if (!engines.includes("copilot") && !engines.includes("vscode")) {
      issues.push(
        new Issue(
          "info",
          filename,
          "No engine compatibility specified for copilot or vscode",
          "engines"
        )
      );
    }
  }

  if (!plugin.categories) {
    issues.push(
      new Issue("info", filename, "No categories specified", "categories")
    );
  }

  return issues;
}

// ── Report Generation ───────────────────────────────────────────────────────

function generateTextReport(results) {
  const lines = [];
  lines.push("╔══════════════════════════════════════════════════════════╗");
  lines.push("║           Plugin Validation Report                      ║");
  lines.push("╚══════════════════════════════════════════════════════════╝");
  lines.push("");

  let totalErrors = 0;
  let totalWarnings = 0;
  let totalInfo = 0;

  for (const result of results) {
    const { file, issues } = result;
    const errors = issues.filter((i) => i.severity === "error").length;
    const warnings = issues.filter((i) => i.severity === "warning").length;
    const infos = issues.filter((i) => i.severity === "info").length;
    totalErrors += errors;
    totalWarnings += warnings;
    totalInfo += infos;

    const status = errors > 0 ? "FAIL" : warnings > 0 ? "WARN" : "PASS";
    lines.push(`[${status}] ${file}`);

    for (const issue of issues) {
      const icon =
        issue.severity === "error"
          ? "✗"
          : issue.severity === "warning"
          ? "⚠"
          : "ℹ";
      const fieldStr = issue.field ? ` (${issue.field})` : "";
      lines.push(`  ${icon} [${issue.severity.toUpperCase()}]${fieldStr}: ${issue.message}`);
    }

    if (issues.length === 0) {
      lines.push("  ✓ All checks passed");
    }
    lines.push("");
  }

  lines.push("─".repeat(58));
  lines.push(
    `Summary: ${results.length} plugins checked | ${totalErrors} errors | ${totalWarnings} warnings | ${totalInfo} info`
  );

  return lines.join("\n");
}

function generateJsonReport(results) {
  const summary = {
    totalPlugins: results.length,
    totalErrors: 0,
    totalWarnings: 0,
    totalInfo: 0,
    results: [],
  };

  for (const result of results) {
    const errors = result.issues.filter((i) => i.severity === "error").length;
    const warnings = result.issues.filter((i) => i.severity === "warning").length;
    const infos = result.issues.filter((i) => i.severity === "info").length;
    summary.totalErrors += errors;
    summary.totalWarnings += warnings;
    summary.totalInfo += infos;
    summary.results.push({
      file: result.file,
      status: errors > 0 ? "fail" : "pass",
      errors,
      warnings,
      infos,
      issues: result.issues.map((i) => ({
        severity: i.severity,
        field: i.field,
        message: i.message,
      })),
    });
  }

  return JSON.stringify(summary, null, 2);
}

// ── File Discovery ──────────────────────────────────────────────────────────

function findPluginFiles(dir) {
  const files = [];
  if (!existsSync(dir)) return files;

  const entries = readdirSync(dir);
  for (const entry of entries) {
    const full = join(dir, entry);
    const stat = statSync(full);
    if (stat.isDirectory()) {
      // Look for plugin definition files inside subdirectories
      const candidates = ["plugin.yml", "plugin.yaml", "package.json", "manifest.yml"];
      for (const candidate of candidates) {
        const candidatePath = join(full, candidate);
        if (existsSync(candidatePath)) {
          files.push(candidatePath);
          break;
        }
      }
    } else if (/\.(ya?ml|json)$/i.test(entry)) {
      files.push(full);
    }
  }
  return files;
}

// ── CLI ─────────────────────────────────────────────────────────────────────

function parseArgs(argv) {
  const args = {
    pluginsDir: "plugins",
    format: "text",
    strict: false,
    output: null,
  };

  for (let i = 2; i < argv.length; i++) {
    switch (argv[i]) {
      case "--plugins-dir":
        args.pluginsDir = argv[++i];
        break;
      case "--format":
        args.format = argv[++i];
        break;
      case "--strict":
        args.strict = true;
        break;
      case "--output":
        args.output = argv[++i];
        break;
      case "--help":
        console.log("Usage: node test-plugins.mjs [--plugins-dir <dir>] [--format json|text] [--strict] [--output <file>]");
        process.exit(0);
    }
  }

  return args;
}

function main() {
  const args = parseArgs(process.argv);
  const pluginsDir = resolve(args.pluginsDir);

  if (!existsSync(pluginsDir)) {
    console.error(`Plugins directory not found: ${pluginsDir}`);
    console.log("No plugins to validate — exiting cleanly.");
    process.exit(0);
  }

  const pluginFiles = findPluginFiles(pluginsDir);
  if (pluginFiles.length === 0) {
    console.log("No plugin files found.");
    process.exit(0);
  }

  // First pass: collect all plugin names
  const allPluginNames = new Set();
  const parsedPlugins = [];

  for (const filePath of pluginFiles) {
    try {
      const content = readFileSync(filePath, "utf-8");
      const ext = extname(filePath).toLowerCase();
      let plugin;
      if (ext === ".json") {
        plugin = JSON.parse(content);
      } else {
        plugin = parseSimpleYaml(content);
      }
      if (plugin.name) allPluginNames.add(plugin.name);
      parsedPlugins.push({ filePath, plugin });
    } catch (err) {
      parsedPlugins.push({ filePath, plugin: null, parseError: err.message });
    }
  }

  // Second pass: validate
  const results = [];
  for (const { filePath, plugin, parseError } of parsedPlugins) {
    const file = basename(filePath);
    if (parseError) {
      results.push({
        file,
        issues: [new Issue("error", file, `Parse error: ${parseError}`)],
      });
      continue;
    }

    const issues = [
      ...validateSchema(plugin, file),
      ...checkDependencies(plugin, file, allPluginNames),
      ...checkCompatibility(plugin, file),
    ];

    results.push({ file, issues });
  }

  // Generate report
  const report =
    args.format === "json"
      ? generateJsonReport(results)
      : generateTextReport(results);

  if (args.output) {
    writeFileSync(args.output, report, "utf-8");
    console.log(`Report written to ${args.output}`);
  } else {
    console.log(report);
  }

  // Exit code
  const hasErrors = results.some((r) =>
    r.issues.some((i) => i.severity === "error")
  );
  const hasWarnings = results.some((r) =>
    r.issues.some((i) => i.severity === "warning")
  );

  if (hasErrors || (args.strict && hasWarnings)) {
    process.exit(1);
  }
  process.exit(0);
}

main();
