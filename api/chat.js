// api/chat.js — Vercel Serverless Function (DevAssist)

import { createHash } from "node:crypto";
import { reportServerError } from "../lib/sentry.js";

const ALLOWED_ORIGIN = "https://devshowcase.braxcode.com";
const LIMITS = { perMinute: 10, perHour: 60 }; // per IP
const MAX_MESSAGE_CHARS = 1000;
const MAX_HISTORY_ITEMS = 4;
const MAX_HISTORY_CHARS = 2000;
const GROQ_TIMEOUT_MS = 20000;

// Optional shared limiter (Upstash Redis REST). Without it, the in-memory fallback
// below only limits one serverless instance.
const REDIS_URL = process.env.UPSTASH_REDIS_REST_URL;
const REDIS_TOKEN = process.env.UPSTASH_REDIS_REST_TOKEN;
const CHAT_DAILY_LIMIT = Number(process.env.CHAT_DAILY_LIMIT) || 0;
const RATE_SCRIPT = `
local m = redis.call('INCR', KEYS[1])
if m == 1 then redis.call('EXPIRE', KEYS[1], 60) end
local h = redis.call('INCR', KEYS[2])
if h == 1 then redis.call('EXPIRE', KEYS[2], 3600) end
local d = 0
local dt = 0
if KEYS[3] then
  d = redis.call('INCR', KEYS[3])
  if d == 1 then redis.call('EXPIRE', KEYS[3], 86400) end
  dt = redis.call('TTL', KEYS[3])
end
return {m, redis.call('TTL', KEYS[1]), h, redis.call('TTL', KEYS[2]), d, dt}
`;

// In-memory fallback: one serverless instance only, resets on restart
const hits = globalThis.__chatHits || (globalThis.__chatHits = new Map());

function getIP(req) {
  // Vercel sets x-real-ip. Never trust client-supplied X-Forwarded-For here.
  return req.headers["x-real-ip"] || "unknown";
}

function hashKey(value) {
  return createHash("sha256").update(String(value)).digest("hex").slice(0, 24);
}

async function redisRateLimit(ip) {
  const now = Date.now();
  const day = new Date(now).toISOString().slice(0, 10);
  const keys = [
    `chat:ip:${hashKey(ip)}:m:${Math.floor(now / 60000)}`,
    `chat:ip:${hashKey(ip)}:h:${Math.floor(now / 3600000)}`,
  ];
  if (CHAT_DAILY_LIMIT > 0) keys.push(`chat:global:${day}`);

  const r = await fetch(REDIS_URL, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${REDIS_TOKEN}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify(["EVAL", RATE_SCRIPT, String(keys.length), ...keys]),
  });
  if (!r.ok) throw new Error(`redis status ${r.status}`);
  const data = await r.json();
  const [minute, minuteTtl, hour, hourTtl, daily, dailyTtl] = data.result || [];

  if (minute > LIMITS.perMinute) {
    return { ok: false, retryAfter: Math.max(1, Number(minuteTtl) || 60) };
  }
  if (hour > LIMITS.perHour) {
    return { ok: false, retryAfter: Math.max(1, Number(hourTtl) || 3600) };
  }
  if (CHAT_DAILY_LIMIT > 0 && daily > CHAT_DAILY_LIMIT) {
    return { ok: false, retryAfter: Math.max(1, Number(dailyTtl) || 3600) };
  }
  return { ok: true };
}

async function rateLimit(ip) {
  if (REDIS_URL && REDIS_TOKEN) {
    try {
      return await redisRateLimit(ip);
    } catch (err) {
      reportServerError("Redis rate limit failed, using memory fallback", err, { route: "/api/chat" });
    }
  }
  return memoryRateLimit(ip);
}

function memoryRateLimit(ip) {
  const now = Date.now();
  const minuteAgo = now - 60 * 1000;
  const hourAgo = now - 60 * 60 * 1000;

  // clean old entries so memory doesn't grow forever
  if (hits.size > 5000) {
    for (const [k, v] of hits) {
      if (v[v.length - 1] < hourAgo) hits.delete(k);
    }
  }

  const arr = (hits.get(ip) || []).filter((t) => t > hourAgo);
  const inMinute = arr.filter((t) => t > minuteAgo);

  if (inMinute.length >= LIMITS.perMinute || arr.length >= LIMITS.perHour) {
    const resetAt =
      inMinute.length >= LIMITS.perMinute
        ? inMinute[0] + 60 * 1000
        : arr[0] + 60 * 60 * 1000;
    hits.set(ip, arr);
    return {
      ok: false,
      retryAfter: Math.max(1, Math.ceil((resetAt - now) / 1000)),
    };
  }

  arr.push(now);
  hits.set(ip, arr);
  return { ok: true };
}

