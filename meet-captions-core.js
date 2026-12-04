/**
 * Sous-titres Meet : lecture, dédup, chunks, file hors ligne.
 * Pas de transcription native Google. Fichier classique et CommonJS.
 */

var MEET_CAPTION_CHUNK_SIZE = 4;
var CAPTION_SEEN_MS = 30000;
var PUBLISH_GAP_MS = 500;
var STATE_POLL_MS = 15000;
var CAPTIONS_OFF_MESSAGE =
  "Sous-titres éteints. Dans Meet, clique sur CC en bas, ou sur les trois points puis Sous-titres.";
var CAPTIONS_ARM_HINT =
  "Bouton des sous-titres introuvable. Dans Meet, clique sur CC en bas, ou sur les trois points puis Sous-titres.";
var MEET_CAPTION_PERMISSIONS = ["activeTab", "scripting", "storage", "cookies"];
var MEET_CAPTION_HOSTS = [
  "https://decode-work.fr/*",
  "http://127.0.0.1:3100/*",
  "http://localhost:3100/*",
  "https://meet.google.com/*",
];

function captionNorm(value) {
  return String(value || "").replace(/\s+/g, " ").trim();
}

function captionLineKey(line) {
  return [captionNorm(line.speaker), captionNorm(line.text), String(line.at || "")].join("\n");
}

function dedupeCaptionLines(lines) {
  var seen = {};
  var out = [];
  for (var i = 0; i < lines.length; i++) {
    var line = lines[i];
    if (!line) continue;
    var text = captionNorm(line.text);
    if (!text) continue;
    var next = {
      speaker: captionNorm(line.speaker) || "Inconnu",
      text: text,
      at: String(line.at || ""),
    };
    var key = captionLineKey(next);
    if (seen[key]) continue;
    seen[key] = true;
    out.push(next);
  }
  return out;
}

function emptyCaptureQueue() {
  return {
    nextSeq: 0,
    pending: [],
    unsent: [],
    keys: {},
    lineCount: 0,
    lastSyncAt: null,
    offline: false,
    ended: false,
    paused: false,
    live: null,
    attempt: 0,
    retryAt: 0,
    seenAt: {},
    lastVisible: {},
  };
}

function rememberLine(queue, line) {
  var key = captionLineKey(line);
  if (queue.keys[key]) return false;
  queue.keys[key] = true;
  queue.lineCount += 1;
  return true;
}

function sealPending(queue, chunkSize) {
  var size = chunkSize || MEET_CAPTION_CHUNK_SIZE;
  while (queue.pending.length >= size) {
    var lines = queue.pending.slice(0, size);
    queue.pending = queue.pending.slice(size);
    queue.unsent.push({ seq: queue.nextSeq, lines: lines, source: "meet" });
    queue.nextSeq += 1;
  }
}

/**
 * Snapshot visible (locuteur + texte, sans horodatage).
 * Une ligne qui grandit encore dans `pending` est mise à jour, pas dupliquée.
 */
function linePrefix(speaker, text) {
  return captionNorm(speaker) + "\n" + captionNorm(text) + "\n";
}

function prefixKnown(queue, prefix) {
  var keys = Object.keys(queue.keys || {});
  for (var i = 0; i < keys.length; i++) {
    if (keys[i].indexOf(prefix) === 0) return true;
  }
  return false;
}

function alreadySeen(queue, speaker, text, nowMs) {
  var prefix = linePrefix(speaker, text);
  if (!prefixKnown(queue, prefix)) return false;
  if (!Number.isFinite(nowMs)) return true;
  if (queue.lastVisible && queue.lastVisible[prefix]) return true;
  var at = queue.seenAt && queue.seenAt[prefix];
  return Number.isFinite(at) && nowMs - at < CAPTION_SEEN_MS;
}

