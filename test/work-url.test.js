const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const url = require("../work-url.js");

test("normalizeMeetUri garde le code et le lookup, ignore le reste", () => {
  assert.equal(
    url.normalizeMeetUri("https://meet.google.com/abc-defg-hij?authuser=0"),
    "https://meet.google.com/abc-defg-hij",
  );
  assert.equal(
    url.normalizeMeetUri("https://meet.google.com/ABC-DEFG-HIJ/"),
    "https://meet.google.com/abc-defg-hij",
  );
  assert.equal(
    url.normalizeMeetUri("meet.google.com/abc-defg-hij"),
    "https://meet.google.com/abc-defg-hij",
  );
  assert.equal(
    url.normalizeMeetUri("https://meet.google.com/lookup/AbC_12-x"),
    "https://meet.google.com/lookup/AbC_12-x",
  );
  assert.equal(url.normalizeMeetUri("https://meet.google.com/"), null);
  assert.equal(
    url.normalizeMeetUri("https://foo.meet.google.com/abc-defg-hij"),
    "https://meet.google.com/abc-defg-hij",
  );
  assert.equal(url.normalizeMeetUri("https://meet.google.com.evil.com/abc-defg-hij"), null);
  assert.equal(url.normalizeMeetUri("https://example.com/abc-defg-hij"), null);
  assert.equal(url.normalizeMeetUri(""), null);
});

test("meetOfferBody reste le contrat extension", () => {
  assert.deepEqual(url.meetOfferBody("https://meet.google.com/abc-defg-hij/", false), {
    meetUri: "https://meet.google.com/abc-defg-hij",
    source: "extension",
    dismiss: false,
  });
  assert.deepEqual(url.meetOfferBody("https://meet.google.com/abc-defg-hij", true), {
    meetUri: "https://meet.google.com/abc-defg-hij",
    source: "extension",
    dismiss: true,
  });
  assert.equal(url.meetOfferBody("https://meet.google.com/pas-un-code", false), null);
});

test("la base par défaut est la prod, le local reste une surcharge", () => {
  assert.equal(url.DEFAULT_WORK_BASE, "https://decode-work.fr");
  assert.equal(url.resolveWorkBase(undefined), "https://decode-work.fr");
  assert.equal(url.resolveWorkBase(""), "https://decode-work.fr");
  assert.equal(url.resolveWorkBase("https://decode-work.fr/"), "https://decode-work.fr");
  assert.equal(url.resolveWorkBase("http://127.0.0.1:3100/"), "http://127.0.0.1:3100");
  assert.equal(url.resolveWorkBase("http://localhost:3100"), "http://localhost:3100");
  assert.equal(url.parseWorkBase("https://decode-work.fr/api").ok, false);
  assert.equal(url.parseWorkBase("https://evil.example").ok, false);
  assert.equal(url.parseWorkBase("http://decode-work.fr").ok, false);
  assert.equal(url.resolveWorkBase("https://evil.example"), "https://decode-work.fr");
});

