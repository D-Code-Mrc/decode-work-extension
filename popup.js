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

async function sendClip() {
  var status = document.getElementById("status");
  var send = document.getElementById("send");
  var parsed = decodeWorkUrl.parseWorkBase(document.getElementById("baseUrl").value);
  if (!parsed.ok) {
    status.textContent = decodeWorkUrl.workFailureMessage("invalid-base");
    return;
  }
  document.getElementById("baseUrl").value = parsed.base;
  status.textContent = "Envoi\u2026";
  send.disabled = true;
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
      base: parsed.base,
      body: payload,
    });
    if (!result || !result.ok) {
      status.textContent = (result && result.message) || decodeWorkUrl.workFailureMessage("network", parsed.base);
      return;
    }
    var pageUrl = result.data && typeof result.data.page_url === "string" ? result.data.page_url : "";
    status.textContent = pageUrl ? "Page cr\u00e9\u00e9e : " + pageUrl : "Page cr\u00e9\u00e9e.";
  } catch (err) {
    status.textContent = decodeWorkUrl.workFailureMessage("extension");
  } finally {
    send.disabled = false;
  }
}

document.getElementById("send").addEventListener("click", function () {
  void sendClip();
});

document.getElementById("baseUrl").addEventListener("change", function () {
  var input = document.getElementById("baseUrl");
  var status = document.getElementById("status");
  var parsed = decodeWorkUrl.parseWorkBase(input.value);
  if (!parsed.ok) {
    status.textContent = decodeWorkUrl.workFailureMessage("invalid-base");
    return;
  }
  input.value = parsed.base;
  chrome.runtime.sendMessage({ type: "decode-work-set-base", base: parsed.base }).catch(function () {
    status.textContent = decodeWorkUrl.workFailureMessage("extension");
  });
});

async function init() {
  await Promise.all([loadTabContext(), loadBase()]);
  document.getElementById("baseUrl").disabled = false;
  document.getElementById("send").disabled = false;
}

void init();
