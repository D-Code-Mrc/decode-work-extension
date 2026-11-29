/**
 * URL Meet, base decode-work, messages visibles.
 * Fichier classique (content script, popup, service worker) et CommonJS (node:test).
 */

var DECODE_WORK_DEFAULT_BASE = "https://decode-work.fr";
var DECODE_WORK_BASE_PREF_VERSION = 2;
var DECODE_WORK_ALLOWED_BASES = [
  "https://decode-work.fr",
  "http://127.0.0.1:3100",
  "http://localhost:3100",
];
var DECODE_WORK_SESSION_COOKIE = "decode_work_session";
var DECODE_WORK_MEET_OFFER_PATH = "/api/v1/os/calls/meet-offer";
var DECODE_WORK_CLIP_PATH = "/api/v1/import/clip";

var MEET_CODE_RE = /^\/([a-z]{3}-[a-z]{4}-[a-z]{3})$/i;
var MEET_LOOKUP_RE = /^\/lookup\/([a-zA-Z0-9_-]+)$/i;

function decodeWorkSiteLabel(base) {
  if (!base || base === DECODE_WORK_DEFAULT_BASE) return "decode-work.fr";
  return base;
}

function parseWorkBase(input) {
  if (typeof input !== "string") return { ok: false, base: DECODE_WORK_DEFAULT_BASE };
  var trimmed = input.trim().replace(/\/+$/, "");
  if (!trimmed) return { ok: true, base: DECODE_WORK_DEFAULT_BASE };
  var url;
  try {
    url = new URL(trimmed);
  } catch (err) {
    return { ok: false, base: DECODE_WORK_DEFAULT_BASE };
  }
  if (url.username || url.password || url.search || url.hash) {
    return { ok: false, base: DECODE_WORK_DEFAULT_BASE };
  }
  if (url.pathname !== "/" && url.pathname !== "") {
    return { ok: false, base: DECODE_WORK_DEFAULT_BASE };
  }
  if (DECODE_WORK_ALLOWED_BASES.indexOf(url.origin) === -1) {
    return { ok: false, base: DECODE_WORK_DEFAULT_BASE };
  }
  return { ok: true, base: url.origin };
}

function resolveWorkBase(stored) {
  var parsed = parseWorkBase(typeof stored === "string" ? stored : "");
  return parsed.ok ? parsed.base : DECODE_WORK_DEFAULT_BASE;
}

/**
 * Première lecture après la 0.2.0 : l'ancienne base par défaut était localhost.
 * Sans version enregistrée, on repart sur la prod. Une surcharge valide déjà
 * versionnée est conservée.
 */
function resolveStoredWorkBase(storedBase, storedVersion) {
  if (storedVersion !== DECODE_WORK_BASE_PREF_VERSION) {
    return { base: DECODE_WORK_DEFAULT_BASE, persist: true };
  }
  var parsed = parseWorkBase(typeof storedBase === "string" ? storedBase : "");
  if (!parsed.ok) return { base: DECODE_WORK_DEFAULT_BASE, persist: true };
  return { base: parsed.base, persist: false };
}

function normalizeMeetUri(raw) {
  if (typeof raw !== "string" || !raw.trim()) return null;
  try {
    var url = new URL(raw.includes("://") ? raw.trim() : "https://" + raw.trim());
    var host = url.hostname.toLowerCase();
    if (host !== "meet.google.com" && host.slice(-16) !== ".meet.google.com") return null;
    var path = url.pathname.replace(/\/+$/, "") || "/";
    var code = path.match(MEET_CODE_RE);
    if (code) return "https://meet.google.com/" + code[1].toLowerCase();
    var lookup = path.match(MEET_LOOKUP_RE);
    if (lookup) return "https://meet.google.com/lookup/" + lookup[1];
    return null;
  } catch (err) {
    return null;
  }
}

function meetOfferBody(meetUri, dismiss) {
  var normalized = normalizeMeetUri(meetUri);
  if (!normalized) return null;
  return { meetUri: normalized, source: "extension", dismiss: Boolean(dismiss) };
}

