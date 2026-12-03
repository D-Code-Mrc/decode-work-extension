/**
 * Les POST partent d'ici, pas du content script.
 * meet.google.com est un autre site : le cookie decode_work_session (SameSite=Lax)
 * n'est joint que si la requête vient de l'extension et que l'hôte est autorisé.
 * Prod et localhost sont dans host_permissions. Une preview
 * https://<slug>-d-code-mrc.vercel.app est demandée à l'enregistrement
 * (optional_host_permissions, origine précise). credentials: "include"
 * envoie alors le cookie de cette origine.
 */
importScripts("work-url.js", "meet-captions-core.js");

var BASE_KEY = "decodeWorkBaseUrl";
var BASE_VERSION_KEY = "decodeWorkBasePrefVersion";

function fromExtensionPage(sender) {
  return (
    typeof sender.url === "string" &&
    sender.url.indexOf("chrome-extension://" + chrome.runtime.id + "/") === 0
  );
}

function fromMeet(sender) {
  var url = (sender.tab && sender.tab.url) || sender.url || "";
  return url.indexOf("https://meet.google.com/") === 0;
}

async function readStoredBase() {
  var data = await chrome.storage.local.get([BASE_KEY, BASE_VERSION_KEY]);
  var resolved = decodeWorkUrl.resolveStoredWorkBase(data[BASE_KEY], data[BASE_VERSION_KEY]);
  if (resolved.persist) {
    await chrome.storage.local.set({
      decodeWorkBaseUrl: resolved.base,
      decodeWorkBasePrefVersion: decodeWorkUrl.BASE_PREF_VERSION,
    });
  }
  return resolved.base;
}

async function ensurePreviewAccess(base) {
  var pattern = decodeWorkUrl.previewPermissionPattern(base);
  if (!pattern) return { ok: true };
  var candidates = [pattern, base + "/"];
  for (var i = 0; i < candidates.length; i++) {
    try {
      var has = await chrome.permissions.contains({ origins: [candidates[i]] });
      if (has === true) return { ok: true };
    } catch (err) {
      /* motif suivant */
    }
  }
  return {
    ok: false,
    kind: "preview-permission",
    message: decodeWorkUrl.workFailureMessage("preview-permission"),
  };
}

async function dropOtherVercelHosts(keepBase) {
  var keep = decodeWorkUrl.previewPermissionPattern(keepBase);
  try {
    var all = await chrome.permissions.getAll();
    var origins = all && all.origins ? all.origins : [];
    var drop = [];
    for (var i = 0; i < origins.length; i++) {
      if (!decodeWorkUrl.isVercelHostPermission(origins[i])) continue;
      if (keep && decodeWorkUrl.previewBaseFromPermission(origins[i]) === keepBase) continue;
      drop.push(origins[i]);
    }
    if (drop.length) await chrome.permissions.remove({ origins: drop });
  } catch (err) {
    /* l'ancienne preview peut rester autorisée jusqu'au prochain enregistrement */
  }
}

async function storeBase(base) {
  var access = await ensurePreviewAccess(base);
  if (!access.ok) return access;
  await chrome.storage.local.set({
    decodeWorkBaseUrl: base,
    decodeWorkBasePrefVersion: decodeWorkUrl.BASE_PREF_VERSION,
  });
  await dropOtherVercelHosts(base);
  return { ok: true, base: base };
}

async function hasSessionCookie(base) {
  try {
    var cookie = await chrome.cookies.get({
      url: base + "/",
      name: decodeWorkUrl.SESSION_COOKIE,
    });
    return Boolean(cookie);
  } catch (err) {
    return null;
  }
}

function clipBody(raw) {
  function cut(value, max) {
    return typeof value === "string" ? value.slice(0, max) : "";
  }
  var source = raw || {};
  return {
    url: cut(source.url, 2000),
    title: cut(source.title, 500),
    selection: cut(source.selection, 8000),
    note: cut(source.note, 2000),
  };
}

async function readResponse(res) {
  var text = "";
  try {
    text = await res.text();
  } catch (err) {
    return { data: null, notJson: true };
  }
  if (!text) return { data: null, notJson: false };
  try {
    var data = JSON.parse(text);
    if (!data || typeof data !== "object") return { data: null, notJson: true };
    return { data: data, notJson: false };
  } catch (err) {
    return { data: null, notJson: true };
  }
}

function serverMessageOf(data) {
  if (!data) return "";
  if (typeof data.message === "string") return data.message;
  if (typeof data.error === "string") return data.error;
  return "";
}

