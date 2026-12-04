const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const core = require("../meet-captions-core.js");

const rootDir = path.join(__dirname, "..");

function row(speaker, text) {
  return {
    querySelector(sel) {
      if (sel.includes("caption-speaker")) return { textContent: speaker };
      if (sel.includes("caption-text")) return { textContent: text };
      return null;
    },
    querySelectorAll() {
      return [];
    },
  };
}

function captionRoot(rows) {
  return {
    children: rows,
    querySelectorAll() {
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
  assert.equal(core.shouldEndCapture("leave"), true);
  assert.equal(core.shouldEndCapture("url"), true);
  assert.equal(core.shouldEndCapture("pause"), false);
  assert.equal(core.nextBackoffMs(0), 1000);
  assert.equal(core.nextBackoffMs(3), 8000);
  assert.equal(core.chunkRequestPath("a b"), "/api/v1/os/calls/a%20b/transcript/chunk");
  assert.equal(core.captureRequestPath("id"), "/api/v1/os/calls/id/capture");
  assert.deepEqual(core.captureStopBody(), { action: "stop" });
  assert.deepEqual(core.captureHeartbeatBody(), { action: "heartbeat" });
  var background = fs.readFileSync(path.join(rootDir, "background.js"), "utf8");
  assert.match(background, /decode-meet-end/);
  assert.match(background, /captureStopBody/);
  assert.match(background, /decode-meet-heartbeat/);
  assert.match(background, /decode-meet-state/);
  assert.match(background, /Capture fermée/);
  assert.match(background, /tabs\.onRemoved/);
  assert.match(background, /nextBackoffMs/);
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
  assert.equal(manifest.version, "0.3.2");
  var pill = fs.readFileSync(path.join(rootDir, "meet-pill.js"), "utf8");
  assert.equal(pill.includes("Yamada pourra utiliser la transcription de ce Meet"), false);
  assert.match(pill, /isInsideMeetCall/);
  assert.match(pill, /\/calls\//);
});

test("3 lignes, pas de doublon partiel, reprise hors ligne, fin", () => {
  var queue = core.emptyCaptureQueue();
  var t0 = Date.parse("2026-12-03T14:00:00.000Z");
  core.acceptVisibleCaptions(
    queue,
    [
      { speaker: "Marc", text: "Bonjour" },
      { speaker: "Léa", text: "Oui" },
      { speaker: "Marc", text: "Bon" },
    ],
    "2026-12-03T14:00:00.000Z",
    4,
    t0,
  );
  core.acceptVisibleCaptions(
    queue,
    [
      { speaker: "Marc", text: "Bonjour" },
      { speaker: "Léa", text: "Oui" },
      { speaker: "Marc", text: "Bonjour tout le monde" },
    ],
    "2026-12-03T14:00:00.400Z",
    4,
    t0 + 400,
  );
  assert.equal(queue.unsent.length, 0);
  assert.equal(queue.pending.filter(function (line) { return line.text === "Bon"; }).length, 0);
  core.acceptVisibleCaptions(queue, [], "2026-12-03T14:00:02.000Z", 4, t0 + 2000);
  var texts = queue.pending.map(function (line) { return line.text; });
  assert.deepEqual(texts, ["Bonjour", "Oui", "Bonjour tout le monde"]);
  var stored = core.queueFromStorage(core.queueForStorage(queue));
  core.markChunkOffline(stored);
  assert.equal(stored.offline, true);
  assert.equal(stored.pending.length, 3);
  core.flushCaptureQueue(stored);
  assert.equal(stored.unsent.length, 1);
  assert.equal(stored.pending.length, 0);
  assert.equal(stored.unsent[0].lines[2].at, "2026-12-03T14:00:02.000Z");
});

test("jsdom lit la région Sous-titres, pas une classe obfusquée", () => {
  var JSDOM = require("jsdom").JSDOM;
  var dom = new JSDOM(
    "<!doctype html><body>" +
      "<button aria-label='Quitter'></button>" +
      "<div role='region' aria-label='Sous-titres'>" +
      "<div><span>Marc</span><span>Bonjour</span></div>" +
      "<div><span>Léa</span><span>Oui</span></div>" +
      "<div><span></span><span>Sans nom</span></div>" +
      "</div>" +
      "<button aria-label='Turn on captions'></button>" +
      "</body>",
  );
  var doc = dom.window.document;
  assert.equal(core.isInsideMeetCall(doc), true);
  var region = core.findCaptionRoot(doc);
  assert.ok(region);
  var lines = core.readVisibleCaptions(region);
  assert.equal(lines.length, 3);
  assert.equal(lines[0].speaker, "Marc");
  assert.equal(lines[0].text, "Bonjour");
  assert.equal(lines[2].speaker, "Inconnu");
  var toggle = { clicked: false, getAttribute: function () { return "Turn on captions"; }, click: function () { this.clicked = true; } };
  var armed = core.armCaptions(
    {
      querySelectorAll: function () { return [toggle]; },
      querySelector: function () { return toggle; },
    },
    true,
  );
  assert.equal(armed.clicked, true);
  var off = { clicked: false, getAttribute: function () { return "Turn off captions"; }, click: function () { this.clicked = true; } };
  var kept = core.armCaptions(
    {
      querySelectorAll: function () { return [off]; },
      querySelector: function () { return off; },
    },
    true,
  );
  assert.equal(kept.clicked, false);
});

test("locuteur = premier bloc, texte sans le nom collé", () => {
  var JSDOM = require("jsdom").JSDOM;
  var dom = new JSDOM(
    "<!doctype html><body><div role='region' aria-label='Sous-titres'>" +
      "<div><div><span>Marc</span><span> André</span><span> Gendre</span></div><div>Bonjour à tous</div></div>" +
      "<div><div>Léa</div><div>Oui, je note.</div></div>" +
      "<div><div><span>Marc</span><span> André</span><span> Gendre</span></div><div>On se revoit jeudi.</div></div>" +
      "</div></body>",
  );
  var lines = core.readVisibleCaptions(core.findCaptionRoot(dom.window.document));
  assert.equal(lines.length, 3);
  assert.equal(lines[0].speaker, "Marc André Gendre");
  assert.equal(lines[0].text, "Bonjour à tous");
  assert.equal(lines[0].text.includes("Marc"), false);
  assert.equal(lines[1].speaker, "Léa");
  assert.equal(lines[1].text, "Oui, je note.");
  assert.equal(lines[1].text.includes("Léa"), false);
  assert.equal(lines[2].speaker, "Marc André Gendre");
  assert.equal(lines[2].text, "On se revoit jeudi.");
  assert.equal(lines[2].text.includes("Gendre"), false);
});

test("Oui de Léa 10 min plus tard compte pour 2 lignes", () => {
  var queue = core.emptyCaptureQueue();
  var t0 = Date.parse("2026-12-03T14:00:00.000Z");
  function at(ms) {
    return new Date(ms).toISOString();
  }
  core.acceptVisibleCaptions(queue, [{ speaker: "Léa", text: "Oui" }], at(t0), 4, t0);
  core.acceptVisibleCaptions(queue, [], at(t0 + 2000), 4, t0 + 2000);
  assert.equal(queue.lineCount, 1);
  core.acceptVisibleCaptions(queue, [{ speaker: "Léa", text: "Oui" }], at(t0 + 10 * 60 * 1000), 4, t0 + 10 * 60 * 1000);
  core.acceptVisibleCaptions(queue, [], at(t0 + 10 * 60 * 1000 + 2000), 4, t0 + 10 * 60 * 1000 + 2000);
  assert.equal(queue.lineCount, 2);
  core.acceptVisibleCaptions(
    queue,
    [{ speaker: "Léa", text: "Oui" }],
    at(t0 + 10 * 60 * 1000 + 5000),
    4,
    t0 + 10 * 60 * 1000 + 5000,
  );
  core.acceptVisibleCaptions(queue, [], at(t0 + 10 * 60 * 1000 + 8000), 4, t0 + 10 * 60 * 1000 + 8000);
  assert.equal(queue.lineCount, 2);
});

test("blocked n'arme pas, et la synchro ignore une réponse plus ancienne", () => {
  var blocked = core.offerPillAction({
    status: "blocked",
    message: "Un call est déjà en cours (« Revue »). Un seul call à la fois.",
  });
  assert.equal(blocked.action, "blocked");
  assert.equal(blocked.cta, "Commencer la transcription");
  assert.match(blocked.message, /Revue/);
  assert.equal(core.offerPillAction({ status: "armed", callId: "abc" }).action, "start");
  assert.equal(core.shouldPublishVisible(1000, 1499), false);
  assert.equal(core.shouldPublishVisible(1000, 1500), true);
  assert.equal(core.PUBLISH_GAP_MS, 500);
  assert.equal(core.STATE_POLL_MS, 15000);
  assert.equal(core.isStaleSync(2, 1), true);
  assert.equal(core.isStaleSync(2, 2), false);
  assert.equal(core.crCallHref("https://decode-work.fr/", "call-1"), "https://decode-work.fr/calls/call-1");
  assert.equal(core.shouldHoldPill("transcript_ready"), true);
  assert.equal(core.shouldHoldPill("capturing"), false);
  assert.equal(
    core.CAPTIONS_OFF_MESSAGE,
    "Sous-titres éteints. Dans Meet, clique sur CC en bas, ou sur les trois points puis Sous-titres.",
  );
  assert.equal(
    core.CAPTIONS_ARM_HINT,
    "Bouton des sous-titres introuvable. Dans Meet, clique sur CC en bas, ou sur les trois points puis Sous-titres.",
  );
  assert.match(core.CAPTIONS_ARM_HINT, /CC/);
  assert.match(core.CAPTIONS_ARM_HINT, /trois points puis Sous-titres/);
  assert.deepEqual(core.pillCtaLabel({ meetingState: "capturing" }), {
    text: "Capture en cours",
    disabled: true,
  });
  assert.deepEqual(core.pillCtaLabel({ capturing: true }), {
    text: "Capture en cours",
    disabled: true,
  });
  assert.deepEqual(core.pillCtaLabel({ meetingState: "failed" }), {
    text: "Relancer la capture",
    disabled: false,
  });
  assert.deepEqual(core.pillCtaLabel({ meetingState: "finishing" }), {
    text: "Clôture en cours",
    disabled: true,
  });
  assert.equal(core.pillCtaLabel({ meetingState: "transcript_ready" }), null);
  var offDoc = {
    querySelectorAll: function () {
      return [{ getAttribute: function () { return "Activer les sous-titres"; } }];
    },
    querySelector: function () { return null; },
  };
  var onDoc = {
    querySelectorAll: function () {
      return [{ getAttribute: function () { return "Désactiver les sous-titres"; } }];
    },
    querySelector: function () { return null; },
  };
  assert.equal(core.captionsAreOff(offDoc), true);
  assert.equal(core.captionsAreOff(onDoc), false);
  assert.equal(core.captionsAreOff({ querySelectorAll: function () { return []; }, querySelector: function () { return null; } }), false);
  var fs = require("node:fs");
  var path = require("node:path");
  var pill = fs.readFileSync(path.join(__dirname, "..", "meet-pill.js"), "utf8");
  var captions = fs.readFileSync(path.join(__dirname, "..", "meet-captions.js"), "utf8");
  var armAt = pill.indexOf("CAPTIONS_ARM_HINT");
  var runningAt = pill.indexOf('cta.textContent = "Capture en cours"');
  assert.ok(armAt > 0);
  assert.ok(runningAt > armAt);
  assert.match(pill, /data-hold/);
  assert.match(pill, /status === "blocked"|follow.action === "blocked"/);
  assert.match(captions, /STATE_POLL_MS/);
  assert.match(captions, /isStaleSync/);
  assert.equal(pill.includes("\u2014"), false);
});

test("une ligne visible à 0, 62 s et 122 s reste une seule ligne", () => {
  var queue = core.emptyCaptureQueue();
  var t0 = Date.parse("2026-12-03T14:00:00.000Z");
  var line = [{ speaker: "Léa", text: "Oui" }];
  core.acceptVisibleCaptions(queue, line, new Date(t0).toISOString(), 4, t0);
  core.acceptVisibleCaptions(queue, line, new Date(t0 + 62000).toISOString(), 4, t0 + 62000);
  core.acceptVisibleCaptions(queue, line, new Date(t0 + 122000).toISOString(), 4, t0 + 122000);
  assert.equal(queue.lineCount, 1);
});

test("lastSyncAt garde le plus récent même si le reste est ignoré", () => {
  var queue = core.emptyCaptureQueue();
  queue.lastSyncAt = "2026-12-03T14:00:05.000Z";
  queue.unsent = [{ seq: 1, lines: [], source: "meet" }];
  core.applySyncResult(
    queue,
    {
      lastSyncAt: "2026-12-03T14:00:09.000Z",
      queue: { unsent: [], lastSyncAt: "2026-12-03T14:00:01.000Z", nextSeq: 4 },
    },
    true,
  );
  assert.equal(queue.lastSyncAt, "2026-12-03T14:00:09.000Z");
  assert.equal(queue.unsent.length, 1);
  assert.equal(queue.nextSeq, 0);
  assert.deepEqual(core.captureHeartbeatBody(true), { action: "heartbeat", paused: true });
  assert.equal(core.shouldReadCallState(1000, 14000), false);
  assert.equal(core.shouldReadCallState(1000, 16000), true);
  assert.equal(core.shouldReadCallState(undefined, 16000), true);
});