function isPlainServerMessage(message) {
  if (typeof message !== "string") return false;
  var text = message.trim();
  if (!text || text.length > 180) return false;
  if (/[<>{}]/.test(text)) return false;
  if (text.indexOf("\u2014") !== -1) return false;
  if (/unauthorized|forbidden|not found|failed to fetch|\berror\b/i.test(text)) return false;
  return true;
}

function workFailureMessage(kind, base) {
  var site = decodeWorkSiteLabel(base);
  if (kind === "no-session") {
    return "Connectez-vous sur " + site + " dans Chrome, puis r\u00e9essayez.";
  }
  if (kind === "unauthorized") {
    return "Votre session a expir\u00e9. Reconnectez-vous sur " + site + ", puis r\u00e9essayez.";
  }
  if (kind === "forbidden") {
    return "decode-work refuse cette action pour votre compte.";
  }
  if (kind === "not-found") {
    return "Cette action n'est pas encore disponible sur " + site + ". R\u00e9essayez plus tard.";
  }
  if (kind === "network") {
    if (base && base !== DECODE_WORK_DEFAULT_BASE) {
      return "Impossible de joindre " + site + ". V\u00e9rifiez que le serveur local tourne, puis r\u00e9essayez.";
    }
    return "Impossible de joindre decode-work. V\u00e9rifiez votre connexion, puis r\u00e9essayez.";
  }
  if (kind === "invalid-base") {
    return "Adresse non reconnue. Utilisez https://decode-work.fr, ou http://127.0.0.1:3100 pour le dev local.";
  }
  if (kind === "extension") {
    return "L'extension ne r\u00e9pond pas. Rechargez la page Meet, puis r\u00e9essayez.";
  }
  return "decode-work n'a pas pu traiter la demande. R\u00e9essayez.";
}

function classifyWorkResponse(input) {
  var source = input || {};
  var status = typeof source.status === "number" ? source.status : null;
  var hasSession = Object.prototype.hasOwnProperty.call(source, "hasSession") ? source.hasSession : null;
  var notJson = Boolean(source.notJson);
  var serverMessage = typeof source.serverMessage === "string" ? source.serverMessage.trim() : "";
  var base = typeof source.base === "string" ? source.base : DECODE_WORK_DEFAULT_BASE;

  if (source.network) return { kind: "network", message: workFailureMessage("network", base) };
  if (status === 404) return { kind: "not-found", message: workFailureMessage("not-found", base) };
  if (status === 403) return { kind: "forbidden", message: workFailureMessage("forbidden", base) };
  if (status === 401 || notJson) {
    if (hasSession === true) {
      return { kind: "unauthorized", message: workFailureMessage("unauthorized", base) };
    }
    return { kind: "no-session", message: workFailureMessage("no-session", base) };
  }
  if (status !== null && status >= 400) {
    if (isPlainServerMessage(serverMessage)) return { kind: "server", message: serverMessage };
    return { kind: "server", message: workFailureMessage("server", base) };
  }
  return { kind: "ok", message: "" };
}

var decodeWorkUrl = {
  DEFAULT_WORK_BASE: DECODE_WORK_DEFAULT_BASE,
  BASE_PREF_VERSION: DECODE_WORK_BASE_PREF_VERSION,
  ALLOWED_WORK_BASES: DECODE_WORK_ALLOWED_BASES,
  SESSION_COOKIE: DECODE_WORK_SESSION_COOKIE,
  MEET_OFFER_PATH: DECODE_WORK_MEET_OFFER_PATH,
  CLIP_PATH: DECODE_WORK_CLIP_PATH,
  parseWorkBase: parseWorkBase,
  resolveWorkBase: resolveWorkBase,
  resolveStoredWorkBase: resolveStoredWorkBase,
  normalizeMeetUri: normalizeMeetUri,
  meetOfferBody: meetOfferBody,
  isPlainServerMessage: isPlainServerMessage,
  workFailureMessage: workFailureMessage,
  classifyWorkResponse: classifyWorkResponse,
  siteLabel: decodeWorkSiteLabel,
};

if (typeof globalThis !== "undefined") {
  globalThis.decodeWorkUrl = decodeWorkUrl;
}

if (typeof module !== "undefined" && module.exports) {
  module.exports = decodeWorkUrl;
}