async function postJson(base, path, body) {
  var access = await ensurePreviewAccess(base);
  if (!access.ok) return access;
  var hasSession = await hasSessionCookie(base);
  var res;
  try {
    res = await fetch(base + path, {
      method: "POST",
      credentials: "include",
      headers: { "Content-Type": "application/json", Accept: "application/json" },
      body: JSON.stringify(body),
    });
  } catch (err) {
    var offline = decodeWorkUrl.classifyWorkResponse({ network: true, base: base });
    return { ok: false, status: null, data: null, kind: offline.kind, message: offline.message };
  }
  var parsed = await readResponse(res);
  var failure = decodeWorkUrl.classifyWorkResponse({
    status: res.status,
    hasSession: hasSession,
    notJson: parsed.notJson,
    serverMessage: serverMessageOf(parsed.data),
    base: base,
  });
  if (!res.ok || parsed.notJson || !parsed.data || parsed.data.ok !== true) {
    if (failure.kind === "ok") {
      failure = decodeWorkUrl.classifyWorkResponse({
        status: res.status >= 400 ? res.status : 400,
        hasSession: hasSession,
        serverMessage: serverMessageOf(parsed.data),
        base: base,
      });
    }
    return {
      ok: false,
      status: res.status,
      data: parsed.data,
      kind: failure.kind,
      message: failure.message,
    };
  }
  return { ok: true, status: res.status, data: parsed.data, kind: "ok", message: "" };
}

async function syncMeetQueue(callId, rawQueue, ending) {
  if (!callId || typeof callId !== "string") {
    return { ok: false, message: "Call manquant." };
  }
  var queue = decodeMeetCaptions.queueFromStorage(rawQueue);
  if (ending) decodeMeetCaptions.flushCaptureQueue(queue);
  var base = await readStoredBase();
  var meetingState = null;
  function takeState(data) {
    if (data && data.call && typeof data.call.meetingState === "string") {
      meetingState = data.call.meetingState;
    }
  }
  var key = decodeMeetCaptions.storageKeyForCall(callId);
  var syncedAt = new Date().toISOString();
  var pending = queue.unsent.slice();
  if (queue.retryAt && Date.now() < queue.retryAt) {
    decodeMeetCaptions.markChunkOffline(queue);
    pending = [];
  }
  for (var i = 0; i < pending.length; i++) {
    var chunk = pending[i];
    var posted = await postJson(base, decodeMeetCaptions.chunkRequestPath(callId), {
      seq: chunk.seq,
      source: "meet",
      lines: chunk.lines,
    });
    if (!posted.ok) {
      var closed = posted.status === 409 && String(posted.message || "").indexOf("Capture fermée") >= 0;
      if (closed) {
        queue.ended = true;
        queue.unsent = [];
        queue.offline = false;
        break;
      }
      queue.attempt = (queue.attempt || 0) + 1;
      queue.retryAt = Date.now() + decodeMeetCaptions.nextBackoffMs(queue.attempt);
      decodeMeetCaptions.markChunkOffline(queue);
      break;
    }
    queue.attempt = 0;
    queue.retryAt = 0;
    takeState(posted.data);
    decodeMeetCaptions.markChunkPosted(queue, chunk.seq, syncedAt);
  }
  var endedOk = false;
  if (ending && !queue.offline) {
    var stopped = await postJson(
      base,
      decodeMeetCaptions.captureRequestPath(callId),
      decodeMeetCaptions.captureStopBody(),
    );
    endedOk = stopped.ok === true;
    if (endedOk) takeState(stopped.data);
    if (!endedOk) decodeMeetCaptions.markChunkOffline(queue);
  }
  if (!meetingState) meetingState = await readMeetingState(base, callId);
  var stored = decodeMeetCaptions.queueForStorage(queue);
  await chrome.storage.local.set({ [key]: stored });
  return {
    ok: ending ? endedOk : !queue.offline,
    offline: queue.offline,
    ended: endedOk,
    queue: stored,
    lineCount: queue.lineCount,
    lastSyncAt: queue.lastSyncAt,
    meetingState: meetingState,
    callId: callId,
    workBase: base,
  };
}

var callStateReadAt = {};
var callStateValue = {};

async function readMeetingState(base, callId) {
  var now = Date.now();
  if (!decodeMeetCaptions.shouldReadCallState(callStateReadAt[callId], now)) {
    return Object.prototype.hasOwnProperty.call(callStateValue, callId) ? callStateValue[callId] : null;
  }
  callStateReadAt[callId] = now;
  try {
    var res = await fetch(base + "/api/v1/os/calls/" + encodeURIComponent(callId), {
      credentials: "include",
      headers: { Accept: "application/json" },
    });
    if (!res.ok) {
      callStateValue[callId] = null;
      return null;
    }
    var data = await res.json();
    var state = data && data.call && typeof data.call.meetingState === "string" ? data.call.meetingState : null;
    callStateValue[callId] = state;
    return state;
  } catch (err) {
    callStateValue[callId] = null;
    return null;
  }
}

