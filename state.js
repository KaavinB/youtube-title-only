/*
 * Shared settings logic for the content script, the popup, and Node tests.
 * Loaded as a classic script: exposes `globalThis.YTTitleOnlyState` in the
 * browser and `module.exports` under Node.
 */
(function (root) {
  "use strict";

  const LOG_PREFIX = "[YouTube Title Only]";

  const DEFAULT_SETTINGS = Object.freeze({ enabled: true, titleOnly: true });
  const SETTING_KEYS = Object.freeze(Object.keys(DEFAULT_SETTINGS));

  function isSettingKey(key) {
    return SETTING_KEYS.includes(key);
  }

  function normalizeSettings(raw) {
    const source = raw && typeof raw === "object" ? raw : {};
    const settings = {};
    for (const key of SETTING_KEYS) {
      settings[key] = typeof source[key] === "boolean" ? source[key] : DEFAULT_SETTINGS[key];
    }
    return settings;
  }

  function pickKnownSettings(partial) {
    const picked = {};
    if (!partial || typeof partial !== "object") return picked;
    for (const key of SETTING_KEYS) {
      if (typeof partial[key] === "boolean") picked[key] = partial[key];
    }
    return picked;
  }

  function applySettingsToRoot(rootEl, settings) {
    if (!rootEl || !rootEl.dataset) return;
    const normalized = normalizeSettings(settings);
    rootEl.dataset.ytHideThumbnails = normalized.enabled ? "on" : "off";
    rootEl.dataset.ytTitleOnly = normalized.titleOnly ? "on" : "off";
  }

  function readLastError() {
    const runtime = root.chrome && root.chrome.runtime;
    return runtime ? runtime.lastError : undefined;
  }

  function toError(value) {
    if (value instanceof Error) return value;
    const message = value && typeof value.message === "string" ? value.message : String(value);
    return new Error(message);
  }

  /*
   * Calls a chrome.storage method with a callback, while also accepting
   * implementations that return a promise instead. Settles exactly once.
   */
  function callStorage(storageArea, method, argument) {
    return new Promise((resolve, reject) => {
      let settled = false;
      const settle = (error, value) => {
        if (settled) return;
        settled = true;
        if (error) reject(toError(error));
        else resolve(value);
      };

      if (!storageArea || typeof storageArea[method] !== "function") {
        settle(new Error(`storage.${method} is unavailable`));
        return;
      }

      try {
        const returned = storageArea[method](argument, (value) => {
          const lastError = readLastError();
          settle(lastError || null, value);
        });
        if (returned && typeof returned.then === "function") {
          returned.then(
            (value) => settle(null, value),
            (error) => settle(error || new Error(`storage.${method} failed`))
          );
        }
      } catch (error) {
        settle(error);
      }
    });
  }

  /* Resolves to normalized settings; falls back to defaults if storage fails. */
  async function loadSettings(storageArea) {
    try {
      const stored = await callStorage(storageArea, "get", { ...DEFAULT_SETTINGS });
      return normalizeSettings(stored);
    } catch (error) {
      console.warn(`${LOG_PREFIX} Could not load settings, using defaults.`, error);
      return normalizeSettings(null);
    }
  }

  /* Persists known boolean keys from `partial`. Resolves to { ok, error? }; never rejects. */
  async function saveSettings(storageArea, partial) {
    const values = pickKnownSettings(partial);
    if (Object.keys(values).length === 0) return { ok: true };
    try {
      await callStorage(storageArea, "set", values);
      return { ok: true };
    } catch (error) {
      console.warn(`${LOG_PREFIX} Could not save settings.`, error);
      return { ok: false, error };
    }
  }

  /*
   * Returns the new value of every known setting present in a
   * chrome.storage.onChanged `changes` object. A removed key reverts to its default.
   */
  function pickChangedValues(changes) {
    const values = {};
    if (!changes || typeof changes !== "object") return values;
    for (const key of Object.keys(changes)) {
      if (!isSettingKey(key)) continue;
      const change = changes[key];
      const newValue = change && typeof change === "object" ? change.newValue : undefined;
      values[key] = typeof newValue === "boolean" ? newValue : DEFAULT_SETTINGS[key];
    }
    return values;
  }

  /* Returns the merged settings, or null when no known setting changed. */
  function extractChangedSettings(changes, current) {
    const changed = pickChangedValues(changes);
    if (Object.keys(changed).length === 0) return null;
    return normalizeSettings({ ...normalizeSettings(current), ...changed });
  }

  const api = Object.freeze({
    DEFAULT_SETTINGS,
    SETTING_KEYS,
    normalizeSettings,
    applySettingsToRoot,
    loadSettings,
    saveSettings,
    pickChangedValues,
    extractChangedSettings,
  });

  root.YTTitleOnlyState = api;
  if (typeof module !== "undefined" && module.exports) {
    module.exports = api;
  }
})(globalThis);
