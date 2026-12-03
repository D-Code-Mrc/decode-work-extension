/**
 * Sous-titres Meet : lecture, dédup, chunks, file hors ligne.
 * Pas de transcription native Google. Fichier classique et CommonJS.
 */

var MEET_CAPTION_CHUNK_SIZE = 4;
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
function acceptVisibleCaptions(queue, visible, at, chunkSize) {
  if (queue.ended || queue.paused) return queue;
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

function captureHeartbeatBody() {
  return { action: "heartbeat" };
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
  return queue;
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

function pillMeetingLabel(meetingState) {
  if (meetingState === "cr_ready" || meetingState === "transcript_ready") {
    return { dot: "done", text: "Terminé, ouvrir le CR" };
  }
  if (meetingState === "failed") return { dot: null, text: "Capture interrompue" };
  if (meetingState === "finishing") return { dot: null, text: "Clôture en cours" };
  return null;
}

function shouldEndCapture(reason) {
  return reason === "pagehide" || reason === "tab-removed" || reason === "stop";
}

function readVisibleCaptions(root) {
  if (!root || typeof root.querySelectorAll !== "function") return [];
  var rows = root.querySelectorAll(".TBMuR, [data-caption-row]");
  var out = [];
  for (var i = 0; i < rows.length; i++) {
    var row = rows[i];
    if (!row || typeof row.querySelector !== "function") continue;
    var speakerEl = row.querySelector(".zs7s8d, [data-caption-speaker]");
    var textEl = row.querySelector(".iTTPOb, [data-caption-text]");
    var speaker = speakerEl && speakerEl.textContent ? speakerEl.textContent : "";
    var text = textEl && textEl.textContent ? textEl.textContent : "";
    if (!captionNorm(text)) continue;
    out.push({ speaker: speaker, text: text });
  }
  return out;
}

function findCaptionRoot(doc) {
  if (!doc || typeof doc.querySelector !== "function") return null;
  return doc.querySelector(".a4cQT, [data-caption-root], [jsname='dsyhDe']");
}

function findCaptionToggle(doc) {
  if (!doc || typeof doc.querySelector !== "function") return null;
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
  pillMeetingLabel: pillMeetingLabel,
  shouldEndCapture: shouldEndCapture,
  readVisibleCaptions: readVisibleCaptions,
  findCaptionRoot: findCaptionRoot,
  armCaptions: armCaptions,
};

if (typeof globalThis !== "undefined") {
  globalThis.decodeMeetCaptions = decodeMeetCaptions;
}

if (typeof module !== "undefined" && module.exports) {
  module.exports = decodeMeetCaptions;
}
