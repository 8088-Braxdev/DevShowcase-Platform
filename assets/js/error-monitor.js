// Lightweight browser error monitor for DevShowcase.
// Sends sanitized errors to /api/log-error. No cookies, no user input, no third-party script.
(function () {
  "use strict";

  if (window.DSErrors) return;

  var sent = 0;
  var MAX_PER_PAGE = 5;
  var seen = Object.create(null);

  function scrub(value, max) {
    return String(value == null ? "" : value)
      .replace(/[\r\n\t]+/g, " ")
      .replace(/([\w.+-]+)@([\w.-]+\.[A-Za-z]{2,})/g, "[email]")
      .replace(/([?&](?:token|code|key|access_token|refresh_token|password)=)[^&\s]+/gi, "$1[redacted]")
      .replace(/[?#].*$/, "")
      .trim()
      .slice(0, max);
  }

  function pagePath() {
    return location.pathname.replace(/\/+$/, "") || "/";
  }

  function report(error, context) {
    try {
      if (sent >= MAX_PER_PAGE) return;
      if (!/^https?:$/.test(location.protocol)) return;

      var name = "Error";
      var message = "";
      var stack = "";

      if (error && typeof error === "object" && "message" in error) {
        name = error.name || "Error";
        message = error.message || "";
        stack = error.stack || "";
      } else {
        message = String(error == null ? "" : error);
      }

      message = scrub(message, 400);
      if (!message || /^Script error\.?$/i.test(message)) return;
      if (/ResizeObserver loop/i.test(message)) return;

      var key = name + ":" + message;
      if (seen[key]) return;
      seen[key] = true;
      sent++;

      var stackLines = String(stack).split("\n");
      var frame = stackLines.length > 1 ? stackLines[1] : "";
      var match = frame.match(/:(\d+):(\d+)\)?\s*$/);
      var source = scrub(frame.replace(/^at\s+/, "").replace(/:(\d+):(\d+)\)?\s*$/, ""), 300);

      fetch("/api/log-error", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        credentials: "omit",
        mode: "same-origin",
        keepalive: true,
        body: JSON.stringify({
          message: message,
          name: scrub(name, 60) || "Error",
          page: pagePath(),
          type: (context && context.type) || "error",
          source: source,
          line: match ? Number(match[1]) : 0,
          col: match ? Number(match[2]) : 0,
          stack: scrub(stack, 1500),
        }),
      }).catch(function () {});
    } catch (_) {
      // Monitoring must never break the page.
    }
  }

  window.addEventListener(
    "error",
    function (event) {
      if (event.target && event.target !== window && event.target.tagName) return;
      report(event.error || event.message, { type: "error" });
    },
    true,
  );

  window.addEventListener("unhandledrejection", function (event) {
    report(event.reason, { type: "unhandledrejection" });
  });

  var originalConsoleError = console.error;
  console.error = function () {
    try {
      var text = Array.prototype.map
        .call(arguments, function (arg) {
          if (arg instanceof Error) return arg.message;
          if (typeof arg === "string") return arg;
          try {
            return JSON.stringify(arg);
          } catch (_) {
            return String(arg);
          }
        })
        .join(" ");
      report(text, { type: "console" });
    } catch (_) {
      // ignore
    }
    return originalConsoleError.apply(console, arguments);
  };

  window.DSErrors = { report: report };
})();
