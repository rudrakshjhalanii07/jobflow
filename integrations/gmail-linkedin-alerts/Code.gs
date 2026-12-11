/**
 * JobFlow: forward LinkedIn job-alert emails from Gmail to JobFlow.
 *
 * Runs in your own Google account (script.google.com). It reads only emails
 * from LinkedIn's job-alert addresses, sends each one to JobFlow's
 * POST /api/alerts/linkedin, and remembers which it sent. JobFlow parses the
 * email; it never fetches LinkedIn. Setup: README.md in this folder.
 *
 * Script properties (Project Settings > Script properties):
 *   JOBFLOW_URL     e.g. https://jobflow-omega-taupe.vercel.app
 *   JOBFLOW_SECRET  the deployment's INGEST_WEBHOOK_SECRET
 *
 * Functions to run from the editor:
 *   preview()    sends your 3 latest alerts as a dry run: nothing is stored;
 *                the log shows every job found and how it was screened
 *   install()    runs sendNew() every hour from now on
 *   uninstall()  stops it
 *   sendNew()    sends alerts from the last 3 days not sent yet (what the hourly trigger runs)
 */

var SENDERS = ["jobalerts-noreply@linkedin.com", "jobs-noreply@linkedin.com", "jobs-listings@linkedin.com"];
var BATCH = 10;
var MAX_BYTES = 3500000;
var KEEP_SENT_DAYS = 10;
var LABEL = "JobFlow/sent";

function config_() {
  var props = PropertiesService.getScriptProperties();
  var url = (props.getProperty("JOBFLOW_URL") || "").replace(/\/+$/, "");
  var secret = props.getProperty("JOBFLOW_SECRET") || "";
  if (!/^https:\/\//.test(url) || !secret) {
    throw new Error("Set JOBFLOW_URL (https://...) and JOBFLOW_SECRET in Project Settings > Script properties.");
  }
  return { url: url + "/api/alerts/linkedin", secret: secret };
}

function query_(days) {
  return "from:(" + SENDERS.join(" OR ") + ") newer_than:" + days + "d";
}

/** Gmail messages from the alert senders, newest first. */
function alertMessages_(days, max) {
  var out = [];
  var threads = GmailApp.search(query_(days), 0, 50);
  for (var i = 0; i < threads.length; i++) {
    var messages = threads[i].getMessages();
    for (var j = 0; j < messages.length; j++) {
      var from = messages[j].getFrom().toLowerCase();
      if (SENDERS.some(function (s) { return from.indexOf(s) >= 0; })) out.push(messages[j]);
    }
  }
  out.sort(function (a, b) { return b.getDate().getTime() - a.getDate().getTime(); });
  return out.slice(0, max);
}

function payload_(m) {
  return {
    id: m.getId(),
    from: m.getFrom(),
    subject: m.getSubject() || "",
    date: m.getDate().toISOString(),
    // Alerts are ~100 KB; the caps keep one odd email from blocking a batch.
    text: (m.getPlainBody() || "").slice(0, 500000) || undefined,
    html: (m.getBody() || "").slice(0, 1000000) || undefined,
  };
}

function post_(emails, dryRun) {
  var c = config_();
  var res = UrlFetchApp.fetch(c.url, {
    method: "post",
    contentType: "application/json",
    headers: { Authorization: "Bearer " + c.secret },
    payload: JSON.stringify({ dryRun: dryRun, emails: emails }),
    muteHttpExceptions: true,
  });
  var code = res.getResponseCode();
  var body = res.getContentText();
  if (code !== 200) throw new Error("JobFlow answered HTTP " + code + ": " + body.slice(0, 500));
  return JSON.parse(body);
}

function logReport_(report) {
  report.emails.forEach(function (e) {
    Logger.log("== " + e.subject + (e.skipped ? "  [skipped: " + e.skipped + "]" : ""));
    e.jobs.forEach(function (j) {
      Logger.log(
        "  " + (j.keep ? "KEEP" : "drop") + " | " + j.title + " | " + j.company + " | " + (j.location || "-") +
          " | " + j.relevance + " / " + (j.eligibility || "unchecked") + (j.keep ? "" : " | " + (j.reasons[0] || "")),
      );
    });
    e.problems.forEach(function (p) { Logger.log("  problem: " + p); });
    if (e.stored) Logger.log("  stored: " + JSON.stringify(e.stored));
  });
  if (report.leads) Logger.log("leads: " + JSON.stringify(report.leads));
}

/** Dry run on the 3 latest alerts: nothing is stored. Check the log. */
function preview() {
  var messages = alertMessages_(30, 3);
  if (!messages.length) {
    Logger.log("No LinkedIn job-alert email in the last 30 days (senders: " + SENDERS.join(", ") + ").");
    return;
  }
  logReport_(post_(messages.map(payload_), true));
}

/** Send alerts from the last 3 days that were not sent yet. */
function sendNew() {
  var props = PropertiesService.getScriptProperties();
  var sent = JSON.parse(props.getProperty("SENT") || "{}");
  var now = Date.now();
  Object.keys(sent).forEach(function (id) {
    if (now - sent[id] > KEEP_SENT_DAYS * 86400000) delete sent[id];
  });
  var todo = alertMessages_(3, 100).filter(function (m) { return !sent[m.getId()]; });
  var label = GmailApp.getUserLabelByName(LABEL) || GmailApp.createLabel(LABEL);
  // Batches of at most BATCH emails and MAX_BYTES (Vercel refuses bodies over 4.5 MB).
  var batches = [];
  var current = [];
  var size = 0;
  todo.forEach(function (m) {
    var p = payload_(m);
    var bytes = JSON.stringify(p).length;
    if (current.length && (current.length >= BATCH || size + bytes > MAX_BYTES)) {
      batches.push(current);
      current = [];
      size = 0;
    }
    current.push({ message: m, payload: p });
    size += bytes;
  });
  if (current.length) batches.push(current);

  batches.forEach(function (batch) {
    var report = post_(batch.map(function (b) { return b.payload; }), false); // throws on failure: retried next hour
    logReport_(report);
    batch.forEach(function (b) {
      sent[b.message.getId()] = now;
      b.message.getThread().addLabel(label);
    });
    props.setProperty("SENT", JSON.stringify(sent));
  });
  if (!todo.length) Logger.log("Nothing new.");
}

/** Run sendNew() every hour. */
function install() {
  uninstall();
  ScriptApp.newTrigger("sendNew").timeBased().everyHours(1).create();
  Logger.log("Installed: sendNew() runs every hour.");
}

function uninstall() {
  ScriptApp.getProjectTriggers().forEach(function (t) {
    if (t.getHandlerFunction() === "sendNew") ScriptApp.deleteTrigger(t);
  });
}

/**
 * Only if preview() finds no jobs in an alert: logs the latest alert's text
 * with every link cut to its path (LinkedIn links can carry sign-in tokens),
 * so it can be shared to fix the parser.
 */
function sampleForDebugging() {
  var m = alertMessages_(30, 1)[0];
  if (!m) return Logger.log("No alert found.");
  var text = (m.getPlainBody() || "").replace(/(https?:\/\/[^\s?#]+)[^\s]*/g, "$1");
  Logger.log(m.getSubject() + "\n\n" + text.slice(0, 6000));
}
