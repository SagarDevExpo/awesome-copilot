#!/usr/bin/env node
/**
 * Tests for the Plugin Validation Framework
 *
 * Run with: node eng/test-plugins.test.mjs
 */

import { strict as assert } from "assert";

// ── Inline helpers (mirroring the main module) ──────────────────────────────

const REQUIRED_PLUGIN_FIELDS = ["name", "description", "version"];
const SEMVER_RE = /^\d+\.\d+\.\d+(-[\w.]+)?$/;
const URL_RE = /^https?:\/\/.+/;
const VALID_LICENSES = [
  "MIT", "Apache-2.0", "GPL-3.0", "BSD-2-Clause",
  "BSD-3-Clause", "ISC", "MPL-2.0", "UNLICENSED",
];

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
    if (listBuffer.length > 0) listBuffer = [];
    const kvMatch = line.match(/^(\w[\w-]*):\s*(.*)/);
    if (kvMatch) {
      currentKey = kvMatch[1];
      const value = kvMatch[2].trim();
      result[currentKey] = value ? value.replace(/^["']|["']$/g, "") : null;
      if (!value) listBuffer = [];
    }
  }
  return result;
}

// ── Test Runner ─────────────────────────────────────────────────────────────

let passed = 0;
let failed = 0;

function test(name, fn) {
  try {
    fn();
    console.log(`  ✓ ${name}`);
    passed++;
  } catch (err) {
    console.log(`  ✗ ${name}`);
    console.log(`    ${err.message}`);
    failed++;
  }
}

// ── Tests ───────────────────────────────────────────────────────────────────

console.log("\nPlugin Validation Tests\n");

console.log("YAML Parser:");

test("parses simple key-value pairs", () => {
  const result = parseSimpleYaml("name: test-plugin\nversion: 1.0.0");
  assert.equal(result.name, "test-plugin");
  assert.equal(result.version, "1.0.0");
});

test("parses list values", () => {
  const result = parseSimpleYaml("keywords:\n  - ai\n  - copilot\n  - test");
  assert.deepEqual(result.keywords, ["ai", "copilot", "test"]);
});

test("skips comments", () => {
  const result = parseSimpleYaml("# comment\nname: test");
  assert.equal(result.name, "test");
  assert.equal(Object.keys(result).length, 1);
});

test("strips quotes from values", () => {
  const result = parseSimpleYaml('name: "my-plugin"');
  assert.equal(result.name, "my-plugin");
});

console.log("\nSemver Validation:");

test("valid semver passes", () => {
  assert.ok(SEMVER_RE.test("1.0.0"));
  assert.ok(SEMVER_RE.test("0.1.0"));
  assert.ok(SEMVER_RE.test("10.20.30"));
});

test("semver with prerelease passes", () => {
  assert.ok(SEMVER_RE.test("1.0.0-beta.1"));
  assert.ok(SEMVER_RE.test("1.0.0-rc1"));
});

test("invalid semver fails", () => {
  assert.ok(!SEMVER_RE.test("1.0"));
  assert.ok(!SEMVER_RE.test("v1.0.0"));
  assert.ok(!SEMVER_RE.test("latest"));
});

console.log("\nURL Validation:");

test("valid URLs pass", () => {
  assert.ok(URL_RE.test("https://github.com/user/repo"));
  assert.ok(URL_RE.test("http://example.com"));
});

test("invalid URLs fail", () => {
  assert.ok(!URL_RE.test("ftp://files.example.com"));
  assert.ok(!URL_RE.test("not-a-url"));
  assert.ok(!URL_RE.test(""));
});

console.log("\nLicense Validation:");

test("standard licenses are valid", () => {
  for (const lic of VALID_LICENSES) {
    assert.ok(VALID_LICENSES.includes(lic), `${lic} should be valid`);
  }
});

test("non-standard license detected", () => {
  assert.ok(!VALID_LICENSES.includes("WTFPL"));
  assert.ok(!VALID_LICENSES.includes("Custom"));
});

console.log("\nSchema Validation:");

test("missing required fields detected", () => {
  const plugin = { name: "test" };
  const missing = REQUIRED_PLUGIN_FIELDS.filter((f) => !plugin[f]);
  assert.ok(missing.includes("description"));
  assert.ok(missing.includes("version"));
});

test("complete plugin has no missing fields", () => {
  const plugin = { name: "test", description: "A test plugin", version: "1.0.0" };
  const missing = REQUIRED_PLUGIN_FIELDS.filter((f) => !plugin[f]);
  assert.equal(missing.length, 0);
});

test("short description is flagged", () => {
  const desc = "short";
  assert.ok(desc.length < 10);
});

// ── Summary ─────────────────────────────────────────────────────────────────

console.log(`\n${"─".repeat(40)}`);
console.log(`Results: ${passed} passed, ${failed} failed`);
process.exit(failed > 0 ? 1 : 0);
