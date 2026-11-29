async function loadTabContext() {
  var tabQuery = await chrome.tabs.query({ active: true, currentWindow: true });
  var tab = tabQuery[0];
  if (!tab || !tab.id) return;
  document.getElementById("url").value = tab.url || "";
  document.getElementById("title").value = tab.title || "Capture web";
  try {
    var injected = await chrome.scripting.executeScript({
      target: { tabId: tab.id },
      func: function () {
        var selection = window.getSelection();
        return selection ? selection.toString() : "";
      },
    });
    var result = injected[0] && injected[0].result;
    if (result) document.getElementById("selection").value = result;
  } catch (err) {
    /* pages restreintes */
  }
}

async function loadBase() {
  var input = document.getElementById("baseUrl");
  try {
    var result = await chrome.runtime.sendMessage({ type: "decode-work-get-base" });
    if (result && result.ok && typeof result.base === "string") {
      input.value = result.base;
      return;
    }
  } catch (err) {
    /* base par défaut déjà dans le champ */
  }
  input.value = decodeWorkUrl.DEFAULT_WORK_BASE;
}

var saveInFlight = false;

function setBusy(busy) {
  document.getElementById("saveBase").disabled = busy;
  document.getElementById("send").disabled = busy;
}

function grantPreviewAccess(base) {
  var pattern = decodeWorkUrl.previewPermissionPattern(base);
  if (!pattern) return Promise.resolve(true);
  try {
    return Promise.resolve(chrome.permissions.request({ origins: [pattern] })).then(
      function (granted) {
        return granted === true;
      },
      function () {
        return false;
      }
    );
  } catch (err) {
    return Promise.resolve(false);
  }
}

function persistBase(base) {
  return chrome.runtime.sendMessage({ type: "decode-work-set-base", base: base }).then(
    function (result) {
      if (!result || !result.ok) {
        return {
          ok: false,
          message: (result && result.message) || decodeWorkUrl.workFailureMessage("extension"),
        };
      }
      return result;
    },
    function () {
      return { ok: false, message: decodeWorkUrl.workFailureMessage("extension") };
    }
  );
}

function saveBase() {
  if (saveInFlight) return;
  var input = document.getElementById("baseUrl");
  var status = document.getElementById("status");
  var parsed = decodeWorkUrl.parseWorkBase(input.value);
  if (!parsed.ok) {
    status.textContent = decodeWorkUrl.workFailureMessage("invalid-base");
    return;
  }
  input.value = parsed.base;
  saveInFlight = true;
  setBusy(true);
  grantPreviewAccess(parsed.base).then(function (granted) {
    if (!granted) {
      saveInFlight = false;
      setBusy(false);
      status.textContent = decodeWorkUrl.workFailureMessage("preview-permission");
      return;
    }
    persistBase(parsed.base).then(function (result) {
      saveInFlight = false;
      setBusy(false);
      status.textContent = result.ok
        ? decodeWorkUrl.workFailureMessage("base-saved", parsed.base)
        : result.message;
    });
  });
}

async function sendClip(base) {
  var status = document.getElementById("status");
  status.textContent = "Envoi\u2026";
  setBusy(true);
  var payload = {
    url: document.getElementById("url").value,
    title: document.getElementById("title").value,
    selection: document.getElementById("selection").value,
    note: document.getElementById("note").value,
  };
  try {
    var result = await chrome.runtime.sendMessage({
      type: "decode-work-post",
      path: decodeWorkUrl.CLIP_PATH,
      base: base,
      body: payload,
    });
    if (!result || !result.ok) {
      status.textContent = (result && result.message) || decodeWorkUrl.workFailureMessage("network", base);
      return;
    }
    var pageUrl = result.data && typeof result.data.page_url === "string" ? result.data.page_url : "";
    status.textContent = pageUrl ? "Page cr\u00e9\u00e9e : " + pageUrl : "Page cr\u00e9\u00e9e.";
  } catch (err) {
    status.textContent = decodeWorkUrl.workFailureMessage("extension");
  } finally {
    setBusy(false);
  }
}

document.getElementById("saveBase").addEventListener("click", function () {
  saveBase();
});

document.getElementById("baseUrl").addEventListener("keydown", function (event) {
  if (event.key !== "Enter") return;
  event.preventDefault();
  saveBase();
});

document.getElementById("send").addEventListener("click", function () {
  var status = document.getElementById("status");
  var parsed = decodeWorkUrl.parseWorkBase(document.getElementById("baseUrl").value);
  if (!parsed.ok) {
    status.textContent = decodeWorkUrl.workFailureMessage("invalid-base");
    return;
  }
  document.getElementById("baseUrl").value = parsed.base;
  setBusy(true);
  grantPreviewAccess(parsed.base).then(function (granted) {
    if (!granted) {
      setBusy(false);
      status.textContent = decodeWorkUrl.workFailureMessage("preview-permission");
      return;
    }
    void sendClip(parsed.base);
  });
});

document.getElementById("baseUrl").addEventListener("change", function () {
  if (saveInFlight) return;
  var input = document.getElementById("baseUrl");
  var status = document.getElementById("status");
  var parsed = decodeWorkUrl.parseWorkBase(input.value);
  if (!parsed.ok) {
    status.textContent = decodeWorkUrl.workFailureMessage("invalid-base");
    return;
  }
  input.value = parsed.base;
  var pattern = decodeWorkUrl.previewPermissionPattern(parsed.base);
  if (!pattern) {
    saveBase();
    return;
  }
  chrome.permissions.contains({ origins: [pattern] }).then(
    function (has) {
      if (saveInFlight) return;
      if (has === true) {
        persistBase(parsed.base).then(function (result) {
          status.textContent = result.ok
            ? decodeWorkUrl.workFailureMessage("base-saved", parsed.base)
            : result.message;
        });
        return;
      }
      status.textContent = decodeWorkUrl.workFailureMessage("preview-save");
    },
    function () {
      status.textContent = decodeWorkUrl.workFailureMessage("preview-save");
    }
  );
});

async function init() {
  await Promise.all([loadTabContext(), loadBase()]);
  document.getElementById("baseUrl").disabled = false;
  setBusy(false);
}

void init();