function commitFresh(queue, row, stamp, nowMs) {
  var next = {
    speaker: captionNorm(row.speaker) || "Inconnu",
    text: captionNorm(row.text),
    at: String(stamp || ""),
  };
  if (!next.text || !rememberLine(queue, next)) return false;
  queue.pending.push(next);
  if (!queue.seenAt) queue.seenAt = {};
  if (Number.isFinite(nowMs)) queue.seenAt[linePrefix(next.speaker, next.text)] = nowMs;
  return true;
}

function commitRepeats(queue, rows, stamp, nowMs) {
  if (!Number.isFinite(nowMs)) return;
  for (var i = 0; i < rows.length; i++) {
    var row = rows[i];
    if (!row) continue;
    var prefix = linePrefix(row.speaker, row.text);
    if (!prefixKnown(queue, prefix)) continue;
    if (queue.lastVisible && queue.lastVisible[prefix]) continue;
    var at = queue.seenAt && queue.seenAt[prefix];
    if (Number.isFinite(at) && nowMs - at < CAPTION_SEEN_MS) continue;
    commitFresh(queue, row, stamp, nowMs);
  }
}

function markVisible(queue, rows, nowMs) {
  if (!queue.seenAt) queue.seenAt = {};
  var next = {};
  for (var i = 0; i < rows.length; i++) {
    if (!rows[i]) continue;
    var prefix = linePrefix(rows[i].speaker, rows[i].text);
    next[prefix] = true;
    queue.seenAt[prefix] = nowMs;
  }
  queue.lastVisible = next;
}

function commitLine(queue, line, nowMs) {
  var next = {
    speaker: captionNorm(line.speaker) || "Inconnu",
    text: captionNorm(line.text),
    at: String(line.at || ""),
  };
  if (!next.text || alreadySeen(queue, next.speaker, next.text, nowMs)) return false;
  if (!rememberLine(queue, next)) return false;
  queue.pending.push(next);
  if (Number.isFinite(nowMs)) {
    if (!queue.seenAt) queue.seenAt = {};
    queue.seenAt[linePrefix(next.speaker, next.text)] = nowMs;
  }
  return true;
}

var CAPTION_STABLE_MS = 1500;

function acceptTimedCaptions(queue, visible, at, chunkSize, nowMs) {
  var stamp = String(at || new Date(nowMs).toISOString());
  var rows = [];
  for (var i = 0; i < visible.length; i++) {
    var speaker = captionNorm(visible[i] && visible[i].speaker) || "Inconnu";
    var text = captionNorm(visible[i] && visible[i].text);
    if (!text) continue;
    rows.push({ speaker: speaker, text: text });
  }
  commitRepeats(queue, rows, stamp, nowMs);
  var earlier = rows.slice(0, Math.max(0, rows.length - 1));
  for (var e = 0; e < earlier.length; e++) {
    commitLine(queue, { speaker: earlier[e].speaker, text: earlier[e].text, at: stamp }, nowMs);
  }
  var last = rows.length ? rows[rows.length - 1] : null;
  if (queue.live) {
    var grows =
      last &&
      last.speaker === queue.live.speaker &&
      (last.text === queue.live.text || last.text.indexOf(queue.live.text) === 0);
    if (!grows) {
      queue.live.at = stamp;
      commitLine(queue, queue.live, nowMs);
      queue.live = null;
    } else if (last.text !== queue.live.text) {
      queue.live.text = last.text;
      queue.live.at = stamp;
      queue.live.since = nowMs;
    } else if (nowMs - queue.live.since >= CAPTION_STABLE_MS) {
      commitLine(queue, queue.live, nowMs);
      queue.live = null;
    }
  }
  if (!queue.live && last) {
    queue.live = { speaker: last.speaker, text: last.text, at: stamp, since: nowMs };
  }
  if (Number.isFinite(nowMs)) markVisible(queue, rows, nowMs);
  sealPending(queue, chunkSize);
  return queue;
}

