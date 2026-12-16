// Registers the DevShowcase service worker for offline caching.
(function () {
  "use strict";
  if (!("serviceWorker" in navigator)) return;
  window.addEventListener("load", function () {
    navigator.serviceWorker.register("/sw.js").catch(function () {
      // Offline caching is optional; never break the page if registration fails.
    });
  });
})();
