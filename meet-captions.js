/**
 * Content script Meet : consentement visible, sous-titres, MutationObserver.
 * Les POST partent du service worker (file chrome.storage.local).
 */
(function () {
  var core = globalThis.decodeMeetCaptions;
  var active = null;

  function statusOf(queue) {
    return {
      lineCount: queue.lineCount,
      lastSyncAt: queue.lastSyncAt,
      offline: queue.offline,
      paused: queue.paused,
      ended: queue.ended,
      meetingState: active ? active.meetingState : null,
      callId: active ? active.callId : null,
      workBase: active ? active.workBase : null,
      captionsOff: active ? active.captionsOff === true : false,
    };
  }

  function emitStatus(queue) {
    if (!active || typeof active.onStatus !== "function") return;
    active.onStatus(statusOf(queue));
  }

  function send(message) {
    if (!globalThis.chrome || !chrome.runtime || !chrome.runtime.sendMessage) {
      return Promise.resolve({ ok: false, offline: true });
    }
    return chrome.runtime.sendMessage(message);
  }

  function publishVisible() {
    if (!active || active.paused || active.ended) return;
    var now = Date.now();
    if (!core.shouldPublishVisible(active.lastPublishAt, now)) return;
    var root = active.root || core.findCaptionRoot(document);
    if (!root) return;
    active.root = root;
    active.lastPublishAt = now;
    var seq = (active.syncSeq = (active.syncSeq || 0) + 1);
    var visible = core.readVisibleCaptions(root);
    var queue = core.acceptVisibleCaptions(active.queue, visible, new Date().toISOString(), undefined, now);
    active.queue = queue;
    send({
      type: "decode-meet-sync",
      callId: active.callId,
      queue: core.queueForStorage(queue),
    }).then(function (result) {
      if (!active) return;
      var stale = core.isStaleSync(active.syncSeq, seq);
      if (!stale && result && result.meetingState) active.meetingState = result.meetingState;
      core.applySyncResult(active.queue, result, stale || !result || !result.queue);
      if (!stale && (!result || !result.queue)) core.markChunkOffline(active.queue);
      emitStatus(active.queue);
    });
  }

  function noteCaptions() {
    if (!active || typeof core.captionsAreOff !== "function") return;
    var off = core.captionsAreOff(document) === true;
    if (active.captionsOff === off) return;
    active.captionsOff = off;
    emitStatus(active.queue);
  }

  function watchRoot() {
    if (!active) return;
    var root = core.findCaptionRoot(document);
    if (!root) return;
    if (active.root === root && active.observer) return;
    if (active.observer) active.observer.disconnect();
    active.root = root;
    active.observer = new MutationObserver(function () {
      publishVisible();
    });
    active.observer.observe(root, { childList: true, subtree: true, characterData: true });
    publishVisible();
  }

  function start(opts) {
    if (!opts || opts.consent !== true || !opts.callId) {
      return { ok: false, reason: "consent" };
    }
    if (active && active.observer) active.observer.disconnect();
    if (active && active.timer) clearInterval(active.timer);
    if (active && active.heartbeat) clearInterval(active.heartbeat);
    if (active && active.stateTimer) clearInterval(active.stateTimer);
    var captions = core.armCaptions(document, true);
    if (!captions || captions.ok !== true) {
      return { ok: false, reason: "captions", message: core.CAPTIONS_ARM_HINT };
    }
    active = {
      callId: String(opts.callId),
      queue: core.emptyCaptureQueue(),
      paused: false,
      ended: false,
      root: null,
      observer: null,
      timer: null,
      onStatus: opts.onStatus,
      captionsOff: false,
    };
    watchRoot();
    noteCaptions();
    send({ type: "decode-work-get-base" }).then(function (result) {
      if (active && result && result.base) active.workBase = result.base;
    });
    active.timer = setInterval(function () {
      if (active && !active.ended && !core.meetCodeInUrl(location.href)) {
        void stop("url");
        return;
      }
      if (!active || active.ended) return;
      if (!active.root) watchRoot();
      else publishVisible();
      noteCaptions();
    }, 2000);
    active.stateTimer = setInterval(function () {
      if (!active || active.ended) return;
      send({ type: "decode-meet-state", callId: active.callId }).then(function (result) {
        if (!active || !result || !result.meetingState) return;
        active.meetingState = result.meetingState;
        emitStatus(active.queue);
      });
    }, core.STATE_POLL_MS);
    active.heartbeat = setInterval(function () {
      if (!active || active.ended) return;
      void send({
        type: "decode-meet-heartbeat",
        callId: active.callId,
        paused: active.paused === true,
      });
    }, 60000);
    return { ok: true, captions: captions, captionsOff: active.captionsOff === true };
  }

  function setPaused(paused) {
    if (!active || active.ended) return { ok: false };
    active.paused = paused === true;
    active.queue.paused = active.paused;
    emitStatus(active.queue);
    return { ok: true, paused: active.paused };
  }

  function isAutoEnd(reason) {
    return reason === "leave" || reason === "pagehide" || reason === "url";
  }

  function isFinalMeetingState(state) {
    return state === "transcript_ready" || state === "cr_ready" || state === "failed";
  }

  function applyEndResult(result) {
    if (!active) return;
    if (result && result.meetingState) active.meetingState = result.meetingState;
    if (result && result.callId) active.callId = result.callId;
    if (result && result.workBase) active.workBase = result.workBase;
    emitStatus(active.queue);
  }

  function rereadFinal(result) {
    var left = 3;
    function once() {
      if (!active || left <= 0 || isFinalMeetingState(active.meetingState)) {
        return Promise.resolve(result);
      }
      left -= 1;
      return new Promise(function (resolve) {
        setTimeout(resolve, 3000);
      }).then(function () {
        if (!active) return result;
        return send({ type: "decode-meet-state", callId: active.callId }).then(function (read) {
          applyEndResult(read);
          return once();
        });
      });
    }
    return once();
  }

  function stop(reason) {
    if (!active) return Promise.resolve({ ok: false });
    var why = reason || "stop";
    active.ended = true;
    active.queue.ended = true;
    if (active.observer) active.observer.disconnect();
    if (active.timer) clearInterval(active.timer);
    if (active.heartbeat) clearInterval(active.heartbeat);
    if (active.stateTimer) clearInterval(active.stateTimer);
    core.flushCaptureQueue(active.queue);
    var callId = active.callId;
    var chunks = active.queue.unsent.slice();
    emitStatus(active.queue);
    var pending = send({
      type: "decode-meet-end",
      callId: callId,
      reason: why,
      queue: core.queueForStorage(active.queue),
      chunks: chunks,
    }).then(function (result) {
      applyEndResult(result);
      return result;
    });
    if (!isAutoEnd(why)) return pending;
    return pending.then(function (result) {
      if (active && isFinalMeetingState(active.meetingState)) return result;
      return rereadFinal(result);
    });
  }

  globalThis.decodeMeetCapture = {
    start: start,
    setPaused: setPaused,
    stop: stop,
  };

  document.addEventListener(
    "click",
    function (event) {
      if (!active || active.ended) return;
      var node = event.target && event.target.closest ? event.target.closest("button") : null;
      if (!node) return;
      var label = node.getAttribute("aria-label") || "";
      if (/^quitter|^leave call|^leave the call/i.test(label)) void stop("leave");
    },
    true,
  );

  window.addEventListener("pagehide", function () {
    if (!active || active.ended) return;
    if (!core.shouldEndCapture("pagehide")) return;
    void stop("pagehide");
  });
})();
