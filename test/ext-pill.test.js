const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const test = require("node:test");
const { JSDOM } = require("jsdom");

test("après Quitter la pastille reste avec le lien du CR", async () => {
  const dom = new JSDOM(
    "<!doctype html><html><body>" +
      "<button aria-label='Quitter'></button>" +
      "<button aria-label='Désactiver les sous-titres'></button>" +
      "</body></html>",
    { url: "https://meet.google.com/abc-defg-hij", pretendToBeVisual: true, runScripts: "dangerously" },
  );
  const window = dom.window;
  const messages = [];
  window.chrome = {
    runtime: {
      id: "decodeworkextensionid000000000000",
      sendMessage(message) {
        messages.push(message);
        if (message.type === "decode-work-post") {
          return Promise.resolve({
            ok: true,
            data: { status: "armed", callId: "call-42" },
          });
        }
        if (message.type === "decode-work-get-base") {
          return Promise.resolve({ ok: true, base: "https://decode-work.fr" });
        }
        if (message.type === "decode-meet-end") {
          return Promise.resolve({
            ok: true,
            meetingState: "finishing",
            callId: message.callId,
            workBase: "https://decode-work.fr",
          });
        }
        if (message.type === "decode-meet-state") {
          return Promise.resolve({ ok: true, meetingState: "transcript_ready" });
        }
        return Promise.resolve({
          ok: true,
          meetingState: "capturing",
          queue: { unsent: [], lastSyncAt: null, nextSeq: 0 },
        });
      },
    },
  };
  const root = path.join(__dirname, "..");
  for (const file of ["work-url.js", "meet-captions-core.js", "meet-captions.js", "meet-pill.js"]) {
    const script = window.document.createElement("script");
    script.textContent = fs.readFileSync(path.join(root, file), "utf8");
    window.document.documentElement.appendChild(script);
  }
  const doc = window.document;
  const cta = doc.querySelector("[data-testid='meet-transcript-pill-cta']");
  assert.ok(cta);
  cta.click();
  await new Promise((resolve) => setTimeout(resolve, 50));
  const leave = doc.querySelector("button[aria-label='Quitter']");
  assert.ok(leave);
  leave.click();
  doc.body.innerHTML = "<p>Vous avez quitté la réunion</p>";
  await new Promise((resolve) => setTimeout(resolve, 5000));
  const pill = doc.getElementById("decode-meet-transcript-pill-root");
  assert.ok(pill);
  assert.equal(pill.getAttribute("data-hold"), "1");
  const link = pill.querySelector("[data-testid='meet-transcript-pill-cr']");
  assert.ok(link);
  assert.equal(link.hidden, false);
  assert.equal(link.textContent, "Terminé, ouvrir le CR");
  assert.equal(link.getAttribute("href"), "https://decode-work.fr/calls/call-42");
  assert.ok(messages.some((message) => message.type === "decode-meet-end" && message.reason === "leave"));
  dom.window.close();
});
