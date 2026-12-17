import { test, describe, beforeEach, afterEach } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, existsSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const require = createRequire(import.meta.url);
const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const readText = (relativePath) => readFileSync(join(ROOT, relativePath), "utf8");

const State = require("../state.js");
const { initContent } = require("../content.js");
const { initPopup } = require("../popup.js");

/*
 * In-memory chrome.storage double that mimics Chrome's callback API:
 * callbacks run asynchronously, failures are reported via runtime.lastError,
 * and set() notifies onChanged listeners with { key: { oldValue, newValue } }.
 */
function createFakeChrome(initial = {}, { getError, setError } = {}) {
  const data = { ...initial };
  const listeners = new Set();
  const heldGets = [];
  let holdGets = false;

  const chromeApi = {
    runtime: { lastError: undefined },
    storage: {
      sync: {
        get(defaults, callback) {
          const respond = () => {
            if (getError) chromeApi.runtime.lastError = { message: getError };
            callback(getError ? undefined : { ...defaults, ...data });
            chromeApi.runtime.lastError = undefined;
          };
          if (holdGets) heldGets.push(respond);
          else queueMicrotask(respond);
        },
        set(items, callback) {
          queueMicrotask(() => {
            if (setError) {
              chromeApi.runtime.lastError = { message: setError };
              callback();
              chromeApi.runtime.lastError = undefined;
              return;
            }
            const changes = {};
            for (const [key, newValue] of Object.entries(items)) {
              changes[key] = { oldValue: data[key], newValue };
              data[key] = newValue;
            }
            callback();
            chromeApi.emitChange(changes, "sync");
          });
        },
      },
      onChanged: {
        addListener: (listener) => listeners.add(listener),
        removeListener: (listener) => listeners.delete(listener),
      },
    },
    data,
    emitChange(changes, areaName) {
      for (const listener of listeners) listener(changes, areaName);
    },
    holdGets() {
      holdGets = true;
    },
    releaseGets() {
      holdGets = false;
      heldGets.splice(0).forEach((respond) => respond());
    },
  };
  return chromeApi;
}

function createFakeInput({ checked = true, disabled = true } = {}) {
  const listeners = [];
  return {
    checked,
    disabled,
    addEventListener(type, listener) {
      if (type === "change") listeners.push(listener);
    },
    toggle() {
      this.checked = !this.checked;
      return Promise.all(listeners.map((listener) => listener()));
    },
  };
}

function createPopupDocument() {
  const elements = {
    "toggle-enabled": createFakeInput(),
    "toggle-title-only": createFakeInput(),
    "status-badge": { textContent: "", dataset: {} },
  };
  return { elements, getElementById: (id) => elements[id] ?? null };
}

let fakeChrome;

beforeEach((t) => {
  fakeChrome = createFakeChrome();
  globalThis.chrome = fakeChrome;
  t.mock.method(console, "warn", () => {});
});

afterEach(() => {
  delete globalThis.chrome;
});

describe("manifest.json", () => {
  const manifest = JSON.parse(readText("manifest.json"));

  test("is a Manifest V3 extension with only the storage permission", () => {
    assert.equal(manifest.manifest_version, 3);
    assert.equal(manifest.name, "YouTube Title Only");
    assert.equal(manifest.version, "1.0.0");
    assert.deepEqual(manifest.permissions, ["storage"]);
    assert.equal(manifest.host_permissions, undefined);
  });

  test("injects styles and scripts at document_start on desktop and mobile YouTube", () => {
    const [contentScript] = manifest.content_scripts;

    assert.equal(manifest.content_scripts.length, 1);
    assert.deepEqual(contentScript.matches, ["https://www.youtube.com/*", "https://m.youtube.com/*"]);
    assert.deepEqual(contentScript.css, ["styles.css"]);
    assert.deepEqual(contentScript.js, ["state.js", "content.js"]);
    assert.equal(contentScript.run_at, "document_start");
  });

  test("references only files that exist", () => {
    const referenced = [
      manifest.action.default_popup,
      ...Object.values(manifest.icons),
      ...Object.values(manifest.action.default_icon),
      ...manifest.content_scripts.flatMap((script) => [...script.css, ...script.js]),
    ];

    const missing = referenced.filter((path) => !existsSync(join(ROOT, path)));

    assert.deepEqual(missing, []);
  });

  test("popup.html references only files that exist", () => {
    const html = readText(manifest.action.default_popup);
    const referenced = [...html.matchAll(/(?:src|href)="([^"]+)"/g)].map((match) => match[1]);

    const missing = referenced.filter((path) => !existsSync(join(ROOT, path)));

    assert.ok(referenced.includes("state.js") && referenced.includes("popup.js"));
    assert.deepEqual(missing, []);
  });
});

