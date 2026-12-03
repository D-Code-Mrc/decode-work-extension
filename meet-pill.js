/**
 * Pastille Yamada sur meet.google.com.
 * Le POST /api/v1/os/calls/meet-offer part du service worker, après lecture de la base.
 * Corps : { meetUri, source: "extension", dismiss }.
 */

(function () {
  var ROOT_ID = "decode-meet-transcript-pill-root";
  var STYLE_ID = "decode-meet-transcript-pill-style";
  var hiddenUris = new Set();

  function ensureStyles() {
    if (document.getElementById(STYLE_ID)) return;
    var style = document.createElement("style");
    style.id = STYLE_ID;
    style.textContent = [
      "#" + ROOT_ID + " button:hover:not(:disabled){filter:brightness(1.08)}",
      "#" + ROOT_ID + " button:disabled{opacity:0.65;cursor:default}",
      "#" + ROOT_ID + " button:focus-visible{outline:2px solid currentColor;outline-offset:2px}",
    ].join("");
    document.documentElement.appendChild(style);
  }

  function removePill() {
    var node = document.getElementById(ROOT_ID);
    if (node) node.remove();
  }

  function renderPill(meetUri) {
    if (document.getElementById(ROOT_ID)) return;
    ensureStyles();
    var root = document.createElement("div");
    root.id = ROOT_ID;
    root.setAttribute("data-testid", "meet-transcript-pill");
    root.setAttribute("data-meet-uri", meetUri);
    root.style.cssText = [
      "position:fixed",
      "left:50%",
      "bottom:24px",
      "transform:translateX(-50%)",
      "z-index:2147483646",
      "display:flex",
      "flex-wrap:wrap",
      "align-items:center",
      "gap:10px 12px",
      "max-width:min(560px,calc(100vw - 24px))",
      "padding:10px 12px",
      "border-radius:999px",
      "background:rgba(32,33,36,0.92)",
      "color:#fff",
      "font:14px/1.35 system-ui,sans-serif",
      "box-shadow:0 8px 24px rgba(0,0,0,0.35)",
    ].join(";");

    var mark = document.createElement("span");
    mark.textContent = "_d";
    mark.style.cssText =
      "display:grid;place-items:center;width:32px;height:32px;border-radius:8px;background:#111;font-weight:700;flex-shrink:0";

    var copy = document.createElement("div");
    copy.style.flex = "1 1 180px";
    var title = document.createElement("div");
    title.textContent = "Notes Yamada";
    title.style.fontWeight = "600";
    var sub = document.createElement("div");
    sub.textContent = "Les sous-titres de cet appel partent vers le call.";
    sub.style.cssText = "font-size:12px;opacity:0.8;margin-top:2px";
    sub.setAttribute("data-testid", "meet-transcript-pill-status");
    sub.setAttribute("aria-live", "polite");
    copy.appendChild(title);
    copy.appendChild(sub);

    var cta = document.createElement("button");
    cta.type = "button";
    cta.textContent = "Commencer la transcription";
    cta.setAttribute("data-testid", "meet-transcript-pill-cta");
    cta.style.cssText =
      "border:none;border-radius:999px;padding:8px 14px;font:inherit;font-weight:600;cursor:pointer;background:#1a73e8;color:#fff";

    var dismiss = document.createElement("button");
    dismiss.type = "button";
    dismiss.textContent = "\u00d7";
    dismiss.title = "Ne plus proposer pour ce Meet";
    dismiss.setAttribute("aria-label", "Ne plus proposer pour ce Meet");
    dismiss.setAttribute("data-testid", "meet-transcript-pill-dismiss");
    dismiss.style.cssText =
      "width:32px;height:32px;border-radius:999px;border:1px solid rgba(255,255,255,0.25);background:transparent;color:#fff;cursor:pointer;font-size:18px";

    var pauseBtn = document.createElement("button");
    pauseBtn.type = "button";
    pauseBtn.textContent = "Pause";
    pauseBtn.hidden = true;
    pauseBtn.setAttribute("aria-pressed", "false");
    pauseBtn.setAttribute("data-testid", "meet-transcript-pill-pause");
    pauseBtn.style.cssText =
      "border:none;border-radius:999px;padding:8px 12px;font:inherit;cursor:pointer;background:transparent;color:#fff;border:1px solid rgba(255,255,255,0.25)";

    var stopBtn = document.createElement("button");
    stopBtn.type = "button";
    stopBtn.textContent = "Arrêter";
    stopBtn.hidden = true;
    stopBtn.setAttribute("data-testid", "meet-transcript-pill-stop");
    stopBtn.style.cssText =
      "border:none;border-radius:999px;padding:8px 12px;font:inherit;cursor:pointer;background:transparent;color:#fff;border:1px solid rgba(255,255,255,0.25)";

    var close = document.createElement("button");
    close.type = "button";
    close.textContent = "Fermer";
    close.setAttribute("data-testid", "meet-transcript-pill-close");
    close.style.cssText =
      "border:none;background:transparent;color:rgba(255,255,255,0.75);font:inherit;font-size:12px;cursor:pointer";

    function setBusy(busy) {
      cta.disabled = busy;
      dismiss.disabled = busy;
      close.disabled = busy;
    }

    var dot = document.createElement("span");
    dot.setAttribute("data-testid", "meet-transcript-pill-dot");
    dot.hidden = true;
    dot.style.cssText =
      "width:8px;height:8px;border-radius:999px;background:#e07070;display:none;flex:none";

    var crLink = document.createElement("a");
    crLink.hidden = true;
    crLink.setAttribute("data-testid", "meet-transcript-pill-cr");
    crLink.style.cssText = "color:#fff;font:inherit;font-size:13px";

    var held = { callId: null, workBase: null };

    function paintCapture(status) {
      if (status && status.callId) held.callId = status.callId;
      if (status && status.workBase) held.workBase = status.workBase;
      var state = status && status.meetingState ? status.meetingState : "";
      var ended = Boolean(status && status.ended);
      root.setAttribute("data-meeting-state", state);
      if (ended) root.setAttribute("data-hold", "1");
      var terminal = decodeMeetCaptions.pillMeetingLabel(state);
      if (ended) {
        pauseBtn.hidden = true;
        stopBtn.hidden = true;
        var endedCallId = (status && status.callId) || held.callId;
        var endedBase =
          (status && status.workBase) ||
          held.workBase ||
          (globalThis.decodeWorkUrl && decodeWorkUrl.DEFAULT_WORK_BASE);
        var endedHref = decodeMeetCaptions.crCallHref(endedBase, endedCallId);
        if (endedHref) {
          crLink.href = endedHref;
          crLink.textContent = "Terminé, ouvrir le CR";
          crLink.hidden = false;
          sub.textContent = "";
          cta.hidden = true;
          dot.hidden = false;
          dot.style.display = "block";
        }
        return;
      }
      if (terminal) {
        var showDot = terminal.dot === "done";
        dot.hidden = !showDot;
        dot.style.display = showDot ? "block" : "none";
        pauseBtn.hidden = true;
        stopBtn.hidden = true;
        var callId = (status && status.callId) || held.callId;
        var workBase =
          (status && status.workBase) ||
          held.workBase ||
          (globalThis.decodeWorkUrl && decodeWorkUrl.DEFAULT_WORK_BASE);
        var href = showDot ? decodeMeetCaptions.crCallHref(workBase, callId) : "";
        if (href) {
          crLink.href = href;
          crLink.textContent = "Terminé, ouvrir le CR";
          crLink.hidden = false;
          sub.textContent = "";
          cta.hidden = true;
          if (decodeMeetCaptions.shouldHoldPill(state)) root.setAttribute("data-hold", "1");
        } else {
          crLink.hidden = true;
          cta.hidden = false;
          sub.textContent = terminal.text;
          if (showDot) cta.textContent = "Terminé";
        }
        return;
      }
      crLink.hidden = true;
      cta.hidden = false;
      dot.hidden = true;
      dot.style.display = "none";
      var label = decodeMeetCaptions.pillCaptureLabel(status);
      sub.textContent = status && status.paused ? label + " En pause." : label;
    }

    pauseBtn.addEventListener("click", function () {
      if (!globalThis.decodeMeetCapture) return;
      var nextPaused = pauseBtn.getAttribute("aria-pressed") !== "true";
      var result = decodeMeetCapture.setPaused(nextPaused);
      var paused = Boolean(result && result.paused);
      pauseBtn.setAttribute("aria-pressed", paused ? "true" : "false");
      pauseBtn.textContent = paused ? "Reprendre" : "Pause";
    });

    stopBtn.addEventListener("click", function () {
      if (!globalThis.decodeMeetCapture) return;
      stopBtn.disabled = true;
      pauseBtn.disabled = true;
      var pending = decodeMeetCapture.stop("stop");
      if (!pending || !pending.then) return;
      pending.then(function (result) {
        if (result && result.meetingState) {
          paintCapture({ meetingState: result.meetingState, lineCount: 0, lastSyncAt: null });
        }
      });
    });

    function showFailure(text) {
      sub.textContent = text || decodeWorkUrl.workFailureMessage("server");
      setBusy(false);
      cta.textContent = "Commencer la transcription";
    }

    async function post(isDismiss) {
      setBusy(true);
      cta.textContent = "Envoi\u2026";
      var result;
      try {
        result = await chrome.runtime.sendMessage({
          type: "decode-work-post",
          path: decodeWorkUrl.MEET_OFFER_PATH,
          meetUri: meetUri,
          dismiss: Boolean(isDismiss),
        });
      } catch (err) {
        showFailure(decodeWorkUrl.workFailureMessage("extension"));
        return;
      }
      if (!result || typeof result !== "object") {
        showFailure(decodeWorkUrl.workFailureMessage("extension"));
        return;
      }
      if (!result.ok) {
        showFailure(result.message || decodeWorkUrl.workFailureMessage("server"));
        return;
      }
      var follow = decodeMeetCaptions.offerPillAction(result.data);
      if (follow.action === "blocked") {
        showFailure(follow.message);
        cta.textContent = follow.cta || "Commencer la transcription";
        return;
      }
      if (isDismiss || follow.action === "dismiss") {
        hiddenUris.add(meetUri);
        removePill();
        return;
      }
      var callId = follow.action === "start" ? follow.callId : "";
      dismiss.disabled = false;
      close.disabled = false;
      if (!callId || !globalThis.decodeMeetCapture) {
        cta.textContent = "C'est not\u00e9";
        cta.disabled = true;
        sub.textContent = decodeWorkUrl.isPlainServerMessage(result.data && result.data.message)
          ? result.data.message.trim()
          : "C'est not\u00e9.";
        return;
      }
      var started = decodeMeetCapture.start({
        callId: callId,
        consent: true,
        onStatus: function (status) {
          paintCapture(status);
        },
      });
      if (!started || started.ok !== true) {
        showFailure((started && started.message) || decodeMeetCaptions.CAPTIONS_ARM_HINT);
        return;
      }
      held.callId = callId;
      cta.textContent = "Capture en cours";
      cta.disabled = true;
      pauseBtn.hidden = false;
      stopBtn.hidden = false;
      sub.textContent = decodeMeetCaptions.pillCaptureLabel({ lineCount: 0, lastSyncAt: null });
    }

    cta.addEventListener("click", function () {
      void post(false);
    });
    dismiss.addEventListener("click", function () {
      void post(true);
    });
    close.addEventListener("click", function () {
      hiddenUris.add(meetUri);
      removePill();
    });

    root.appendChild(dot);
    root.appendChild(mark);
    root.appendChild(copy);
    root.appendChild(cta);
    root.appendChild(crLink);
    root.appendChild(pauseBtn);
    root.appendChild(stopBtn);
    root.appendChild(dismiss);
    root.appendChild(close);
    document.documentElement.appendChild(root);
  }

  function sync() {
    var heldPill = document.getElementById(ROOT_ID);
    if (heldPill && heldPill.getAttribute("data-hold") === "1") return;
    if (!decodeMeetCaptions.isInsideMeetCall(document)) {
      removePill();
      return;
    }
    var meetUri = decodeWorkUrl.normalizeMeetUri(location.href);
    var existing = document.getElementById(ROOT_ID);
    if (!meetUri || hiddenUris.has(meetUri)) {
      removePill();
      return;
    }
    if (existing && existing.getAttribute("data-meet-uri") === meetUri) return;
    removePill();
    renderPill(meetUri);
  }

  sync();
  var mo = new MutationObserver(function () {
    sync();
  });
  mo.observe(document.documentElement, { childList: true, subtree: false });
  window.addEventListener("popstate", sync);
  setInterval(sync, 4000);
})();
