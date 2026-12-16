// Minimal Sentry envelope client for Vercel serverless functions.
// Uses SENTRY_DSN when set. No SDK dependency, no extra npm package.

import { randomUUID } from "node:crypto";

const SENTRY_DSN = process.env.SENTRY_DSN || "";

function parseDsn(dsn) {
  if (!dsn) return null;
  try {
    const url = new URL(dsn);
    const projectId = url.pathname.replace(/^\/+/, "").split("/")[0];
    if (!url.username || !url.host || !projectId) return null;
    return {
      protocol: url.protocol,
      host: url.host,
      publicKey: url.username,
      projectId,
    };
  } catch {
    return null;
  }
}

function clean(value, max = 300) {
  return String(value ?? "")
    .replace(/[\r\n\t]+/g, " ")
    .replace(/([\w.+-]+)@([\w.-]+\.[A-Za-z]{2,})/g, "[email]")
    .replace(/([?&](?:token|code|key|access_token|refresh_token|password)=)[^&\s]+/gi, "$1[redacted]")
    .slice(0, max);
}

export function isSentryEnabled() {
  return !!parseDsn(SENTRY_DSN);
}

export async function captureException(error, options = {}) {
  const dsn = parseDsn(SENTRY_DSN);
  if (!dsn) return false;

  const err = error instanceof Error ? error : new Error(String(error || "Unknown error"));
  const eventId = randomUUID().replace(/-/g, "");
  const tags = {};
  for (const [key, value] of Object.entries(options.tags || {})) {
    tags[clean(key, 40)] = clean(value, 120);
  }
  const extra = {};
  for (const [key, value] of Object.entries(options.extra || {})) {
    extra[clean(key, 40)] = clean(value, 500);
  }

  const event = {
    event_id: eventId,
    timestamp: Math.floor(Date.now() / 1000),
    platform: "javascript",
    level: options.level || "error",
    logger: options.logger || "devshowcase",
    environment: process.env.VERCEL_ENV || "production",
    exception: {
      values: [
        {
          type: clean(err.name || "Error", 60),
          value: clean(err.message || err, 500),
          ...(err.stack
            ? { stacktrace: { frames: [{ filename: "serverless", function: "stack", context_line: clean(err.stack, 1500) }] } }
            : {}),
        },
      ],
    },
    tags,
    extra,
  };

  const envelopeHeader = JSON.stringify({
    event_id: eventId,
    sent_at: new Date().toISOString(),
    dsn: SENTRY_DSN,
  });
  const itemHeader = JSON.stringify({ type: "event", content_type: "application/json" });
  const body = `${envelopeHeader}\n${itemHeader}\n${JSON.stringify(event)}\n`;
  const endpoint = `${dsn.protocol}//${dsn.host}/api/${dsn.projectId}/envelope/`;

  try {
    const res = await fetch(endpoint, {
      method: "POST",
      headers: {
        "Content-Type": "application/x-sentry-envelope",
        "X-Sentry-Auth": `Sentry sentry_version=7, sentry_client=devshowcase/1.0, sentry_key=${dsn.publicKey}`,
      },
      body,
    });
    return res.ok;
  } catch {
    return false;
  }
}

export async function reportServerError(message, error, context = {}) {
  console.error(message, error?.message || error || "");
  if (!isSentryEnabled()) return false;
  const err =
    error instanceof Error
      ? error
      : new Error(`${message}: ${error?.message || error || "unknown"}`);
  return captureException(err, {
    logger: context.logger || "server",
    tags: { route: context.route || "api", ...(context.tags || {}) },
    extra: { message, ...(context.extra || {}) },
  });
}