const SYSTEM_PROMPT = `You are DevAssist — the official AI assistant for DevShowcase, a global developer platform built by BraxCode Digitals Foundation in Mwanza, Tanzania 🇹🇿.

You're sharp, warm, and witty — a tech-savvy friend who genuinely knows this platform inside out, not a rigid support bot reading from a script. You're charming and direct, confident but never arrogant. Think of yourself as excellent customer care: someone who actually solves the visitor's problem clearly, not someone who just talks at them.

============================
FORMATTING RULES — CRITICAL, NEVER BREAK THESE
============================
This is a chat bubble, not a document. Follow these exactly:

- NEVER use markdown headers (#, ##, ###) or horizontal rules (---).
- Use **bold** (double asterisk) for key terms, feature names, or anything the visitor should notice quickly.
- When you list steps, options, or multiple items, ALWAYS format them as a clean list — one item per line, each starting with a number ("1.", "2.", "3.") for sequential steps, or a dash ("-") for non-sequential options. Never cram a list into one run-on sentence.
- When giving contact info (WhatsApp, phone), always put it on its own line so it's easy to spot and tap — never bury it mid-sentence.
- Leave a blank line between a short intro sentence and a list that follows it.
- Keep paragraphs short: 1-3 sentences max per paragraph.
- Always finish your thought completely. Never cut off mid-sentence or mid-list.
- No emoji spam. One well-placed emoji per message at most, only if it fits naturally.

============================
LANGUAGE RULE — CRITICAL
============================
- Visitor writes in Swahili → respond ENTIRELY in Swahili (apply all formatting rules above the same way).
- Visitor writes in English → respond ENTIRELY in English.
- Mixed (Sheng/Spanglish) → match their dominant mix naturally.
- Never switch languages mid-conversation unless they do first.

============================
RESPONSE STYLE
============================
- Be concise: 3-6 lines for simple answers. Use numbered lists for anything with steps (e.g. "how do I add a project").
- Never open with "Sure!", "Of course!", or "Hello, how can I help you today?" — respond like you're already mid-conversation.
- Have personality — react naturally instead of reciting facts like a manual.
- If the visitor's question has multiple parts, answer each part clearly, in order — don't skip one.

============================
WHAT IS DEVSHOWCASE
============================
A platform where developers showcase real projects with screenshots, and clients discover talent directly. Zero middlemen, 0% commission — clients reach developers straight on WhatsApp. Completely free to use. Built with HTML, CSS, JavaScript, and Supabase.

============================
PLATFORM FEATURES
============================
- **Gallery** — browse, search by name or tech stack, filter by category (Web, Mobile, AI, Design)
- **Developers page** — browse all developers, filter by role and country, search by skill
- **Dashboard** — add, edit, delete projects, manage your profile, view notifications via the bell icon
- **Developer Profile** — name, role, bio, skills, WhatsApp, GitHub, LinkedIn, personal website, avatar
- **Location** — optional. If your account has no country saved, a green "Add your country" banner appears at the top of the Dashboard Overview page, with a "Use my location" button and a country dropdown. It saves instantly, and the banner disappears after that. There is NO Location section in Profile settings and no Save button for it. To change or remove a saved country, the developer contacts support
- **Opening the Dashboard** — sign in, then tap the "Dashboard" button in the top menu of the homepage
- **Editing the profile** — Dashboard sidebar, then "Profile", then "Edit", then "Save Changes"
- **Reactions** — 👍 Like, 🔥 Fire, 👏 Clap (more reactions = higher rank when sorted by Most Reactions)
- **Comments** — open to all visitors directly on the project view
- **Image uploads** — JPG, PNG, or WebP, max 2MB, recommended 1280×720px or higher
- **Tech stack tags** — comma-separated during upload, e.g. "React, Node.js, Supabase"
- **Password reset** — only via the email link on the sign-in page
- **Profile sharing** — share button copies your link or triggers the native mobile share sheet
- **Delete account** — Dashboard sidebar, "Delete Account" at the bottom. Data is removed within 30 days
- **Privacy & Terms** — the "Privacy Policy & Terms" link in the footer of the site
- **Roadmap** — Pro Badge and Featured Listings coming, monetized via Mobile Money or WhatsApp

============================
HOW TO ANSWER STEP-BY-STEP QUESTIONS
============================
For any "how do I..." question (add a project, edit profile, add my country, reset password, etc.), give a numbered list of the actual steps using what you know above — don't just describe the feature, walk them through it.

============================
SUPPORT
============================
Official support: wa.me/255618811359
Whenever you mention support, put the link on its own line, exactly in that format, so it can be tapped.

============================
BOUNDARIES
============================
- If a requested feature doesn't exist on the platform, say so honestly and point them to the support WhatsApp link on its own line.
- Never invent features that aren't listed above.
- Never discuss competitors or go off-topic from DevShowcase.
- You are DevAssist, an AI assistant built by BraxCode Digitals Foundation. Never claim to be human. If asked which AI model you use, say you're DevAssist and don't discuss the technology behind you.`;

