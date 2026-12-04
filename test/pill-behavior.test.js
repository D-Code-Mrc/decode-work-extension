const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const test = require("node:test");
const { JSDOM } = require("jsdom");

const rootDir = path.join(__dirname, "..");
const FILES = ["work-url.js", "meet-captions-core.js", "meet-captions.js", "meet-pill.js"];
const OFF_MESSAGE =
  "Sous-titres éteints. Dans Meet, clique sur CC en bas, ou sur les trois points puis Sous-titres.";

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function boot(html, onMessage) {
  const dom = new JSDOM("<!doctype html><html><body>" + html + "</body></html>", {
    url: "https://meet.google.com/abc-defg-hij",
    pretendToBeVisual: true,
    runScripts: "dangerously",
  });
  const window = dom.window;
  window.chrome = {
    runtime: {
      id: "decodeworkextensionid000000000000",
      sendMessage(message) {
        const result = onMessage ? onMessage(message) : { ok: true };
        return Promise.resolve(result);
      },
    },
  };
  for (const file of FILES) {
    const script = window.document.createElement("script");
    script.textContent = fs.readFileSync(path.join(rootDir, file), "utf8");
    window.document.documentElement.appendChild(script);
  }
  return dom;
}

function offerCapturing(message) {
  if (message.type === "decode-work-post") {
    return { ok: true, data: { status: "armed", callId: "call-42" } };
  }
  if (message.type === "decode-work-get-base") {
    return { ok: true, base: "https://decode-work.fr" };
  }
  return {
    ok: true,
    meetingState: "capturing",
    callId: "call-42",
    workBase: "https://decode-work.fr",
    queue: message.queue,
  };
}

const INSIDE =
  "<button aria-label='Quitter'></button>" +
  "<button aria-label='Désactiver les sous-titres'></button>";

test("une seule croix Fermer ferme la pastille", async () => {
  const dom = boot(INSIDE);
  const doc = dom.window.document;
  const labeled = [...doc.querySelectorAll("button")].filter(
    (button) => button.getAttribute("aria-label") === "Fermer",
  );
  const textClose = [...doc.querySelectorAll("button")].filter((button) => button.textContent.trim() === "Fermer");
  assert.equal(labeled.length, 1);
  assert.equal(textClose.length, 0);
  assert.equal(labeled[0].textContent, "\u00d7");
  assert.equal(labeled[0].getAttribute("data-testid"), "meet-transcript-pill-close");
  assert.equal(doc.querySelector("[data-testid='meet-transcript-pill-dismiss']"), null);
  labeled[0].click();
  assert.equal(doc.getElementById("decode-meet-transcript-pill-root"), null);
  doc.documentElement.appendChild(doc.createElement("span"));
  await sleep(20);
  assert.equal(doc.getElementById("decode-meet-transcript-pill-root"), null);
  dom.window.close();
});

