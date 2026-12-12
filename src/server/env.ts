/**
 * Child-process environment for Hermes runs.
 *
 * Hermes runs with terminal tools and approval prompts bypassed, so anything
 * in its environment can end up in the run transcript. The Paperclip server's
 * own secrets (JWT signing secret, secrets master key, auth secret, database
 * URL, server API key, ...) must never reach it.
 */

/** Paperclip-runtime variables the child may still inherit from the host. */
const INHERITABLE_PAPERCLIP_KEYS = new Set([
  "PAPERCLIP_LISTEN_HOST",
  "PAPERCLIP_LISTEN_PORT",
  "PAPERCLIP_RUNTIME_API_URL",
]);

/** Non-PAPERCLIP_ variables that belong to the Paperclip server process. */
const SERVER_ONLY_KEYS = new Set([
  "PAPERCLIPAI_CMD",
  "BETTER_AUTH_SECRET",
  "DATABASE_URL",
]);

export function isPaperclipRuntimeEnvKey(key: string): boolean {
  return key.toUpperCase().startsWith("PAPERCLIP_");
}

/** Copy of the host environment with Paperclip server variables removed. */
export function sanitizeInheritedEnv(
  baseEnv: NodeJS.ProcessEnv = process.env,
): Record<string, string> {
  const env: Record<string, string> = {};
  for (const [key, value] of Object.entries(baseEnv)) {
    if (typeof value !== "string") continue;
    const upper = key.toUpperCase();
    if (SERVER_ONLY_KEYS.has(upper)) continue;
    if (isPaperclipRuntimeEnvKey(upper) && !INHERITABLE_PAPERCLIP_KEYS.has(upper)) continue;
    env[key] = value;
  }
  return env;
}

/** Config env entries, minus anything in the Paperclip runtime namespace. */
export function filterConfigEnv(configEnv: unknown): Record<string, string> {
  const env: Record<string, string> = {};
  if (!configEnv || typeof configEnv !== "object" || Array.isArray(configEnv)) {
    return env;
  }
  for (const [key, value] of Object.entries(configEnv as Record<string, unknown>)) {
    if (typeof value !== "string") continue;
    const upper = key.toUpperCase();
    if (isPaperclipRuntimeEnvKey(upper) || SERVER_ONLY_KEYS.has(upper)) continue;
    env[key] = value;
  }
  return env;
}

/**
 * `runChildProcess` from some `@paperclipai/adapter-utils` releases spreads the
 * raw `process.env` underneath the env it is given. Every host variable the
 * child must not see is set to `undefined` here, which wins that merge and is
 * then skipped by `child_process.spawn`.
 */
export function maskUninheritedHostEnv(
  env: Record<string, string>,
  hostEnv: NodeJS.ProcessEnv = process.env,
): Record<string, string | undefined> {
  const masked: Record<string, string | undefined> = { ...env };
  for (const key of Object.keys(hostEnv)) {
    if (!Object.prototype.hasOwnProperty.call(env, key)) masked[key] = undefined;
  }
  return masked;
}