async function handleMessage(message, sender) {
  if (!message || sender.id !== chrome.runtime.id) {
    return { ok: false, message: decodeWorkUrl.workFailureMessage("extension") };
  }

  if (message.type === "decode-work-get-base") {
    var current = await readStoredBase();
    return { ok: true, base: current };
  }

  if (message.type === "decode-work-set-base") {
    if (!fromExtensionPage(sender)) {
      return { ok: false, message: decodeWorkUrl.workFailureMessage("extension") };
    }
    var parsed = decodeWorkUrl.parseWorkBase(message.base);
    if (!parsed.ok) {
      return { ok: false, kind: "invalid-base", message: decodeWorkUrl.workFailureMessage("invalid-base") };
    }
    return storeBase(parsed.base);
  }

  if (message.type === "decode-meet-state") {
    if (!fromMeet(sender)) {
      return { ok: false, message: decodeWorkUrl.workFailureMessage("extension") };
    }
    var stateBase = await readStoredBase();
    var state = await readMeetingState(stateBase, message.callId);
    return { ok: state !== null, meetingState: state };
  }

  if (message.type === "decode-meet-heartbeat") {
    if (!fromMeet(sender)) {
      return { ok: false, message: decodeWorkUrl.workFailureMessage("extension") };
    }
    var beatBase = await readStoredBase();
    return postJson(
      beatBase,
      decodeMeetCaptions.captureRequestPath(message.callId),
      decodeMeetCaptions.captureHeartbeatBody(message.paused === true),
    );
  }

  if (message.type === "decode-meet-sync" || message.type === "decode-meet-end") {
    if (!fromMeet(sender)) {
      return { ok: false, message: decodeWorkUrl.workFailureMessage("extension") };
    }
    if (sender.tab && sender.tab.id != null && message.callId) {
      var tabKey = "decodeMeetTab:" + sender.tab.id;
      var tabMeta = {};
      tabMeta[tabKey] = { callId: message.callId };
      await chrome.storage.local.set(tabMeta);
    }
    return syncMeetQueue(message.callId, message.queue, message.type === "decode-meet-end");
  }

  if (message.type !== "decode-work-post") {
    return { ok: false, message: decodeWorkUrl.workFailureMessage("extension") };
  }

  var base;
  if (typeof message.base === "string" && message.base.trim()) {
    if (!fromExtensionPage(sender)) {
      return { ok: false, message: decodeWorkUrl.workFailureMessage("extension") };
    }
    var explicit = decodeWorkUrl.parseWorkBase(message.base);
    if (!explicit.ok) {
      return { ok: false, kind: "invalid-base", message: decodeWorkUrl.workFailureMessage("invalid-base") };
    }
    var storedExplicit = await storeBase(explicit.base);
    if (!storedExplicit.ok) return storedExplicit;
    base = storedExplicit.base;
  } else {
    base = await readStoredBase();
  }

  if (message.path === decodeWorkUrl.MEET_OFFER_PATH) {
    if (!fromMeet(sender)) {
      return { ok: false, message: decodeWorkUrl.workFailureMessage("extension") };
    }
    var offer = decodeWorkUrl.meetOfferBody(message.meetUri, message.dismiss);
    if (!offer) {
      return { ok: false, kind: "server", message: "Cette page n'est pas un lien Google Meet utilisable." };
    }
    return postJson(base, decodeWorkUrl.MEET_OFFER_PATH, offer);
  }

  if (message.path === decodeWorkUrl.CLIP_PATH) {
    if (!fromExtensionPage(sender)) {
      return { ok: false, message: decodeWorkUrl.workFailureMessage("extension") };
    }
    return postJson(base, decodeWorkUrl.CLIP_PATH, clipBody(message.body));
  }

  return { ok: false, kind: "not-found", message: decodeWorkUrl.workFailureMessage("not-found", base) };
}

chrome.runtime.onMessage.addListener(function (message, sender, sendResponse) {
  handleMessage(message, sender)
    .then(sendResponse)
    .catch(function () {
      sendResponse({
        ok: false,
        status: null,
        data: null,
        kind: "network",
        message: decodeWorkUrl.workFailureMessage("network"),
      });
    });
  return true;
});

if (typeof chrome !== "undefined" && chrome.tabs && chrome.tabs.onRemoved) {
  chrome.tabs.onRemoved.addListener(function (tabId) {
    var tabKey = "decodeMeetTab:" + tabId;
    chrome.storage.local.get(tabKey).then(function (stored) {
      var meta = stored && stored[tabKey];
      if (!meta || !meta.callId) return null;
      var queueKey = decodeMeetCaptions.storageKeyForCall(meta.callId);
      return chrome.storage.local.get(queueKey).then(function (all) {
        return syncMeetQueue(meta.callId, all[queueKey], true).then(function () {
          return chrome.storage.local.remove(tabKey);
        });
      });
    });
  });
}
