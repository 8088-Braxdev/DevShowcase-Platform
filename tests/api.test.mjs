import assert from "node:assert/strict";
import test from "node:test";

// Keep tests offline and deterministic: no Sentry, Redis, Groq, or daily cap.
for (const key of [
  "SENTRY_DSN",
  "UPSTASH_REDIS_REST_URL",
  "UPSTASH_REDIS_REST_TOKEN",
  "CHAT_DAILY_LIMIT",
  "GROQ_KEY_1",
  "GROQ_KEY_2",
]) {
  delete process.env[key];
}

const { default: logErrorHandler } = await import("../api/log-error.js");
const { default: chatHandler } = await import("../api/chat.js");

const ALLOWED = "https://devshowcase.braxcode.com";

function createRes() {
  return {
    statusCode: 200,
    headers: {},
    body: null,
    ended: false,
    status(code) {
      this.statusCode = code;
      return this;
    },
    json(payload) {
      this.body = payload;
      return this;
    },
    setHeader(key, value) {
      this.headers[key.toLowerCase()] = value;
    },
    end() {
      this.ended = true;
      return this;
    },
  };
}

async function silently(fn) {
  const original = console.error;
  const lines = [];
  console.error = (...args) => lines.push(args.map(String).join(" "));
  try {
    const result = await fn();
    return { result, lines };
  } finally {
    console.error = original;
  }
}

test("log-error rejects wrong method and origin", async () => {
  const getRes = createRes();
  await logErrorHandler({ method: "GET", headers: {} }, getRes);
  assert.equal(getRes.statusCode, 405);

  const originRes = createRes();
  await logErrorHandler(
    { method: "POST", headers: { origin: "https://evil.example" }, body: { message: "x" } },
    originRes,
  );
  assert.equal(originRes.statusCode, 403);
});

test("log-error validates payload and sanitizes before logging", async () => {
  const missingRes = createRes();
  await logErrorHandler(
    {
      method: "POST",
      headers: { origin: ALLOWED, "x-real-ip": "198.51.100.1" },
      body: { message: "   " },
    },
    missingRes,
  );
  assert.equal(missingRes.statusCode, 400);

  const bigRes = createRes();
  await logErrorHandler(
    {
      method: "POST",
      headers: { origin: ALLOWED, "x-real-ip": "198.51.100.2", "content-length": "9000" },
      body: { message: "x" },
    },
    bigRes,
  );
  assert.equal(bigRes.statusCode, 413);

  const okRes = createRes();
  const { lines } = await silently(() =>
    logErrorHandler(
      {
        method: "POST",
        headers: { origin: ALLOWED, "x-real-ip": "198.51.100.3" },
        body: {
          message: "boom user@example.com /page?token=secret",
          page: "/devshowcase-gallery.html?token=abc",
          name: "Error",
        },
      },
      okRes,
    ),
  );
  assert.equal(okRes.statusCode, 204);
  assert.equal(okRes.ended, true);
  const logged = lines.join("\n");
  assert.match(logged, /client-error/);
  assert.match(logged, /\[email\]/);
  assert.doesNotMatch(logged, /user@example\.com/);
  assert.doesNotMatch(logged, /secret/);
  assert.doesNotMatch(logged, /token=abc/);
});

test("log-error rate limits per IP", async () => {
  const ip = "198.51.100.50";
  await silently(async () => {
    for (let i = 0; i < 30; i++) {
      const res = createRes();
      await logErrorHandler(
        { method: "POST", headers: { origin: ALLOWED, "x-real-ip": ip }, body: { message: "err" } },
        res,
      );
      assert.equal(res.statusCode, 204);
    }
    const limited = createRes();
    await logErrorHandler(
      { method: "POST", headers: { origin: ALLOWED, "x-real-ip": ip }, body: { message: "err" } },
      limited,
    );
    assert.equal(limited.statusCode, 429);
  });
});

test("chat rejects wrong method, origin, and bad payloads", async () => {
  const getRes = createRes();
  await chatHandler({ method: "GET", headers: {} }, getRes);
  assert.equal(getRes.statusCode, 405);

  const originRes = createRes();
  await chatHandler(
    { method: "POST", headers: { origin: "https://evil.example" }, body: { message: "hi" } },
    originRes,
  );
  assert.equal(originRes.statusCode, 403);

  const emptyRes = createRes();
  await chatHandler(
    { method: "POST", headers: { origin: ALLOWED, "x-real-ip": "203.0.113.1" }, body: { message: "  " } },
    emptyRes,
  );
  assert.equal(emptyRes.statusCode, 400);

  const longRes = createRes();
  await chatHandler(
    {
      method: "POST",
      headers: { origin: ALLOWED, "x-real-ip": "203.0.113.2" },
      body: { message: "a".repeat(1001) },
    },
    longRes,
  );
  assert.equal(longRes.statusCode, 400);
  assert.match(longRes.body.error, /too long/i);
});

test("chat rate limits per IP and returns Retry-After", async () => {
  const ip = "203.0.113.99";
  for (let i = 0; i < 10; i++) {
    const res = createRes();
    await chatHandler(
      { method: "POST", headers: { origin: ALLOWED, "x-real-ip": ip }, body: { message: "hello" } },
      res,
    );
    // No Groq key in tests, so valid requests reach the key check.
    assert.equal(res.statusCode, 500);
  }
  const limited = createRes();
  await chatHandler(
    { method: "POST", headers: { origin: ALLOWED, "x-real-ip": ip }, body: { message: "hello" } },
    limited,
  );
  assert.equal(limited.statusCode, 429);
  assert.ok(Number(limited.headers["retry-after"]) >= 1);
  assert.match(limited.body.error, /too many/i);
});
