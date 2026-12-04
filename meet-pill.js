/**
 * Pastille Yamada sur meet.google.com.
 * Le POST /api/v1/os/calls/meet-offer part du service worker, après lecture de la base.
 * Corps : { meetUri, source: "extension", dismiss }.
 */

(function () {
  var ROOT_ID = "decode-meet-transcript-pill-root";
  var DOCK_ID = "decode-meet-transcript-pill-dock";
  var STYLE_ID = "decode-meet-transcript-pill-style";
  var MIN_KEY = "decodeMeetPillMinimized";
  var IDLE_STATUS = "Les sous-titres de cet appel partent vers le call.";
  var hiddenUris = new Set();

  function readMinimized() {
    try {
      return window.sessionStorage.getItem(MIN_KEY) === "1";
    } catch (err) {
      return false;
    }
  }

  function writeMinimized(on) {
    try {
      if (on) window.sessionStorage.setItem(MIN_KEY, "1");
      else window.sessionStorage.removeItem(MIN_KEY);
    } catch (err) {
      /* sessionStorage indisponible : l'état réduit reste pour cette passe */
    }
  }

  function ensureStyles() {
    if (document.getElementById(STYLE_ID)) return;
    var style = document.createElement("style");
    style.id = STYLE_ID;
    style.textContent = [
      "#" + ROOT_ID + " button:hover:not(:disabled){filter:brightness(1.08)}",
      "#" + ROOT_ID + " button:disabled{opacity:0.65;cursor:default}",
      "#" + ROOT_ID + " button:focus-visible{outline:2px solid currentColor;outline-offset:2px}",
      "#" + ROOT_ID + ":focus-visible{outline:2px solid currentColor;outline-offset:2px}",
    ].join("");
    document.documentElement.appendChild(style);
  }

  function removePill() {
    var node = document.getElementById(ROOT_ID);
    if (node) node.remove();
    var dock = document.getElementById(DOCK_ID);
    if (dock) dock.remove();
  }

  function refreshCaptionHint() {
    var pill = document.getElementById(ROOT_ID);
    if (!pill || pill.getAttribute("data-hold") === "1") return;
    if (pill.getAttribute("data-meeting-state")) return;
    var sub = pill.querySelector("[data-testid='meet-transcript-pill-status']");
    var cta = pill.querySelector("[data-testid='meet-transcript-pill-cta']");
    if (!sub || !cta) return;
    if (cta.textContent === "Envoi\u2026") return;
    var mode = decodeMeetCaptions.captionsMode(document);
    if (mode === "off") {
      sub.textContent = decodeMeetCaptions.CAPTIONS_OFF_MESSAGE;
      return;
    }
    if (mode === "on" && sub.textContent === decodeMeetCaptions.CAPTIONS_OFF_MESSAGE) {
      sub.textContent = IDLE_STATUS;
    }
  }

  function renderPill(meetUri) {
    if (document.getElementById(ROOT_ID)) return;
    ensureStyles();
    var staleDock = document.getElementById(DOCK_ID);
    if (staleDock) staleDock.remove();
    var root = document.createElement("div");
    root.id = ROOT_ID;
    root.tabIndex = -1;
    root.setAttribute("data-testid", "meet-transcript-pill");
    root.setAttribute("data-meet-uri", meetUri);
    root.setAttribute("data-minimized", "0");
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

    var dock = document.createElement("div");
    dock.id = DOCK_ID;
    dock.hidden = true;
    dock.setAttribute("data-testid", "meet-transcript-pill-dock");
    dock.setAttribute("aria-hidden", "true");
    dock.style.cssText =
      "position:fixed;left:12px;bottom:0;width:280px;height:24px;z-index:2147483646;pointer-events:auto";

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
    sub.textContent = IDLE_STATUS;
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

    var reduceBtn = document.createElement("button");
    reduceBtn.type = "button";
    reduceBtn.textContent = "Réduire";
    reduceBtn.setAttribute("aria-expanded", "true");
    reduceBtn.setAttribute("data-testid", "meet-transcript-pill-minimize");
    reduceBtn.style.cssText =
      "border:none;border-radius:999px;padding:8px 12px;font:inherit;cursor:pointer;background:transparent;color:#fff;border:1px solid rgba(255,255,255,0.25)";

    var close = document.createElement("button");
    close.type = "button";
    close.textContent = "\u00d7";
    close.title = "Fermer";
    close.setAttribute("aria-label", "Fermer");
    close.setAttribute("data-testid", "meet-transcript-pill-close");
    close.style.cssText =
      "width:32px;height:32px;border-radius:999px;border:1px solid rgba(255,255,255,0.25);background:transparent;color:#fff;cursor:pointer;font-size:18px";

    function setBusy(busy) {
      cta.disabled = busy;
      close.disabled = busy;
    }

    function placeExpanded() {
      root.style.left = "50%";
      root.style.bottom = "24px";
      root.style.transform = "translateX(-50%)";
      root.style.pointerEvents = "auto";
    }

    function placeHidden() {
      root.style.left = "12px";
      root.style.bottom = "0";
      root.style.transform = "translateY(100%)";
      root.style.pointerEvents = "none";
    }

    function placePeek() {
      root.style.left = "12px";
      root.style.bottom = "0";
      root.style.transform = "translateY(calc(100% - 36px))";
      root.style.pointerEvents = "auto";
    }

    function setPeek(on) {
      if (root.getAttribute("data-minimized") !== "1") return;
      root.setAttribute("data-peek", on ? "1" : "0");
      if (on) placePeek();
      else placeHidden();
    }

    function setMinimized(on) {
      root.setAttribute("data-minimized", on ? "1" : "0");
      writeMinimized(on);
      if (on) {
        reduceBtn.textContent = "Agrandir";
        reduceBtn.setAttribute("aria-expanded", "false");
        root.tabIndex = 0;
        var width = root.offsetWidth || 280;
        if (width > 420) width = 420;
        dock.style.width = width + "px";
        dock.hidden = false;
        setPeek(false);
        return;
      }
      reduceBtn.textContent = "Réduire";
      reduceBtn.setAttribute("aria-expanded", "true");
      root.tabIndex = -1;
      root.removeAttribute("data-peek");
      dock.hidden = true;
      placeExpanded();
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

    function applyCta(spec) {
      if (!spec) return;
      cta.hidden = false;
      cta.disabled = spec.disabled === true;
      cta.textContent = spec.text;
    }

    function statusLine(status, fallback) {
      if (status && status.captionsOff === true) return decodeMeetCaptions.CAPTIONS_OFF_MESSAGE;
      return fallback;
    }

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
          applyCta(decodeMeetCaptions.pillCtaLabel({ meetingState: state }));
          sub.textContent = terminal.text;
          if (status && status.captionsOff === true && state === "failed") {
            sub.textContent = terminal.text + ". " + decodeMeetCaptions.CAPTIONS_OFF_MESSAGE;
          }
          if (showDot) cta.textContent = "Terminé";
        }
        return;
      }
      crLink.hidden = true;
      applyCta(decodeMeetCaptions.pillCtaLabel({ meetingState: state || "capturing", capturing: true }));
      dot.hidden = true;
      dot.style.display = "none";
      var label = decodeMeetCaptions.pillCaptureLabel(status);
      var running = status && status.paused ? label + " En pause." : label;
      sub.textContent = statusLine(status, running);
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
      applyCta(decodeMeetCaptions.pillCtaLabel({ meetingState: "failed" }));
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
      if (started.captionsOff) {
        sub.textContent = decodeMeetCaptions.CAPTIONS_OFF_MESSAGE;
      } else {
        sub.textContent = decodeMeetCaptions.pillCaptureLabel({ lineCount: 0, lastSyncAt: null });
      }
    }

    cta.addEventListener("click", function () {
      void post(false);
    });
    close.addEventListener("click", function () {
      hiddenUris.add(meetUri);
      removePill();
    });
    reduceBtn.addEventListener("click", function () {
      setMinimized(root.getAttribute("data-minimized") !== "1");
    });
    root.addEventListener("click", function (event) {
      if (root.getAttribute("data-minimized") !== "1") return;
      var button = event.target && event.target.closest ? event.target.closest("button") : null;
      if (button) return;
      setMinimized(false);
    });
    root.addEventListener("keydown", function (event) {
      if (root.getAttribute("data-minimized") !== "1") return;
      if (event.key !== "Enter" && event.key !== " ") return;
      if (event.target !== root) return;
      event.preventDefault();
      setMinimized(false);
    });
    root.addEventListener("focusin", function () {
      setPeek(true);
    });
    root.addEventListener("focusout", function (event) {
      var next = event.relatedTarget;
      if (next && (next === root || root.contains(next))) return;
      setPeek(false);
    });
    function pointerStillOnPill(event) {
      var next = event.relatedTarget;
      return Boolean(next && (next === dock || next === root || root.contains(next)));
    }
    dock.addEventListener("mouseenter", function () {
      setPeek(true);
    });
    dock.addEventListener("mouseleave", function (event) {
      if (pointerStillOnPill(event)) return;
      setPeek(false);
    });
    root.addEventListener("mouseenter", function () {
      setPeek(true);
    });
    root.addEventListener("mouseleave", function (event) {
      if (pointerStillOnPill(event)) return;
      setPeek(false);
    });

    root.appendChild(dot);
    root.appendChild(mark);
    root.appendChild(copy);
    root.appendChild(cta);
    root.appendChild(crLink);
    root.appendChild(pauseBtn);
    root.appendChild(stopBtn);
    root.appendChild(reduceBtn);
    root.appendChild(close);
    document.documentElement.appendChild(dock);
    document.documentElement.appendChild(root);
    if (readMinimized()) setMinimized(true);
    refreshCaptionHint();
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
    if (existing && existing.getAttribute("data-meet-uri") === meetUri) {
      refreshCaptionHint();
      return;
    }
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
