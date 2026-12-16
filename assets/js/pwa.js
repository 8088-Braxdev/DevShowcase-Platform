// Registers the DevShowcase service worker for offline caching.
(function () {
  "use strict";
  if (!("serviceWorker" in navigator)) return;
  var hadController = !!navigator.serviceWorker.controller;
  var refreshing = false;

  // When a new service worker takes over, reload once so an open installed
  // app picks up the fresh HTML instead of running a stale cached page.
  navigator.serviceWorker.addEventListener("controllerchange", function () {
    if (!hadController || refreshing) return;
    refreshing = true;
    window.location.reload();
  });

  window.addEventListener("load", function () {
    navigator.serviceWorker
      .register("/sw.js")
      .then(function (registration) {
        return registration.update();
      })
      .catch(function () {
        // Offline caching is optional; never break the page if registration fails.
      });
  });
})();
