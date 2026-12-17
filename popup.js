(function () {
  "use strict";

  const State =
    globalThis.YTTitleOnlyState ||
    (typeof require === "function" ? require("./state.js") : undefined);

  function initPopup({ doc, chromeApi }) {
    const storageArea = chromeApi.storage.sync;
    const enabledInput = doc.getElementById("toggle-enabled");
    const titleOnlyInput = doc.getElementById("toggle-title-only");
    const statusBadge = doc.getElementById("status-badge");

    let current = State.normalizeSettings(null);

    function render() {
      enabledInput.checked = current.enabled;
      enabledInput.disabled = false;
      titleOnlyInput.checked = current.titleOnly;
      titleOnlyInput.disabled = !current.enabled;
      statusBadge.textContent = current.enabled ? "Active" : "Paused";
      statusBadge.dataset.state = current.enabled ? "active" : "paused";
    }

    async function update(partial) {
      const previous = current;
      current = State.normalizeSettings({ ...current, ...partial });
      render();
      const result = await State.saveSettings(storageArea, partial);
      if (!result.ok) {
        current = previous;
        render();
      }
      return result;
    }

    const ready = State.loadSettings(storageArea).then((stored) => {
      current = stored;
      render();
      enabledInput.addEventListener("change", () => update({ enabled: enabledInput.checked }));
      titleOnlyInput.addEventListener("change", () =>
        update({ titleOnly: titleOnlyInput.checked })
      );
      return { ...current };
    });

    return { ready, getSettings: () => ({ ...current }) };
  }

  if (typeof module !== "undefined" && module.exports) {
    module.exports = { initPopup };
  } else {
    initPopup({ doc: document, chromeApi: chrome });
  }
})();
