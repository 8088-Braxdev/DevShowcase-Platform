#!/usr/bin/env node
// Static checks for DevShowcase. No dependencies; run with: node scripts/check.mjs
import { spawnSync } from "node:child_process";
import { existsSync, readFileSync, readdirSync, statSync } from "node:fs";
import { dirname, join, relative } from "node:path";
import { fileURLToPath } from "node:url";
import vm from "node:vm";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const errors = [];
let checkedHtml = 0;
let checkedInlineScripts = 0;

function rel(file) {
  return relative(root, file).replaceAll("\\", "/");
}

function fail(file, message) {
  errors.push(`${rel(file)}: ${message}`);
}

function parseJson(file) {
  try {
    return JSON.parse(readFileSync(file, "utf8"));
  } catch (err) {
    fail(file, `invalid JSON (${err.message})`);
    return null;
  }
}

function listFiles(dir, extensions) {
  const out = [];
  if (!existsSync(dir)) return out;
  for (const name of readdirSync(dir)) {
    const full = join(dir, name);
    if (statSync(full).isDirectory()) out.push(...listFiles(full, extensions));
    else if (extensions.some((ext) => name.endsWith(ext))) out.push(full);
  }
  return out;
}

function checkJsonConfigs() {
  const manifestPath = join(root, "manifest.webmanifest");
  const manifest = parseJson(manifestPath);
  if (manifest) {
    for (const icon of manifest.icons || []) {
      if (!icon.src || !existsSync(join(root, icon.src.replace(/^\/+/, "")))) {
        fail(manifestPath, `missing manifest icon ${icon.src}`);
      }
    }
  }

  const vercelPath = join(root, "vercel.json");
  const vercel = parseJson(vercelPath);
  if (vercel) {
    const redirect = (vercel.redirects || []).find((r) => r.source === "/dashboard");
    if (!redirect || redirect.destination !== "/devshowcase-dashboard.html") {
      fail(vercelPath, "missing /dashboard redirect to /devshowcase-dashboard.html");
    }
    const globalHeaders = (vercel.headers || []).find((h) => h.source === "/(.*)");
    const headers = new Map(
      (globalHeaders?.headers || []).map((h) => [h.key.toLowerCase(), h.value]),
    );
    const csp = headers.get("content-security-policy");
    if (!csp) {
      fail(vercelPath, "missing Content-Security-Policy header");
    } else {
      if (!csp.includes("default-src 'self'")) fail(vercelPath, "CSP missing default-src 'self'");
      if (!csp.includes("frame-ancestors 'none'")) fail(vercelPath, "CSP missing frame-ancestors 'none'");
      if (csp.includes("'unsafe-eval'")) fail(vercelPath, "CSP must not allow 'unsafe-eval'");
    }
    for (const required of [
      "strict-transport-security",
      "x-content-type-options",
      "x-frame-options",
      "referrer-policy",
    ]) {
      if (!headers.has(required)) fail(vercelPath, `missing ${required} header`);
    }
  }
}

function checkHtml() {
  const htmlFiles = listFiles(root, [".html"]).filter((file) => dirname(file) === root);
  for (const file of htmlFiles) {
    checkedHtml++;
    const html = readFileSync(file, "utf8");

    if (!html.includes("/assets/js/error-monitor.js")) {
      fail(file, "missing /assets/js/error-monitor.js include");
    }
    if (!html.includes('rel="manifest"')) {
      fail(file, 'missing manifest link (rel="manifest")');
    }

    const popup = html.match(/\b(?:alert|confirm|prompt)\s*\(/);
    if (popup) {
      fail(file, "browser popup call found; use an in-app dialog");
    }

    const scriptRe = /<script\b([^>]*)>([\s\S]*?)<\/script>/gi;
    let scriptMatch;
    let inlineIndex = 0;
    while ((scriptMatch = scriptRe.exec(html))) {
      const attrs = scriptMatch[1];
      if (/\bsrc\s*=/.test(attrs)) continue;
      inlineIndex++;
      checkedInlineScripts++;
      try {
        new vm.Script(scriptMatch[2], { filename: `${rel(file)}#inline-${inlineIndex}` });
      } catch (err) {
        fail(file, `inline script ${inlineIndex} syntax error: ${err.message}`);
      }
    }

    const refRe = /<(?:script|link)\b[^>]*?\b(?:src|href)=["'](\/[^"']*)["'][^>]*>/gi;
    let refMatch;
    while ((refMatch = refRe.exec(html))) {
      const raw = refMatch[1].split(/[?#]/)[0];
      if (raw.startsWith("//")) continue;
      const path = raw === "/" ? "index.html" : raw.replace(/^\/+/, "");
      if (!existsSync(join(root, path))) {
        fail(file, `missing local asset /${path}`);
      }
    }
  }
}

function checkJsSyntax() {
  const browserScripts = [
    ...listFiles(join(root, "assets", "js"), [".js"]),
    ...(existsSync(join(root, "sw.js")) ? [join(root, "sw.js")] : []),
  ];
  for (const file of browserScripts) {
    try {
      new vm.Script(readFileSync(file, "utf8"), { filename: rel(file) });
    } catch (err) {
      fail(file, `syntax error: ${err.message}`);
    }
  }

  const moduleFiles = [
    ...listFiles(join(root, "api"), [".js"]),
    ...listFiles(join(root, "lib"), [".js"]),
  ];
  for (const file of moduleFiles) {
    const result = spawnSync(process.execPath, ["--check", file], { encoding: "utf8" });
    if (result.status !== 0) {
      fail(file, `syntax error: ${(result.stderr || result.stdout || "").trim().split("\n")[0]}`);
    }
  }
}

function checkServiceWorker() {
  const pwaPath = join(root, "assets", "js", "pwa.js");
  const swPath = join(root, "sw.js");
  if (!existsSync(pwaPath) && !existsSync(swPath)) return;

  if (!existsSync(pwaPath) || !existsSync(swPath)) {
    fail(root, "pwa.js and sw.js must exist together");
    return;
  }

  const htmlFiles = listFiles(root, [".html"]).filter((file) => dirname(file) === root);
  for (const file of htmlFiles) {
    if (!readFileSync(file, "utf8").includes("/assets/js/pwa.js")) {
      fail(file, "missing /assets/js/pwa.js include");
    }
  }

  const sw = readFileSync(swPath, "utf8");
  const match = sw.match(/const\s+PRECACHE\s*=\s*\[([\s\S]*?)\];/);
  if (!match) {
    fail(swPath, "could not find PRECACHE array");
    return;
  }
  const paths = [...match[1].matchAll(/["']([^"']+)["']/g)].map((m) => m[1]);
  if (paths.length === 0) fail(swPath, "PRECACHE array is empty");
  for (const path of paths) {
    if (!path.startsWith("/")) {
      fail(swPath, `precache path must start with /: ${path}`);
      continue;
    }
    const file = path === "/" ? "index.html" : path.replace(/^\/+/, "");
    if (!existsSync(join(root, file))) fail(swPath, `precache path does not exist: ${path}`);
  }
}

checkJsonConfigs();
checkHtml();
checkJsSyntax();
checkServiceWorker();

if (errors.length > 0) {
  console.error(`Checks failed (${errors.length}):`);
  for (const error of errors) console.error(`  - ${error}`);
  process.exit(1);
}

console.log(
  `All checks passed: ${checkedHtml} HTML pages, ${checkedInlineScripts} inline scripts, JSON configs, JS syntax.`,
);