describe("icons", () => {
  for (const size of [16, 48, 128]) {
    test(`icon${size}.png is a valid ${size}x${size} PNG`, () => {
      const bytes = readFileSync(join(ROOT, `icons/icon${size}.png`));

      assert.deepEqual([...bytes.subarray(0, 8)], [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
      assert.equal(bytes.toString("ascii", 12, 16), "IHDR");
      assert.equal(bytes.readUInt32BE(16), size);
      assert.equal(bytes.readUInt32BE(20), size);
    });
  }
});

describe("state.js", () => {
  test("defaults to hiding thumbnails in title-only mode", () => {
    assert.deepEqual(State.DEFAULT_SETTINGS, { enabled: true, titleOnly: true });
  });

  test("is exposed on globalThis for extension pages", () => {
    assert.equal(globalThis.YTTitleOnlyState, State);
  });

  test("normalizeSettings keeps booleans, drops unknown keys and fills defaults", () => {
    assert.deepEqual(State.normalizeSettings({ enabled: false, titleOnly: "no", extra: 1 }), {
      enabled: false,
      titleOnly: true,
    });
    assert.deepEqual(State.normalizeSettings(null), { enabled: true, titleOnly: true });
  });

  test("applySettingsToRoot writes on/off data attributes", () => {
    const root = { dataset: {} };

    State.applySettingsToRoot(root, { enabled: false, titleOnly: true });

    assert.deepEqual(root.dataset, { ytHideThumbnails: "off", ytTitleOnly: "on" });
  });

  test("loadSettings returns defaults when nothing is stored", async () => {
    assert.deepEqual(await State.loadSettings(fakeChrome.storage.sync), {
      enabled: true,
      titleOnly: true,
    });
  });

  test("loadSettings returns stored settings, normalized", async () => {
    const storage = createFakeChrome({ enabled: false, titleOnly: "yes" }).storage.sync;

    assert.deepEqual(await State.loadSettings(storage), { enabled: false, titleOnly: true });
  });

  test("loadSettings supports promise-based storage areas", async () => {
    const storage = { get: async () => ({ titleOnly: false }) };

    assert.deepEqual(await State.loadSettings(storage), { enabled: true, titleOnly: false });
  });

  test("loadSettings falls back to defaults and warns on runtime.lastError", async () => {
    fakeChrome = createFakeChrome({ enabled: false }, { getError: "quota" });
    globalThis.chrome = fakeChrome;

    const settings = await State.loadSettings(fakeChrome.storage.sync);

    assert.deepEqual(settings, { enabled: true, titleOnly: true });
    assert.equal(console.warn.mock.callCount(), 1);
  });

  test("loadSettings falls back to defaults when storage throws or is missing", async () => {
    const throwing = {
      get() {
        throw new Error("Extension context invalidated.");
      },
    };

    assert.deepEqual(await State.loadSettings(throwing), { enabled: true, titleOnly: true });
    assert.deepEqual(await State.loadSettings(undefined), { enabled: true, titleOnly: true });
  });

  test("saveSettings stores only known boolean settings", async () => {
    const result = await State.saveSettings(fakeChrome.storage.sync, {
      enabled: false,
      titleOnly: "nope",
      other: true,
    });

    assert.deepEqual(result, { ok: true });
    assert.deepEqual(fakeChrome.data, { enabled: false });
  });

  test("saveSettings reports runtime.lastError without throwing", async () => {
    fakeChrome = createFakeChrome({}, { setError: "MAX_WRITE_OPERATIONS_PER_MINUTE" });
    globalThis.chrome = fakeChrome;

    const result = await State.saveSettings(fakeChrome.storage.sync, { enabled: false });

    assert.equal(result.ok, false);
    assert.match(result.error.message, /MAX_WRITE_OPERATIONS_PER_MINUTE/);
    assert.deepEqual(fakeChrome.data, {});
  });

  test("saveSettings reports a rejected promise-based write", async () => {
    const storage = { set: async () => Promise.reject(new Error("offline")) };

    const result = await State.saveSettings(storage, { titleOnly: false });

    assert.equal(result.ok, false);
    assert.equal(result.error.message, "offline");
  });

  test("extractChangedSettings merges changed keys into the current settings", () => {
    const next = State.extractChangedSettings(
      { titleOnly: { oldValue: true, newValue: false } },
      { enabled: false, titleOnly: true }
    );

    assert.deepEqual(next, { enabled: false, titleOnly: false });
  });

  test("extractChangedSettings resets a removed key to its default", () => {
    const next = State.extractChangedSettings(
      { enabled: { oldValue: false } },
      { enabled: false, titleOnly: false }
    );

    assert.deepEqual(next, { enabled: true, titleOnly: false });
  });

  test("extractChangedSettings returns null when no setting changed", () => {
    assert.equal(State.extractChangedSettings({ unrelated: { newValue: 1 } }, State.DEFAULT_SETTINGS), null);
  });
});

describe("content.js", () => {
  test("applies stored settings to the root element", async () => {
    fakeChrome.data.titleOnly = false;
    const root = { dataset: {} };

    await initContent({ chromeApi: fakeChrome, root }).ready;

    assert.deepEqual(root.dataset, { ytHideThumbnails: "on", ytTitleOnly: "off" });
  });

  test("updates the root element when sync settings change", async () => {
    const root = { dataset: {} };
    await initContent({ chromeApi: fakeChrome, root }).ready;

    fakeChrome.emitChange({ enabled: { oldValue: true, newValue: false } }, "sync");

    assert.deepEqual(root.dataset, { ytHideThumbnails: "off", ytTitleOnly: "on" });
  });

  test("ignores changes from other storage areas", async () => {
    const root = { dataset: {} };
    await initContent({ chromeApi: fakeChrome, root }).ready;

    fakeChrome.emitChange({ enabled: { oldValue: true, newValue: false } }, "local");

    assert.deepEqual(root.dataset, { ytHideThumbnails: "on", ytTitleOnly: "on" });
  });

  test("keeps a change that arrives while the initial load is pending", async () => {
    const root = { dataset: {} };
    fakeChrome.holdGets();
    const content = initContent({ chromeApi: fakeChrome, root });

    fakeChrome.emitChange({ enabled: { oldValue: true, newValue: false } }, "sync");
    fakeChrome.releaseGets();
    await content.ready;

    assert.deepEqual(root.dataset, { ytHideThumbnails: "off", ytTitleOnly: "on" });
  });

  test("stops listening after dispose", async () => {
    const root = { dataset: {} };
    const content = initContent({ chromeApi: fakeChrome, root });
    await content.ready;

    content.dispose();
    fakeChrome.emitChange({ enabled: { oldValue: true, newValue: false } }, "sync");

    assert.equal(root.dataset.ytHideThumbnails, "on");
  });
});

describe("popup.js", () => {
  test("renders stored settings into the switches and status badge", async () => {
    fakeChrome.data.enabled = false;
    const doc = createPopupDocument();

    await initPopup({ doc, chromeApi: fakeChrome }).ready;

    const { "toggle-enabled": enabled, "toggle-title-only": titleOnly, "status-badge": badge } =
      doc.elements;
    assert.equal(enabled.checked, false);
    assert.equal(enabled.disabled, false);
    assert.equal(titleOnly.checked, true);
    assert.equal(titleOnly.disabled, true);
    assert.equal(badge.textContent, "Paused");
    assert.equal(badge.dataset.state, "paused");
  });

  test("turning the master switch off saves it and disables title-only", async () => {
    const doc = createPopupDocument();
    await initPopup({ doc, chromeApi: fakeChrome }).ready;

    await doc.elements["toggle-enabled"].toggle();

    assert.deepEqual(fakeChrome.data, { enabled: false });
    assert.equal(doc.elements["toggle-title-only"].disabled, true);
    assert.equal(doc.elements["status-badge"].textContent, "Paused");
  });

  test("turning the master switch back on re-enables title-only", async () => {
    fakeChrome.data.enabled = false;
    const doc = createPopupDocument();
    await initPopup({ doc, chromeApi: fakeChrome }).ready;

    await doc.elements["toggle-enabled"].toggle();

    assert.deepEqual(fakeChrome.data, { enabled: true });
    assert.equal(doc.elements["toggle-title-only"].disabled, false);
    assert.equal(doc.elements["status-badge"].textContent, "Active");
  });

  test("toggling title-only saves it", async () => {
    const doc = createPopupDocument();
    await initPopup({ doc, chromeApi: fakeChrome }).ready;

    await doc.elements["toggle-title-only"].toggle();

    assert.deepEqual(fakeChrome.data, { titleOnly: false });
    assert.equal(doc.elements["toggle-title-only"].checked, false);
  });

  test("reverts the switch when saving fails", async () => {
    fakeChrome = createFakeChrome({}, { setError: "write failed" });
    globalThis.chrome = fakeChrome;
    const doc = createPopupDocument();
    await initPopup({ doc, chromeApi: fakeChrome }).ready;

    await doc.elements["toggle-enabled"].toggle();

    assert.equal(doc.elements["toggle-enabled"].checked, true);
    assert.equal(doc.elements["status-badge"].textContent, "Active");
  });

  test("a popup toggle updates an open YouTube tab", async () => {
    const root = { dataset: {} };
    await initContent({ chromeApi: fakeChrome, root }).ready;
    const doc = createPopupDocument();
    await initPopup({ doc, chromeApi: fakeChrome }).ready;

    await doc.elements["toggle-title-only"].toggle();

    assert.deepEqual(root.dataset, { ytHideThumbnails: "on", ytTitleOnly: "off" });
  });
});

describe("styles.css", () => {
  const ENABLED = ':root:not([data-yt-hide-thumbnails="off"])';
  const TITLE_ONLY = `${ENABLED}:not([data-yt-title-only="off"])`;

  const css = readText("styles.css");
  const withoutComments = css.replace(/\/\*[\s\S]*?\*\//g, "");
  const rules = [...withoutComments.matchAll(/([^{}]+)\{([^{}]*)\}/g)].map((match) => ({
    selectors: match[1].split(",").map((selector) => selector.trim()),
    body: match[2],
  }));
  const selectors = rules.flatMap((rule) => rule.selectors);
  const hiddenSelectors = rules
    .filter((rule) => /display\s*:\s*none/.test(rule.body))
    .flatMap((rule) => rule.selectors);

  test("has balanced braces and parses into rules", () => {
    const opens = withoutComments.split("{").length - 1;
    const closes = withoutComments.split("}").length - 1;

    assert.equal(opens, closes);
    assert.ok(rules.length > 10);
  });

  test("scopes every selector to the enabled state", () => {
    const unscoped = selectors.filter((selector) => !selector.startsWith(ENABLED));

    assert.deepEqual(unscoped, []);
  });

  test("scopes metadata hiding to title-only mode", () => {
    const metadataTargets = ["ytd-video-meta-block", "#metadata-line", "#channel-info", "#avatar-container", "MetadataSubhead"];

    const misScoped = hiddenSelectors.filter(
      (selector) =>
        metadataTargets.some((target) => selector.includes(target)) && !selector.startsWith(TITLE_ONLY)
    );

    assert.deepEqual(misScoped, []);
    assert.ok(hiddenSelectors.some((selector) => selector.startsWith(TITLE_ONLY)));
  });

  test("hides classic, modern, Shorts, mobile and hover-preview thumbnails", () => {
    const expected = [
      "ytd-thumbnail",
      "ytd-playlist-panel-video-renderer #thumbnail-container",
      "ytd-notification-renderer .thumbnail-container",
      "yt-thumbnail-view-model",
      ".yt-lockup-view-model__content-image",
      ".yt-lockup-view-model-wiz__content-image",
      "ytd-video-preview",
      ".shortsLockupViewModelHostThumbnailContainer",
      "ytm-media-item .media-item-thumbnail-container",
      "ytm-compact-video-renderer .compact-media-item-image",
    ];

    const missing = expected.filter((target) => !hiddenSelectors.includes(`${ENABLED} ${target}`));

    assert.deepEqual(missing, []);
  });

  test("preserves Shorts parent containers that wrap inline titles", () => {
    assert.ok(
      !hiddenSelectors.includes(`${ENABLED} .shortsLockupViewModelHostThumbnailParentContainer`),
      "unconditionally hiding ThumbnailParentContainer would also hide inline Shorts titles"
    );
    assert.ok(
      hiddenSelectors.includes(
        `${ENABLED} .shortsLockupViewModelHostThumbnailParentContainer:not(:has(.shortsLockupViewModelHostInlineMetadata))`
      )
    );
  });

  test("strips end-screen, video-wall and cued poster images", () => {
    for (const target of [
      ".ytp-ce-covering-image",
      ".ytp-videowall-still-image",
      ".ytp-autonav-endscreen-upnext-thumbnail",
      ".ytp-cued-thumbnail-overlay-image",
    ]) {
      const rule = rules.find((candidate) => candidate.selectors.includes(`${ENABLED} ${target}`));
      assert.ok(rule, `missing rule for ${target}`);
      assert.match(rule.body, /background-image:\s*none\s*!important/, target);
      assert.doesNotMatch(rule.body, /display\s*:\s*none/, target);
    }
  });

  test("never hides the player, watch-page metadata, or video titles", () => {
    const protectedTargets = [
      "#movie_player",
      "ytd-player",
      "video.html5-main-video",
      ".html5-video-container",
      ".ytp-tooltip-text",
      "ytd-watch-metadata",
      "#below",
      "ytd-comments",
      "#video-title",
      "__title",
      "OutsideMetadataEndpoint",
      "headline",
    ];

    const offending = hiddenSelectors.filter((selector) =>
      protectedTargets.some((target) => selector.includes(target))
    );

    assert.deepEqual(offending, []);
  });

  test("does not reference the main player at all", () => {
    const playerTargets = ["#movie_player", "ytd-player", "html5-main-video", "html5-video-container"];

    const referenced = playerTargets.filter((target) => withoutComments.includes(target));

    assert.deepEqual(referenced, []);
  });
});
