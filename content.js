/*
 * Content script (document_start). styles.css hides thumbnails by default, so
 * pages are covered before storage responds; this script only mirrors the
 * saved settings onto <html> data attributes and keeps them in sync.
 */
(function () {
  "use strict";

  const State =
    globalThis.YTTitleOnlyState ||
    (typeof require === "function" ? require("./state.js") : undefined);

  function initContent({ chromeApi, root }) {
    const storage = chromeApi.storage;
    let current = State.normalizeSettings(null);
    let loaded = false;
    // Changes that arrive while the initial load is in flight win over its snapshot.
    let pendingChanges = {};

    function apply(settings) {
      current = settings;
      State.applySettingsToRoot(root, current);
    }

    function handleChange(changes, areaName) {
      if (areaName !== "sync") return;
      if (!loaded) {
        Object.assign(pendingChanges, State.pickChangedValues(changes));
        return;
      }
      const next = State.extractChangedSettings(changes, current);
      if (next) apply(next);
    }

    storage.onChanged.addListener(handleChange);

    const ready = State.loadSettings(storage.sync).then((stored) => {
      loaded = true;
      apply(State.normalizeSettings({ ...stored, ...pendingChanges }));
      pendingChanges = {};
      return current;
    });

    return {
      ready,
      getSettings: () => ({ ...current }),
      dispose: () => storage.onChanged.removeListener(handleChange),
    };
  }

  if (typeof module !== "undefined" && module.exports) {
    module.exports = { initContent };
  } else if (globalThis.chrome && chrome.storage && document.documentElement) {
    initContent({ chromeApi: chrome, root: document.documentElement });
  }
})();
