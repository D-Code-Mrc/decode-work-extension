const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const core = require("../meet-captions-core.js");

const rootDir = path.join(__dirname, "..");

function row(speaker, text) {
  return {
    querySelector(sel) {
      if (sel.includes("zs7s8d") || sel.includes("caption-speaker")) return { textContent: speaker };
      if (sel.includes("iTTPOb") || sel.includes("caption-text")) return { textContent: text };
      return null;
    },
  };
}

function captionRoot(rows) {
  return {
    querySelectorAll(sel) {
      if (sel.includes("TBMuR")) return rows;
      return [];
    },
  };
}

function button(attrs) {
  return {
    clicked: false,
    getAttribute(name) {
      return attrs[name] || null;
    },
    click() {
      this.clicked = true;
    },
  };
}

test("parse les lignes locuteur, texte", () => {
  var lines = core.readVisibleCaptions(
    captionRoot([row("Marc", "Bonjour"), row("  ", "   "), row("Léa", "Oui")]),
  );
  assert.deepEqual(lines, [
    { speaker: "Marc", text: "Bonjour" },
    { speaker: "Léa", text: "Oui" },
  ]);
});

test("déduplique locuteur + texte + horodatage", () => {
  var lines = core.dedupeCaptionLines([
    { speaker: "Marc", text: "Bonjour", at: "2026-12-03T14:00:00.000Z" },
    { speaker: " Marc ", text: "Bonjour", at: "2026-12-03T14:00:00.000Z" },
    { speaker: "Marc", text: "Bonjour", at: "2026-12-03T14:00:05.000Z" },
    { speaker: "Léa", text: "", at: "2026-12-03T14:00:06.000Z" },
  ]);
  assert.equal(lines.length, 2);
  assert.equal(lines[0].speaker, "Marc");
  assert.equal(lines[1].at, "2026-12-03T14:00:05.000Z");
});

test("une ligne qui grandit ne crée pas un second chunk", () => {
  var queue = core.emptyCaptureQueue();
  core.acceptVisibleCaptions(queue, [{ speaker: "Marc", text: "Bon" }], "t1", 4);
  core.acceptVisibleCaptions(queue, [{ speaker: "Marc", text: "Bonjour" }], "t2", 4);
  assert.equal(queue.lineCount, 1);
  assert.equal(queue.pending.length, 1);
  assert.equal(queue.pending[0].text, "Bonjour");
  assert.equal(queue.unsent.length, 0);
});

test("scelle des chunks idempotents et garde la file hors ligne", () => {
  var queue = core.emptyCaptureQueue();
  core.acceptVisibleCaptions(
    queue,
    [
      { speaker: "Marc", text: "Un" },
      { speaker: "Léa", text: "Deux" },
      { speaker: "Marc", text: "Trois" },
      { speaker: "Léa", text: "Quatre" },
    ],
    "t1",
    4,
  );
  assert.equal(queue.unsent.length, 1);
  assert.equal(queue.unsent[0].seq, 0);
  assert.equal(queue.unsent[0].source, "meet");
  assert.equal(queue.unsent[0].lines.length, 4);

  core.acceptVisibleCaptions(queue, [{ speaker: "Marc", text: "Un" }], "t1", 4);
  assert.equal(queue.lineCount, 4);

  var stored = core.queueFromStorage(core.queueForStorage(queue));
  assert.equal(stored.unsent.length, 1);
  assert.equal(core.storageKeyForCall("call-1"), "decodeMeetQueue:call-1");

  core.markChunkOffline(stored);
  assert.equal(stored.offline, true);
  assert.equal(stored.unsent[0].seq, 0);
  assert.match(core.pillCaptureLabel(stored), /Hors ligne/);

  core.markChunkPosted(stored, 0, "2026-12-03T14:05:00.000Z");
  assert.equal(stored.unsent.length, 0);
  assert.equal(stored.offline, false);
  assert.equal(stored.lastSyncAt, "2026-12-03T14:05:00.000Z");
  assert.match(core.pillCaptureLabel({ lineCount: 4, lastSyncAt: stored.lastSyncAt }), /4 lignes/);
  assert.match(core.pillCaptureLabel({ lineCount: 1, lastSyncAt: null }), /1 ligne/);
  assert.match(core.pillCaptureLabel({ lineCount: 1, lastSyncAt: null }), /en attente/);
});

