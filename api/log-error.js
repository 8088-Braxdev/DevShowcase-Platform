// api/log-error.js — receives sanitized browser error reports.
// Forwards to Sentry when SENTRY_DSN is set; otherwise writes a structured log line.

import { captureException, isSentryEnabled } from "../lib/sentry.js";

const ALLOWED_ORIGIN = "https://devshowcase.braxcode.com";
const MAX_BODY_BYTES = 8192;
const LIMIT_PER_MINUTE = 30;
const hits = globalThis.__errorReportHits || (globalThis.__errorReportHits = new Map());

function getIP(req) {
  return req.headers["x-real-ip"] || "unknown";
}

function isAllowedOrigin(req) {
  const origin = req.headers.origin || "";
  if (origin === ALLOWED_ORIGIN) return true;
  if (/^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/.test(origin)) return true;
  const host = req.headers.host;
  return !!host && origin === `https://${host}`;
}

function allowRequest(ip) {
  const now = Date.now();
  const cutoff = now - 60 * 1000;
  if (hits.size > 5000) {
    for (const [key, arr] of hits) {
      if (!arr.length || arr[arr.length - 1] < cutoff) hits.delete(key);
    }
  }
  const recent = (hits.get(ip) || []).filter((t) => t > cutoff);
  if (recent.length >= LIMIT_PER_MINUTE) {
    hits.set(ip, recent);
    return false;
  }
  recent.push(now);
  hits.set(ip, recent);
  return true;
}

function clean(value, max) {
  return String(value ?? "")
    .replace(/[\u0000-\u001f\u007f]+/g, " ")
    .replace(/([\w.+-]+)@([\w.-]+\.[A-Za-z]{2,})/g, "[email]")
    .replace(/([?&](?:token|code|key|access_token|refresh_token|password)=)[^&\s]+/gi, "$1[redacted]")
    .replace(/[?#].*$/, "")
    .trim()
    .slice(0, max);
}

function parseBody(req) {
  if (req.body && typeof req.body === "object") return req.body;
  if (typeof req.body === "string") {
    try {
      return JSON.parse(req.body);
    } catch {
      return null;
    }
  }
  return {};
}

export default async function handler(req, res) {
  if (req.method !== "POST") {
    return res.status(405).json({ error: "Method not allowed" });
  }
  if (!isAllowedOrigin(req)) {
    return res.status(403).json({ error: "Forbidden" });
  }
  const length = Number(req.headers["content-length"] || 0);
  if (length > MAX_BODY_BYTES) {
    return res.status(413).json({ error: "Payload too large" });
  }
  if (!allowRequest(getIP(req))) {
    return res.status(429).json({ error: "Too many error reports" });
  }

  const body = parseBody(req);
  if (!body) return res.status(400).json({ error: "Invalid JSON" });

  const message = clean(body.message, 400);
  if (!message) return res.status(400).json({ error: "Missing message" });

  const page = clean(body.page, 200) || "/";
  const type = clean(body.type, 40) || "error";
  const source = clean(body.source, 300);
  const name = clean(body.name, 60) || "ClientError";
  const stack = clean(body.stack, 1500);
  const line = Number.isFinite(Number(body.line)) ? Math.trunc(Number(body.line)) : 0;
  const col = Number.isFinite(Number(body.col)) ? Math.trunc(Number(body.col)) : 0;

  const error = new Error(message);
  error.name = name;
  if (stack) error.stack = stack;

  const sent = await captureException(error, {
    logger: "browser",
    tags: { source: "browser", page, type },
    extra: { page, source, line, col, type },
  });

  if (!sent && !isSentryEnabled()) {
    console.error(
      "client-error",
      JSON.stringify({ message, page, type, source, line, col }),
    );
  }

  return res.status(204).end();
}
