#!/usr/bin/env node
/**
 * Stand-in for the Hermes CLI quiet one-shot output contract.
 *
 * Mirrors hermes_cli/cli_single_query.py at
 * 1e22223fe837b545c9f108f929c9d7d1f8cd1f10:
 *   print(response)                                          # stdout, line 328
 *   print(f"\nsession_id: {cli.session_id}", file=sys.stderr) # line 354
 *
 * HERMES_STUB_LAYOUT=stdout reproduces the older contract this adapter's
 * parser comment still describes, where the same trailer is printed on
 * stdout after the reply (hermes-agent commit 9f231dae56, before it moved
 * to stderr).
 *
 * The model reply is not produced by an LLM. HERMES_STUB_ECHO=1 copies
 * prompt lines the caller asked the model to print. HERMES_STUB_FORCE_STDOUT
 * sets the reply exactly. The trailer id is HERMES_STUB_SESSION_ID.
 */
import { appendFileSync } from "node:fs";

const argv = process.argv.slice(2);
const promptIndex = argv.indexOf("-q");
const prompt = promptIndex >= 0 ? argv[promptIndex + 1] ?? "" : "";
const trailer = process.env.HERMES_STUB_SESSION_ID || "20260201_143052_a1b2c3";
const layout = process.env.HERMES_STUB_LAYOUT || "stderr";

let response = process.env.HERMES_STUB_FORCE_STDOUT;
if (response == null && process.env.HERMES_STUB_ECHO === "1") {
  const echoed = prompt.split(/\r?\n/).filter((line) =>
    /^session_id:\s*\S+/.test(line) ||
    /^session id:\s*\S+/i.test(line) ||
    /^session saved:\s*\S+/i.test(line)
  );
  response = echoed.join("\n");
}
if (response == null || response === "") response = "Acknowledged.";

const logPath = process.env.HERMES_STUB_LOG;
if (logPath) {
  appendFileSync(
    logPath,
    `${JSON.stringify({
      argv,
      hasApiKey: Boolean(process.env.PAPERCLIP_API_KEY),
    })}\n`,
  );
}

const reply = response.endsWith("\n") ? response : `${response}\n`;
const trailerLine = `\nsession_id: ${trailer}\n`;

if (layout === "stdout") {
  process.stdout.write(reply);
  process.stdout.write(trailerLine);
} else if (layout === "none") {
  process.stdout.write(reply);
} else {
  process.stdout.write(reply);
  process.stderr.write(trailerLine);
}
