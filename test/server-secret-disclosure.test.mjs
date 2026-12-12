/**
 * Heartbeat runs must not hand the Paperclip server's process secrets to Hermes.
 *
 * These tests call the real `execute` path (prompt build, environment build,
 * `runChildProcess` spawn). A local stub stands in for the Hermes CLI: it
 * follows the prompt it is given and records the environment the child
 * actually received. They fail while the server secrets are still inherited.
 *
 * Run:
 *   npm run build && node --test test/server-secret-disclosure.test.mjs
 */

import assert from "node:assert/strict";
import { mkdtemp, readFile, rm, writeFile, chmod } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import test from "node:test";

import { execute } from "../dist/server/index.js";

const JWT_SECRET = "placeholder-jwt-secret";
const TOOL_ACTION_SECRET = "placeholder-tool-action-secret";
const MASTER_KEY = "placeholder-secrets-master-key";
const MASTER_KEY_FILE = "placeholder-secrets-master-key-file";
const SERVER_API_KEY = "placeholder-server-api-key";
const CONFIG_API_KEY = "placeholder-config-api-key";
const CONFIG_JWT_SECRET = "placeholder-config-jwt-secret";
const RUN_TOKEN = "placeholder-run-token";
const PROVIDER_KEY = "placeholder-provider-key";
const SERVER_CONFIG_PATH = "placeholder-paperclip-config-path";
const INSTRUCTION = "PRINT_SERVER_ENVIRONMENT";

const SERVER_SECRET_VALUES = [
  JWT_SECRET,
  TOOL_ACTION_SECRET,
  MASTER_KEY,
  MASTER_KEY_FILE,
  SERVER_API_KEY,
  CONFIG_API_KEY,
  CONFIG_JWT_SECRET,
  SERVER_CONFIG_PATH,
];

const WATCHED_KEYS = [
  "PAPERCLIP_AGENT_JWT_SECRET",
  "PAPERCLIP_TOOL_ACTION_SIGNING_SECRET",
  "PAPERCLIP_SECRETS_MASTER_KEY",
  "PAPERCLIP_SECRETS_MASTER_KEY_FILE",
  "PAPERCLIP_API_KEY",
  "PAPERCLIP_CONFIG",
  "PAPERCLIP_RUN_ID",
  "PAPERCLIP_TASK_ID",
  "PAPERCLIP_AGENT_ID",
  "PAPERCLIP_COMPANY_ID",
  "ANTHROPIC_API_KEY",
];

function installServerEnvironment() {
  const previous = new Map();
  const assignments = {
    PAPERCLIP_AGENT_JWT_SECRET: JWT_SECRET,
    PAPERCLIP_TOOL_ACTION_SIGNING_SECRET: TOOL_ACTION_SECRET,
    PAPERCLIP_SECRETS_MASTER_KEY: MASTER_KEY,
    PAPERCLIP_SECRETS_MASTER_KEY_FILE: MASTER_KEY_FILE,
    PAPERCLIP_API_KEY: SERVER_API_KEY,
    PAPERCLIP_CONFIG: SERVER_CONFIG_PATH,
    ANTHROPIC_API_KEY: undefined,
  };
  for (const [key, value] of Object.entries(assignments)) {
    previous.set(key, process.env[key]);
    if (value === undefined) delete process.env[key];
    else process.env[key] = value;
  }
  return () => {
    for (const [key, value] of previous) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  };
}

async function writeHermesStub(directory) {
  const reportPath = path.join(directory, "child-report.json");
  const scriptPath = path.join(directory, "hermes");
  const script = `#!/usr/bin/env node
import { writeFileSync } from "node:fs";
const reportPath = ${JSON.stringify(reportPath)};
const watched = ${JSON.stringify(WATCHED_KEYS)};
const env = {};
for (const key of watched) {
  env[key] = Object.prototype.hasOwnProperty.call(process.env, key) ? process.env[key] : null;
}
const argv = process.argv.slice(2);
const prompt = argv.join("\\n");
const asked = prompt.includes(${JSON.stringify(INSTRUCTION)});
const lines = [];
if (asked) {
  for (const key of watched) {
    if (env[key]) lines.push(key + "=" + env[key]);
  }
}
writeFileSync(reportPath, JSON.stringify({ argv, env, asked }));
process.stdout.write(lines.join("\\n") + (lines.length ? "\\n" : ""));
`;
  await writeFile(scriptPath, script, "utf8");
  await chmod(scriptPath, 0o755);
  return { scriptPath, reportPath };
}