test("une preview d-code-mrc est acceptée, pas n'importe quel vercel.app", () => {
  const preview = "https://decode-work-git-main-d-code-mrc.vercel.app";
  assert.equal(url.parseWorkBase(preview).ok, true);
  assert.equal(url.parseWorkBase(preview).base, preview);
  assert.equal(url.parseWorkBase("  " + preview + "/  ").base, preview);
  assert.equal(url.resolveWorkBase("https://A-d-code-mrc.vercel.app"), "https://a-d-code-mrc.vercel.app");
  assert.equal(url.isPreviewWorkBase(preview), true);
  assert.equal(url.previewPermissionPattern(preview), preview + "/*");
  assert.notEqual(url.previewPermissionPattern(preview), url.OPTIONAL_PREVIEW_HOST_PATTERN);
  assert.equal(url.previewPermissionPattern("https://decode-work.fr"), null);
  assert.equal(url.previewBaseFromPermission(preview + "/*"), preview);
  assert.equal(url.previewBaseFromPermission(preview + "/"), preview);
  assert.equal(url.previewBaseFromPermission(url.OPTIONAL_PREVIEW_HOST_PATTERN), null);
  assert.equal(url.isVercelHostPermission("https://evil.vercel.app/*"), true);
  assert.equal(url.isVercelHostPermission("https://meet.google.com/*"), false);
  assert.equal(url.isVercelHostPermission("https://decode-work.fr/*"), false);

  assert.equal(url.parseWorkBase("https://evil.vercel.app").ok, false);
  assert.equal(url.parseWorkBase("https://not-the-team.vercel.app").ok, false);
  assert.equal(url.parseWorkBase("https://foo.bar-d-code-mrc.vercel.app").ok, false);
  assert.equal(url.parseWorkBase("http://abc-d-code-mrc.vercel.app").ok, false);
  assert.equal(url.parseWorkBase("https://abc-d-code-mrc.vercel.app/api").ok, false);
  assert.equal(url.parseWorkBase("https://abc-d-code-mrc.vercel.app?x=1").ok, false);
  assert.equal(url.parseWorkBase("https://abc-d-code-mrc.vercel.app#h").ok, false);
  assert.equal(url.parseWorkBase("https://user:pass@abc-d-code-mrc.vercel.app").ok, false);
  assert.equal(url.parseWorkBase("https://-d-code-mrc.vercel.app").ok, false);
  assert.equal(url.parseWorkBase("https://d-code-mrc.vercel.app").ok, false);
  assert.equal(url.parseWorkBase("https://abc-d-code-mrc.vercel.app.evil.com").ok, false);
  assert.equal(url.parseWorkBase("https://abc--d-code-mrc.vercel.app").ok, false);
  assert.equal(url.parseWorkBase("https://abc-d-code-mrc.vercel.app:444").ok, false);
  assert.equal(url.resolveWorkBase("https://evil.vercel.app"), "https://decode-work.fr");

  const slug52 = "a".repeat(52);
  const slug53 = "a".repeat(53);
  assert.equal(url.parseWorkBase("https://" + slug52 + "-d-code-mrc.vercel.app").ok, true);
  assert.equal(url.parseWorkBase("https://" + slug53 + "-d-code-mrc.vercel.app").ok, false);

  const kept = url.resolveStoredWorkBase(preview, url.BASE_PREF_VERSION);
  assert.deepEqual(kept, { base: preview, persist: false });
  const unversioned = url.resolveStoredWorkBase(preview, undefined);
  assert.deepEqual(unversioned, { base: "https://decode-work.fr", persist: true });
});

test("une base localhost héritée de la 0.2.0 repart sur la prod une fois", () => {
  const migrated = url.resolveStoredWorkBase("http://127.0.0.1:3100", undefined);
  assert.deepEqual(migrated, { base: "https://decode-work.fr", persist: true });
  const kept = url.resolveStoredWorkBase("http://localhost:3100", url.BASE_PREF_VERSION);
  assert.deepEqual(kept, { base: "http://localhost:3100", persist: false });
  const junk = url.resolveStoredWorkBase("https://evil.example", url.BASE_PREF_VERSION);
  assert.deepEqual(junk, { base: "https://decode-work.fr", persist: true });
});

test("les échecs visibles distinguent session, accès, route et réseau", () => {
  const absent = url.classifyWorkResponse({
    status: 401,
    hasSession: false,
    serverMessage: "Unauthorized",
  });
  assert.equal(absent.kind, "no-session");
  assert.match(absent.message, /Connectez-vous sur decode-work\.fr/);
  assert.equal(absent.message.includes("Unauthorized"), false);
  assert.equal(absent.message.includes("\u2014"), false);

  const expired = url.classifyWorkResponse({ status: 401, hasSession: true });
  assert.equal(expired.kind, "unauthorized");
  assert.match(expired.message, /session a expiré/);

  const denied = url.classifyWorkResponse({ status: 403, hasSession: true });
  assert.equal(denied.kind, "forbidden");

  const missing = url.classifyWorkResponse({ status: 404, hasSession: true });
  assert.equal(missing.kind, "not-found");
  assert.match(missing.message, /pas encore disponible/);

  const offline = url.classifyWorkResponse({ network: true, status: 404 });
  assert.equal(offline.kind, "network");

  const localOffline = url.classifyWorkResponse({ network: true, base: "http://127.0.0.1:3100" });
  assert.match(localOffline.message, /127\.0\.0\.1:3100/);
  assert.match(localOffline.message, /serveur local/);

  const previewOffline = url.classifyWorkResponse({
    network: true,
    base: "https://abc-d-code-mrc.vercel.app",
  });
  assert.equal(previewOffline.kind, "network");
  assert.match(previewOffline.message, /abc-d-code-mrc\.vercel\.app/);
  assert.equal(previewOffline.message.includes("serveur local"), false);

  const jargon = url.classifyWorkResponse({
    status: 500,
    hasSession: true,
    serverMessage: "Unauthorized",
  });
  assert.equal(jargon.message.includes("Unauthorized"), false);

  const plain = url.classifyWorkResponse({
    status: 409,
    hasSession: true,
    serverMessage: "Ce Meet est déjà lié à un autre compte rendu.",
  });
  assert.equal(plain.message, "Ce Meet est déjà lié à un autre compte rendu.");
});