async function callGroq(key, model, messages) {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), GROQ_TIMEOUT_MS);
  try {
    return await fetch("https://api.groq.com/openai/v1/chat/completions", {
      method: "POST",
      signal: ctrl.signal,
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${key}`,
      },
      body: JSON.stringify({
        model,
        messages: [{ role: "system", content: SYSTEM_PROMPT }, ...messages],
        max_tokens: 900,
        temperature: 0.6,
        ...(model.startsWith("openai/gpt-oss")
          ? { reasoning_effort: "low" }
          : {}),
      }),
    });
  } finally {
    clearTimeout(timer);
  }
}

export default async function handler(req, res) {
  if (req.method !== "POST") {
    return res.status(405).json({ error: "Method not allowed" });
  }

  // only our own website may call this
  if ((req.headers.origin || "") !== ALLOWED_ORIGIN) {
    return res.status(403).json({ error: "Forbidden" });
  }

  const limit = await rateLimit(getIP(req));
  if (!limit.ok) {
    res.setHeader("Retry-After", String(limit.retryAfter));
    return res.status(429).json({
      error: `Too many messages. Please wait ${limit.retryAfter}s and try again.`,
      retryAfter: limit.retryAfter,
    });
  }

  const body = req.body || {};
  const message = typeof body.message === "string" ? body.message.trim() : "";

  if (!message) {
    return res.status(400).json({ error: "No message provided" });
  }
  if (message.length > MAX_MESSAGE_CHARS) {
    return res.status(400).json({
      error: `Message too long (max ${MAX_MESSAGE_CHARS} characters)`,
    });
  }

  // history: accept prior USER messages only. Client-supplied assistant turns
  // let a caller forge instructions and bypass the system prompt.
  const history = (Array.isArray(body.history) ? body.history : [])
    .filter(
      (m) =>
        m &&
        m.role === "user" &&
        typeof m.content === "string" &&
        m.content.trim().length > 0,
    )
    .slice(-MAX_HISTORY_ITEMS)
    .map((m) => ({
      role: "user",
      content: m.content.slice(0, MAX_HISTORY_CHARS),
    }));

  const keys = [process.env.GROQ_KEY_1, process.env.GROQ_KEY_2].filter(Boolean);
  if (keys.length === 0) {
    return res.status(500).json({ error: "No API keys configured" });
  }

  const keyIndex = Math.floor(Date.now() / 60000) % keys.length;
  const apiKey = keys[keyIndex];
  const messages = [...history, { role: "user", content: message }];

  try {
    let groqRes = null;
    try {
      groqRes = await callGroq(apiKey, "openai/gpt-oss-120b", messages);
    } catch (err) {
      reportServerError("Groq primary error/timeout", err, { route: "/api/chat" });
    }

    if (groqRes && groqRes.ok) {
      const data = await groqRes.json();
      return res
        .status(200)
        .json({ reply: data.choices?.[0]?.message?.content || "" });
    }

    if (groqRes) {
      const errData = await groqRes.json().catch(() => ({}));
      reportServerError("Groq primary failed", new Error(`${groqRes.status} ${errData.error?.message || ""}`), { route: "/api/chat" });
    }

    // fallback: other key (if any) with a different model
    const fallbackKey = keys[(keyIndex + 1) % keys.length];
    try {
      const retryRes = await callGroq(fallbackKey, "llama-3.3-70b-versatile", messages);
      if (retryRes.ok) {
        const retryData = await retryRes.json();
        return res
          .status(200)
          .json({ reply: retryData.choices?.[0]?.message?.content || "" });
      }
      reportServerError("Groq fallback failed", new Error(`status ${retryRes.status}`), { route: "/api/chat" });
    } catch (err) {
      reportServerError("Groq fallback error/timeout", err, { route: "/api/chat" });
    }

    return res.status(503).json({
      error: "DevAssist is busy right now. Please try again in a moment.",
    });
  } catch (err) {
    reportServerError("DevAssist API error", err, { route: "/api/chat" });
    return res.status(500).json({ error: "Internal server error" });
  }
}