function acceptVisibleCaptions(queue, visible, at, chunkSize, nowMs) {
  if (queue.ended || queue.paused) return queue;
  if (Number.isFinite(nowMs)) return acceptTimedCaptions(queue, visible, at, chunkSize, nowMs);
  var stamp = String(at || "");
  for (var i = 0; i < visible.length; i++) {
    var speaker = captionNorm(visible[i] && visible[i].speaker) || "Inconnu";
    var text = captionNorm(visible[i] && visible[i].text);
    if (!text) continue;
    var last = queue.pending.length ? queue.pending[queue.pending.length - 1] : null;
    if (last && last.speaker === speaker && (text === last.text || text.indexOf(last.text) === 0)) {
      if (text === last.text) continue;
      delete queue.keys[captionLineKey(last)];
      queue.lineCount = Math.max(0, queue.lineCount - 1);
      last.text = text;
      last.at = stamp;
      rememberLine(queue, last);
      continue;
    }
    var line = { speaker: speaker, text: text, at: stamp };
    if (!rememberLine(queue, line)) continue;
    queue.pending.push(line);
  }
  sealPending(queue, chunkSize);
  return queue;
}

function flushCaptureQueue(queue) {
  if (queue.live) {
    commitLine(queue, queue.live, Date.now());
    queue.live = null;
  }
  if (queue.pending.length) {
    queue.unsent.push({
      seq: queue.nextSeq,
      lines: queue.pending.slice(),
      source: "meet",
    });
    queue.nextSeq += 1;
    queue.pending = [];
  }
  return queue;
}

function markChunkPosted(queue, seq, syncedAt) {
  queue.unsent = queue.unsent.filter(function (chunk) {
    return chunk.seq !== seq;
  });
  queue.lastSyncAt = syncedAt || queue.lastSyncAt;
  queue.offline = false;
  return queue;
}

function markChunkOffline(queue) {
  queue.offline = true;
  return queue;
}

function chunkRequestPath(callId) {
  return "/api/v1/os/calls/" + encodeURIComponent(callId) + "/transcript/chunk";
}

function captureRequestPath(callId) {
  return "/api/v1/os/calls/" + encodeURIComponent(callId) + "/capture";
}

function captureStopBody() {
  return { action: "stop" };
}

function captureHeartbeatBody(paused) {
  var body = { action: "heartbeat" };
  if (paused === true) body.paused = true;
  return body;
}

function maxSyncAt(current, incoming) {
  if (typeof incoming !== "string" || !incoming) return typeof current === "string" && current ? current : null;
  if (typeof current !== "string" || !current) return incoming;
  return incoming > current ? incoming : current;
}

function applySyncResult(queue, result, stale) {
  var incoming = null;
  if (result && typeof result.lastSyncAt === "string") incoming = result.lastSyncAt;
  if (result && result.queue && typeof result.queue.lastSyncAt === "string") {
    incoming = maxSyncAt(incoming, result.queue.lastSyncAt);
  }
  queue.lastSyncAt = maxSyncAt(queue.lastSyncAt, incoming);
  if (stale || !result || !result.queue) return queue;
  var remote = queueFromStorage(result.queue);
  var seenAt = queue.seenAt;
  var lastVisible = queue.lastVisible;
  var keptSync = queue.lastSyncAt;
  queue.unsent = remote.unsent;
  queue.offline = remote.offline;
  queue.nextSeq = Math.max(queue.nextSeq || 0, remote.nextSeq || 0);
  queue.seenAt = seenAt;
  queue.lastVisible = lastVisible;
  queue.lastSyncAt = maxSyncAt(keptSync, remote.lastSyncAt);
  return queue;
}

function shouldReadCallState(lastAt, nowMs) {
  if (!Number.isFinite(lastAt)) return true;
  return nowMs - lastAt >= STATE_POLL_MS;
}

function storageKeyForCall(callId) {
  return "decodeMeetQueue:" + callId;
}