test("la fin vide le reste et ne part que sur quitter, onglet ou stop", () => {
  var queue = core.emptyCaptureQueue();
  core.acceptVisibleCaptions(queue, [{ speaker: "Marc", text: "Reste" }], "t1", 4);
  core.flushCaptureQueue(queue);
  assert.equal(queue.unsent.length, 1);
  assert.equal(queue.pending.length, 0);
  assert.equal(core.shouldEndCapture("pagehide"), true);
  assert.equal(core.shouldEndCapture("tab-removed"), true);
  assert.equal(core.shouldEndCapture("stop"), true);
  assert.equal(core.shouldEndCapture("pause"), false);
  assert.equal(core.chunkRequestPath("a b"), "/api/v1/os/calls/a%20b/transcript/chunk");
  assert.equal(core.captureRequestPath("id"), "/api/v1/os/calls/id/capture");
  assert.deepEqual(core.captureStopBody(), { action: "stop" });
  assert.deepEqual(core.captureHeartbeatBody(), { action: "heartbeat" });
  var background = fs.readFileSync(path.join(rootDir, "background.js"), "utf8");
  assert.match(background, /decode-meet-end/);
  assert.match(background, /captureStopBody/);
  assert.match(background, /decode-meet-heartbeat/);
  assert.match(background, /decode-meet-state/);
  assert.deepEqual(core.pillMeetingLabel("cr_ready"), { dot: "done", text: "Terminé, ouvrir le CR" });
  assert.equal(core.pillMeetingLabel("capturing"), null);
  assert.equal(core.pillMeetingLabel("failed").text, "Capture interrompue");
  var pill = fs.readFileSync(path.join(rootDir, "meet-pill.js"), "utf8");
  assert.match(pill, /meet-transcript-pill-pause/);
  assert.match(pill, /meet-transcript-pill-stop/);
  assert.match(pill, /setPaused/);
  assert.match(pill, /stop\("stop"\)/);
  assert.match(pill, /data-meeting-state/);
  assert.equal(pill.includes("\u2014"), false);
});

test("le consentement est requis pour allumer les sous-titres", () => {
  var toggle = button({ "aria-label": "Activer les sous-titres" });
  var doc = {
    querySelector(sel) {
      if (sel.includes("sous-titre") || sel.includes("caption-toggle")) return toggle;
      return null;
    },
  };
  var refused = core.armCaptions(doc, false);
  assert.equal(refused.ok, false);
  assert.equal(refused.reason, "consent");
  assert.equal(toggle.clicked, false);
  var armed = core.armCaptions(doc, true);
  assert.equal(armed.clicked, true);
  var again = button({ "aria-pressed": "true", "aria-label": "Désactiver les sous-titres" });
  var on = core.armCaptions(
    {
      querySelector() {
        return again;
      },
    },
    true,
  );
  assert.equal(on.clicked, false);
  assert.equal(again.clicked, false);
});

test("permissions minimales : storage déjà là, pas de micro ni tabCapture", () => {
  var manifest = JSON.parse(fs.readFileSync(path.join(rootDir, "manifest.json"), "utf8"));
  assert.deepEqual(manifest.permissions, core.PERMISSIONS);
  for (const host of core.HOSTS) {
    assert.equal(manifest.host_permissions.includes(host), true);
  }
  assert.equal(manifest.permissions.includes("tabCapture"), false);
  assert.equal(manifest.permissions.includes("microphone"), false);
  assert.equal(manifest.permissions.includes("tabs"), false);
  var scripts = manifest.content_scripts[0].js;
  assert.equal(scripts.includes("meet-captions-core.js"), true);
  assert.equal(scripts.includes("meet-captions.js"), true);
  assert.equal(manifest.content_scripts[0].matches[0], "https://meet.google.com/*");
  var content = fs.readFileSync(path.join(rootDir, "meet-captions.js"), "utf8");
  assert.match(content, /consent !== true/);
  assert.match(content, /MutationObserver/);
  assert.match(content, /pagehide/);
  assert.equal(content.includes("\u2014"), false);
  assert.equal(content.includes("\u2013"), false);
});