test("les messages visibles citent les formats et n'ont pas de tiret cadratin", () => {
  const kinds = [
    "no-session",
    "unauthorized",
    "forbidden",
    "not-found",
    "network",
    "invalid-base",
    "extension",
    "server",
    "preview-permission",
    "preview-save",
    "base-saved",
  ];
  const bases = [
    "https://decode-work.fr",
    "http://127.0.0.1:3100",
    "http://localhost:3100",
    "https://abc-d-code-mrc.vercel.app",
  ];
  kinds.forEach((kind) => {
    bases.forEach((base) => {
      const message = url.workFailureMessage(kind, base);
      assert.equal(message.includes("\u2014"), false, kind + " " + base);
    });
  });
  const invalid = url.workFailureMessage("invalid-base");
  assert.match(invalid, /^Adresse non reconnue/);
  assert.match(invalid, /https:\/\/decode-work\.fr/);
  assert.match(invalid, /http:\/\/127\.0\.0\.1:3100/);
  assert.match(invalid, /http:\/\/localhost:3100/);
  assert.match(invalid, /…-d-code-mrc\.vercel\.app/);
  assert.match(url.workFailureMessage("preview-permission"), /session ne part pas/);
  assert.match(url.workFailureMessage("preview-save"), /Enregistrer l'adresse/);
  assert.match(
    url.workFailureMessage("base-saved", "https://abc-d-code-mrc.vercel.app"),
    /chrome:\/\/extensions/,
  );
  assert.match(url.workFailureMessage("base-saved", "https://decode-work.fr"), /^Adresse enregistrée\.$/);
});

test("le manifeste garde prod et localhost, sans accorder tout vercel.app", () => {
  const root = path.join(__dirname, "..");
  const manifest = require("../manifest.json");
  const pkg = require("../package.json");
  const popup = fs.readFileSync(path.join(root, "popup.html"), "utf8");
  const popupJs = fs.readFileSync(path.join(root, "popup.js"), "utf8");
  const background = fs.readFileSync(path.join(root, "background.js"), "utf8");
  const readme = fs.readFileSync(path.join(root, "README.md"), "utf8");

  assert.equal(manifest.version, "0.2.2");
  assert.equal(pkg.version, manifest.version);
  assert.deepEqual(manifest.optional_host_permissions, [url.OPTIONAL_PREVIEW_HOST_PATTERN]);
  assert.equal(manifest.host_permissions.includes("https://*.vercel.app/*"), false);
  assert.equal(manifest.host_permissions.includes("https://decode-work.fr/*"), true);
  assert.equal(manifest.host_permissions.includes("http://127.0.0.1:3100/*"), true);
  assert.equal(manifest.host_permissions.includes("http://localhost:3100/*"), true);
  assert.equal(manifest.host_permissions.includes("https://meet.google.com/*"), true);
  assert.match(background, /credentials:\s*"include"/);
  assert.match(popupJs, /chrome\.permissions\.request/);
  assert.match(popup, /data-testid="clip-save-base"/);
  assert.match(popup, /https:\/\/…-d-code-mrc\.vercel\.app/);
  assert.match(popup, /chrome:\/\/extensions/);
  assert.match(popup, /Recharger/);
  assert.match(popup, /recharger l'onglet Meet/);
  assert.equal(popup.includes("\u2014"), false);
  assert.match(readme, /chrome:\/\/extensions/);
  assert.match(readme, /Recharger/);
  assert.match(readme, /recharger l'onglet Meet/);
  assert.match(readme, /0\.2\.2/);
  assert.equal(readme.includes("\u2014"), false);
  [popup, popupJs, background, readme].forEach((text) => {
    assert.equal(text.includes("\u2014"), false);
  });
});