function queueForStorage(queue) {
  return {
    nextSeq: queue.nextSeq,
    pending: queue.pending,
    unsent: queue.unsent,
    keys: queue.keys,
    lineCount: queue.lineCount,
    lastSyncAt: queue.lastSyncAt,
    offline: queue.offline,
    ended: queue.ended,
    paused: queue.paused,
    live: queue.live,
    attempt: queue.attempt || 0,
    retryAt: queue.retryAt || 0,
    seenAt: queue.seenAt && typeof queue.seenAt === "object" ? queue.seenAt : {},
  };
}

function queueFromStorage(raw) {
  var queue = emptyCaptureQueue();
  if (!raw || typeof raw !== "object") return queue;
  queue.nextSeq = Number.isFinite(raw.nextSeq) ? raw.nextSeq : 0;
  queue.pending = Array.isArray(raw.pending) ? raw.pending : [];
  queue.unsent = Array.isArray(raw.unsent) ? raw.unsent : [];
  queue.keys = raw.keys && typeof raw.keys === "object" ? raw.keys : {};
  queue.lineCount = Number.isFinite(raw.lineCount) ? raw.lineCount : 0;
  queue.lastSyncAt = typeof raw.lastSyncAt === "string" ? raw.lastSyncAt : null;
  queue.offline = raw.offline === true;
  queue.ended = raw.ended === true;
  queue.paused = raw.paused === true;
  queue.live = raw.live && typeof raw.live === "object" ? raw.live : null;
  queue.attempt = Number.isFinite(raw.attempt) ? raw.attempt : 0;
  queue.retryAt = Number.isFinite(raw.retryAt) ? raw.retryAt : 0;
  queue.seenAt = raw.seenAt && typeof raw.seenAt === "object" ? raw.seenAt : {};
  return queue;
}