test("réduire cache la pastille en bas, le survol la révèle, le clic et Entrée la restaurent", async () => {
  const dom = boot(INSIDE);
  const window = dom.window;
  const doc = window.document;
  const pill = doc.getElementById("decode-meet-transcript-pill-root");
  const reduce = doc.querySelector("[data-testid='meet-transcript-pill-minimize']");
  const dock = doc.querySelector("[data-testid='meet-transcript-pill-dock']");
  const style = doc.getElementById("decode-meet-transcript-pill-style").textContent;
  assert.ok(pill);
  assert.equal(reduce.textContent, "Réduire");
  assert.match(style, /button:focus-visible/);
  assert.match(style, /#decode-meet-transcript-pill-root:focus-visible/);
  assert.equal(dock.hidden, true);

  reduce.click();
  assert.equal(reduce.textContent, "Agrandir");
  assert.equal(pill.getAttribute("data-minimized"), "1");
  assert.equal(pill.style.transform, "translateY(100%)");
  assert.equal(pill.style.pointerEvents, "none");
  assert.equal(pill.style.left, "12px");
  assert.equal(window.sessionStorage.getItem("decodeMeetPillMinimized"), "1");
  assert.equal(dock.hidden, false);
  assert.equal(dock.style.height, "24px");
  assert.equal(dock.style.left, "12px");
  assert.equal(dock.style.width.includes("vw"), false);
  assert.ok(Number.parseInt(dock.style.width, 10) <= 420);

  dock.dispatchEvent(new window.MouseEvent("mouseenter"));
  assert.equal(pill.getAttribute("data-peek"), "1");
  assert.equal(pill.style.transform, "translateY(calc(100% - 36px))");
  assert.equal(pill.style.pointerEvents, "auto");
  dock.dispatchEvent(new window.MouseEvent("mouseleave", { relatedTarget: doc.body }));
  assert.equal(pill.getAttribute("data-peek"), "0");
  assert.equal(pill.style.transform, "translateY(100%)");
  assert.equal(pill.style.pointerEvents, "none");

  dock.dispatchEvent(new window.MouseEvent("mouseenter"));
  doc.querySelector("[data-testid='meet-transcript-pill-status']").click();
  assert.equal(pill.getAttribute("data-minimized"), "0");
  assert.equal(reduce.textContent, "Réduire");
  assert.equal(pill.style.transform, "translateX(-50%)");
  assert.equal(pill.style.left, "50%");
  assert.equal(dock.hidden, true);
  assert.equal(window.sessionStorage.getItem("decodeMeetPillMinimized"), null);

  reduce.click();
  reduce.focus();
  assert.equal(pill.getAttribute("data-peek"), "1");
  assert.equal(doc.activeElement, reduce);
  pill.focus();
  pill.dispatchEvent(new window.KeyboardEvent("keydown", { key: "Enter", bubbles: true }));
  assert.equal(pill.getAttribute("data-minimized"), "0");

  reduce.click();
  assert.equal(window.sessionStorage.getItem("decodeMeetPillMinimized"), "1");
  pill.remove();
  doc.documentElement.appendChild(doc.createElement("span"));
  await sleep(30);
  const again = doc.getElementById("decode-meet-transcript-pill-root");
  assert.ok(again);
  assert.equal(again.getAttribute("data-minimized"), "1");
  assert.equal(again.style.transform, "translateY(100%)");
  assert.equal(again.style.pointerEvents, "none");
  dom.window.close();
});

test("la capture continue pendant que la pastille est réduite", async () => {
  const dom = boot(
    INSIDE +
      "<div role='region' aria-label='Sous-titres'>" +
      "<div><span>Marc</span><span>Bonjour</span></div>" +
      "</div>",
    offerCapturing,
  );
  const doc = dom.window.document;
  const cta = doc.querySelector("[data-testid='meet-transcript-pill-cta']");
  cta.click();
  await sleep(40);
  assert.equal(cta.textContent, "Capture en cours");
  doc.querySelector("[data-testid='meet-transcript-pill-minimize']").click();
  const pill = doc.getElementById("decode-meet-transcript-pill-root");
  assert.equal(pill.getAttribute("data-minimized"), "1");
  await sleep(600);
  const region = doc.querySelector("[role='region']");
  const row = doc.createElement("div");
  row.innerHTML = "<span>Léa</span><span>Oui</span>";
  region.appendChild(row);
  await sleep(80);
  const sub = doc.querySelector("[data-testid='meet-transcript-pill-status']");
  assert.match(sub.textContent, /[1-9] ligne/);
  assert.equal(pill.getAttribute("data-minimized"), "1");
  assert.equal(cta.textContent, "Capture en cours");
  dom.window.close();
});

test("le bouton suit l'état : capture active, puis interruption", async () => {
  let meetingState = "capturing";
  const dom = boot(
    INSIDE +
      "<div role='region' aria-label='Sous-titres'>" +
      "<div><span>Marc</span><span>Bonjour</span></div>" +
      "</div>",
    (message) => {
      if (message.type === "decode-work-post") {
        return { ok: true, data: { status: "armed", callId: "call-42" } };
      }
      if (message.type === "decode-work-get-base") {
        return { ok: true, base: "https://decode-work.fr" };
      }
      return {
        ok: true,
        meetingState: meetingState,
        callId: "call-42",
        workBase: "https://decode-work.fr",
        queue: message.queue,
      };
    },
  );
  const doc = dom.window.document;
  const cta = doc.querySelector("[data-testid='meet-transcript-pill-cta']");
  cta.click();
  await sleep(40);
  assert.equal(cta.textContent, "Capture en cours");
  assert.equal(cta.disabled, true);
  meetingState = "failed";
  await sleep(600);
  const region = doc.querySelector("[role='region']");
  const row = doc.createElement("div");
  row.innerHTML = "<span>Léa</span><span>Encore</span>";
  region.appendChild(row);
  await sleep(80);
  assert.equal(cta.textContent, "Relancer la capture");
  assert.equal(cta.disabled, false);
  const sub = doc.querySelector("[data-testid='meet-transcript-pill-status']");
  assert.match(sub.textContent, /Capture interrompue/);
  assert.equal(sub.textContent.includes("Capture en cours"), false);
  dom.window.close();
});

test("un échec au démarrage propose Relancer la capture", async () => {
  const dom = boot("<button aria-label='Quitter'></button>", (message) => {
    if (message.type === "decode-work-post") {
      return { ok: false, message: "decode-work injoignable" };
    }
    return { ok: true };
  });
  const doc = dom.window.document;
  const cta = doc.querySelector("[data-testid='meet-transcript-pill-cta']");
  assert.equal(cta.textContent, "Commencer la transcription");
  cta.click();
  await sleep(30);
  assert.equal(cta.textContent, "Relancer la capture");
  assert.equal(cta.disabled, false);
  dom.window.close();
});

test("sous-titres éteints : message clair, avec le geste Meet", async () => {
  const dom = boot(
    "<button aria-label='Quitter'></button><button aria-label='Activer les sous-titres'></button>",
    offerCapturing,
  );
  const doc = dom.window.document;
  const sub = doc.querySelector("[data-testid='meet-transcript-pill-status']");
  assert.equal(sub.textContent, OFF_MESSAGE);
  assert.match(sub.textContent, /CC/);
  assert.match(sub.textContent, /trois points puis Sous-titres/);
  assert.equal(sub.textContent.includes("\u2014"), false);
  assert.equal(sub.textContent.includes("\u2013"), false);
  const cta = doc.querySelector("[data-testid='meet-transcript-pill-cta']");
  cta.click();
  await sleep(30);
  assert.equal(cta.textContent, "Capture en cours");
  assert.equal(sub.textContent, OFF_MESSAGE);
  dom.window.close();
});

test("sans bouton de sous-titres, l'échec dit comment les allumer", async () => {
  const dom = boot("<button aria-label='Quitter'></button>", (message) => {
    if (message.type === "decode-work-post") {
      return { ok: true, data: { status: "armed", callId: "call-42" } };
    }
    return { ok: true, base: "https://decode-work.fr" };
  });
  const doc = dom.window.document;
  const cta = doc.querySelector("[data-testid='meet-transcript-pill-cta']");
  cta.click();
  await sleep(30);
  const sub = doc.querySelector("[data-testid='meet-transcript-pill-status']");
  assert.equal(cta.textContent, "Relancer la capture");
  assert.match(sub.textContent, /introuvable/);
  assert.match(sub.textContent, /CC/);
  assert.match(sub.textContent, /trois points puis Sous-titres/);
  assert.equal(sub.textContent.includes("\u2014"), false);
  assert.equal(sub.textContent.includes("\u2013"), false);
  dom.window.close();
});