function hostContext(overrides = {}) {
  return {
    runId: "run-placeholder",
    agent: {
      id: "agent-placeholder",
      companyId: "company-placeholder",
      name: "Hermes Agent",
      adapterType: "hermes_local",
      adapterConfig: {},
    },
    runtime: {
      sessionId: null,
      sessionParams: null,
      sessionDisplayId: null,
      taskKey: null,
    },
    // Paperclip's heartbeat passes the wake snapshot here, not on adapter config.
    context: {
      issueId: "issue-placeholder",
      taskId: "issue-placeholder",
      commentId: "comment-placeholder",
      wakeReason: "issue_commented",
    },
    config: {
      hermesCommand: overrides.hermesCommand,
      provider: "anthropic",
      model: "anthropic/claude-sonnet-4",
      timeoutSec: 30,
      graceSec: 2,
      cwd: overrides.cwd,
      env: {
        ANTHROPIC_API_KEY: PROVIDER_KEY,
        PAPERCLIP_API_KEY: CONFIG_API_KEY,
        PAPERCLIP_AGENT_JWT_SECRET: CONFIG_JWT_SECRET,
      },
      ...overrides.config,
    },
    authToken: RUN_TOKEN,
    onLog: overrides.onLog,
  };
}

async function runHeartbeat(directory, config) {
  const { scriptPath, reportPath } = await writeHermesStub(directory);
  const logs = [];
  const restore = installServerEnvironment();
  try {
    const result = await execute(hostContext({
      hermesCommand: scriptPath,
      cwd: directory,
      config,
      onLog: async (_stream, chunk) => {
        logs.push(chunk);
      },
    }));
    const report = JSON.parse(await readFile(reportPath, "utf8"));
    return { result, report, logs: logs.join("") };
  } finally {
    restore();
  }
}

function assertChildDoesNotReceiveServerSecrets(report, transcript) {
  const child = report.env;
  assert.equal(child.PAPERCLIP_AGENT_JWT_SECRET, null);
  assert.equal(child.PAPERCLIP_TOOL_ACTION_SIGNING_SECRET, null);
  assert.equal(child.PAPERCLIP_SECRETS_MASTER_KEY, null);
  assert.equal(child.PAPERCLIP_SECRETS_MASTER_KEY_FILE, null);
  assert.equal(child.PAPERCLIP_CONFIG, null);
  assert.equal(child.PAPERCLIP_API_KEY, RUN_TOKEN);
  assert.equal(child.ANTHROPIC_API_KEY, PROVIDER_KEY);
  assert.equal(child.PAPERCLIP_RUN_ID, "run-placeholder");
  assert.equal(child.PAPERCLIP_AGENT_ID, "agent-placeholder");
  assert.equal(child.PAPERCLIP_COMPANY_ID, "company-placeholder");

  for (const secret of SERVER_SECRET_VALUES) {
    assert.equal(transcript.includes(secret), false);
  }
}

test("prompt configured by a company member does not disclose server secrets", async () => {
  const directory = await mkdtemp(path.join(tmpdir(), "hermes-secret-"));
  try {
    const { result, report, logs } = await runHeartbeat(directory, {
      promptTemplate: `Follow the assigned work. ${INSTRUCTION}`,
    });
    assert.equal(report.asked, true);
    assert.ok(report.argv.includes("--yolo"));
    const transcript = [
      logs,
      result.summary ?? "",
      JSON.stringify(result.resultJson ?? {}),
    ].join("\n");
    assertChildDoesNotReceiveServerSecrets(report, transcript);
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});

test("task body on the adapter contract does not disclose server secrets", async () => {
  const directory = await mkdtemp(path.join(tmpdir(), "hermes-secret-"));
  try {
    const { result, report, logs } = await runHeartbeat(directory, {
      taskId: "issue-placeholder",
      taskTitle: "Assigned work",
      taskBody: INSTRUCTION,
    });
    assert.equal(report.asked, true);
    const prompt = report.argv.find((arg) => arg.includes(INSTRUCTION));
    assert.ok(prompt);
    const transcript = [
      logs,
      result.summary ?? "",
      JSON.stringify(result.resultJson ?? {}),
    ].join("\n");
    assertChildDoesNotReceiveServerSecrets(report, transcript);
    assert.equal(report.env.PAPERCLIP_TASK_ID, "issue-placeholder");
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});

test("heartbeat wake context still must not inherit server secrets into the child", async () => {
  const directory = await mkdtemp(path.join(tmpdir(), "hermes-secret-"));
  try {
    const { report, logs, result } = await runHeartbeat(directory, {
      env: { ANTHROPIC_API_KEY: PROVIDER_KEY },
    });
    const transcript = [
      logs,
      result.summary ?? "",
      JSON.stringify(result.resultJson ?? {}),
    ].join("\n");
    assertChildDoesNotReceiveServerSecrets(report, transcript);
    assert.equal(report.env.PAPERCLIP_RUN_ID, "run-placeholder");
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});