function meetCodeInUrl(raw) {
  if (typeof raw !== "string") return false;
  return /\/[a-z]{3}-[a-z]{4}-[a-z]{3}(?:[/?#]|$)/i.test(raw) || /\/lookup\/[A-Za-z0-9_-]+/.test(raw);
}

function nextBackoffMs(attempt) {
  var n = Number.isFinite(attempt) ? attempt : 0;
  return Math.min(60000, 1000 * Math.pow(2, Math.min(n, 6)));
}

function formatSyncClock(iso) {
  var date = new Date(iso);
  if (Number.isNaN(date.getTime())) return "en attente";
  var hh = String(date.getHours()).padStart(2, "0");
  var mm = String(date.getMinutes()).padStart(2, "0");
  return hh + ":" + mm;
}

function pillCaptureLabel(input) {
  var count = input && Number.isFinite(input.lineCount) ? input.lineCount : 0;
  var noun = count === 1 ? "ligne" : "lignes";
  var sync = input && input.lastSyncAt ? formatSyncClock(input.lastSyncAt) : "en attente";
  var offline = input && input.offline ? " Hors ligne." : "";
  return "Capture en cours. " + count + " " + noun + ". Dernière synchro " + sync + "." + offline;
}

function pillCtaLabel(input) {
  var state = input && typeof input.meetingState === "string" ? input.meetingState : "";
  if (state === "failed") return { text: "Relancer la capture", disabled: false };
  if (state === "finishing") return { text: "Clôture en cours", disabled: true };
  if (state === "cr_ready" || state === "transcript_ready") return null;
  if ((input && input.capturing === true) || state === "capturing") {
    return { text: "Capture en cours", disabled: true };
  }
  return null;
}

function pillMeetingLabel(meetingState) {
  if (meetingState === "cr_ready" || meetingState === "transcript_ready") {
    return { dot: "done", text: "Terminé, ouvrir le CR" };
  }
  if (meetingState === "failed") return { dot: null, text: "Capture interrompue" };
  if (meetingState === "finishing") return { dot: null, text: "Clôture en cours" };
  return null;
}

function shouldEndCapture(reason) {
  return (
    reason === "pagehide" ||
    reason === "tab-removed" ||
    reason === "stop" ||
    reason === "leave" ||
    reason === "url"
  );
}

function captionRows(root) {
  if (root.children && root.children.length) return root.children;
  if (typeof root.querySelectorAll === "function") return root.querySelectorAll("[data-caption-row]");
  return [];
}

function readVisibleCaptions(root) {
  if (!root) return [];
  var rows = captionRows(root);
  var out = [];
  for (var i = 0; i < rows.length; i++) {
    var row = rows[i];
    if (!row) continue;
    var header = null;
    var body = null;
    if (typeof row.querySelector === "function") {
      header = row.querySelector("[data-caption-speaker]");
      body = row.querySelector("[data-caption-text]");
    }
    if (!header && row.firstElementChild) header = row.firstElementChild;
    var speaker = captionNorm(header && header.textContent);
    var text = "";
    if (body && body !== header) {
      text = captionNorm(body.textContent);
    } else if (header && row.children && row.children.length > 1) {
      var parts = [];
      for (var c = 0; c < row.children.length; c++) {
        if (row.children[c] === header) continue;
        parts.push(row.children[c].textContent || "");
      }
      text = captionNorm(parts.join(" "));
    } else {
      text = captionNorm(row.textContent);
    }
    if (speaker && text.indexOf(speaker) === 0) {
      text = captionNorm(text.slice(speaker.length).replace(/^:/, ""));
    }
    if (!text) continue;
    out.push({ speaker: speaker || "Inconnu", text: text });
  }
  return out;
}

function shouldPublishVisible(lastAt, nowMs) {
  if (!Number.isFinite(lastAt)) return true;
  return nowMs - lastAt >= PUBLISH_GAP_MS;
}

function isStaleSync(latestSeq, seq) {
  return Number(seq) < Number(latestSeq);
}

function offerPillAction(data) {
  if (data && data.status === "blocked") {
    return {
      action: "blocked",
      message: typeof data.message === "string" ? data.message : "",
      cta: "Commencer la transcription",
    };
  }
  if (data && data.status === "dismissed") return { action: "dismiss" };
  if (data && data.callId) return { action: "start", callId: String(data.callId) };
  return { action: "noted", cta: "Commencer la transcription" };
}

function crCallHref(workBase, callId) {
  var base = String(workBase || "").replace(/\/$/, "");
  if (!base || !callId) return "";
  return base + "/calls/" + encodeURIComponent(String(callId));
}

function shouldHoldPill(meetingState) {
  return meetingState === "transcript_ready" || meetingState === "cr_ready";
}

function findCaptionRoot(doc) {
  if (!doc || typeof doc.querySelectorAll !== "function") return null;
  var regions = doc.querySelectorAll("[role='region']");
  for (var i = 0; i < regions.length; i++) {
    var label = String(regions[i].getAttribute ? regions[i].getAttribute("aria-label") || "" : "");
    if (/sous-titres|captions/i.test(label)) return regions[i];
  }
  if (typeof doc.querySelector === "function") return doc.querySelector("[data-caption-root]");
  return null;
}

function isInsideMeetCall(doc) {
  if (!doc || typeof doc.querySelectorAll !== "function") return false;
  var buttons = doc.querySelectorAll("button");
  for (var i = 0; i < buttons.length; i++) {
    var label = String(buttons[i].getAttribute ? buttons[i].getAttribute("aria-label") || "" : "");
    if (/^quitter|^leave call|^leave the call/i.test(label)) return true;
  }
  return false;
}

function findCaptionToggle(doc) {
  if (!doc) return null;
  var exact = ["Activer les sous-titres", "Turn on captions", "Désactiver les sous-titres", "Turn off captions"];
  if (typeof doc.querySelectorAll === "function") {
    var buttons = doc.querySelectorAll("button");
    for (var i = 0; i < buttons.length; i++) {
      var label = String(buttons[i].getAttribute ? buttons[i].getAttribute("aria-label") || "" : "");
      if (exact.indexOf(label) >= 0) return buttons[i];
    }
  }
  if (typeof doc.querySelector !== "function") return null;
  return doc.querySelector(
    "button[aria-label*='sous-titre' i], button[aria-label*='caption' i], [data-caption-toggle]",
  );
}

function captionsAlreadyOn(button) {
  if (!button || typeof button.getAttribute !== "function") return false;
  if (button.getAttribute("aria-pressed") === "true") return true;
  var label = String(button.getAttribute("aria-label") || "").toLowerCase();
  return label.indexOf("désactiver") >= 0 || label.indexOf("turn off") >= 0 || label.indexOf("disable") >= 0;
}

/** "off" si le bouton Meet dit de les allumer, "on" s'ils tournent, "unknown" si le bouton manque. */
function captionsMode(doc) {
  var button = findCaptionToggle(doc);
  if (!button) return "unknown";
  if (captionsAlreadyOn(button)) return "on";
  return "off";
}

/** Vrai seulement si le bouton Meet dit que les sous-titres sont à allumer. */
function captionsAreOff(doc) {
  return captionsMode(doc) === "off";
}

/** N'allume les sous-titres que si le consentement visible a été donné. */
function armCaptions(doc, consent) {
  if (consent !== true) return { ok: false, reason: "consent", clicked: false };
  var button = findCaptionToggle(doc);
  if (!button) return { ok: false, reason: "absent", clicked: false };
  if (captionsAlreadyOn(button)) return { ok: true, reason: "on", clicked: false };
  if (typeof button.click === "function") button.click();
  return { ok: true, reason: "clicked", clicked: true };
}

var decodeMeetCaptions = {
  CHUNK_SIZE: MEET_CAPTION_CHUNK_SIZE,
  CAPTION_SEEN_MS: CAPTION_SEEN_MS,
  PUBLISH_GAP_MS: PUBLISH_GAP_MS,
  STATE_POLL_MS: STATE_POLL_MS,
  CAPTIONS_ARM_HINT: CAPTIONS_ARM_HINT,
  CAPTIONS_OFF_MESSAGE: CAPTIONS_OFF_MESSAGE,
  PERMISSIONS: MEET_CAPTION_PERMISSIONS,
  HOSTS: MEET_CAPTION_HOSTS,
  captionLineKey: captionLineKey,
  dedupeCaptionLines: dedupeCaptionLines,
  emptyCaptureQueue: emptyCaptureQueue,
  acceptVisibleCaptions: acceptVisibleCaptions,
  flushCaptureQueue: flushCaptureQueue,
  markChunkPosted: markChunkPosted,
  markChunkOffline: markChunkOffline,
  chunkRequestPath: chunkRequestPath,
  captureRequestPath: captureRequestPath,
  captureStopBody: captureStopBody,
  captureHeartbeatBody: captureHeartbeatBody,
  storageKeyForCall: storageKeyForCall,
  queueForStorage: queueForStorage,
  queueFromStorage: queueFromStorage,
  pillCaptureLabel: pillCaptureLabel,
  pillCtaLabel: pillCtaLabel,
  pillMeetingLabel: pillMeetingLabel,
  shouldEndCapture: shouldEndCapture,
  readVisibleCaptions: readVisibleCaptions,
  findCaptionRoot: findCaptionRoot,
  isInsideMeetCall: isInsideMeetCall,
  meetCodeInUrl: meetCodeInUrl,
  nextBackoffMs: nextBackoffMs,
  armCaptions: armCaptions,
  captionsMode: captionsMode,
  captionsAreOff: captionsAreOff,
  shouldPublishVisible: shouldPublishVisible,
  isStaleSync: isStaleSync,
  offerPillAction: offerPillAction,
  crCallHref: crCallHref,
  shouldHoldPill: shouldHoldPill,
  maxSyncAt: maxSyncAt,
  applySyncResult: applySyncResult,
  shouldReadCallState: shouldReadCallState,
};

if (typeof globalThis !== "undefined") {
  globalThis.decodeMeetCaptions = decodeMeetCaptions;
}

if (typeof module !== "undefined" && module.exports) {
  module.exports = decodeMeetCaptions;
}
