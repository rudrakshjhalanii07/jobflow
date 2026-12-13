/**
 * JobFlow: the daily digest, emailed to you.
 *
 * Once a day it asks JobFlow (GET /api/digest) what changed since the last
 * digest: new jobs for you, follow-ups and interviews due, emails waiting for
 * a decision, offers to answer, jobs the link check closed. Then it emails
 * that to the Google account the script runs as, and to nobody else: the
 * recipient is always Session.getEffectiveUser(), never an address from
 * JobFlow or from a script property. It sends nothing else.
 *
 * Keep this in its own project ("JobFlow digest"). The Gmail replies script
 * (integrations/gmail-replies) promises it never sends; keeping the one send
 * call here keeps that promise checkable.
 *
 * Script properties (Project Settings > Script properties):
 *   JOBFLOW_URL        e.g. https://jobflow-omega-taupe.vercel.app
 *   JOBFLOW_SECRET     the deployment's INGEST_WEBHOOK_SECRET
 *   DIGEST_HOUR        optional, 0-23 in the project's time zone (default 8)
 *   DIGEST_SEND_EMPTY  optional, "true" to get an email on quiet days too
 *
 * Functions to run from the editor:
 *   digestPreview()    logs today's digest; sends nothing, remembers nothing
 *   digestSendNow()    sends it now (to you)
 *   digestInstall()    sends it every day at DIGEST_HOUR from now on
 *   digestUninstall()  stops it
 *   digestRun()        one run (what the trigger runs)
 */

var DIGEST_LAST_KEY = "DIGEST_LAST_SINCE";

function digestConfig_() {
  var props = PropertiesService.getScriptProperties();
  var url = (props.getProperty("JOBFLOW_URL") || "").replace(/\/+$/, "");
  var secret = props.getProperty("JOBFLOW_SECRET") || "";
  if (!/^https:\/\//.test(url) || !secret) {
    throw new Error("Set JOBFLOW_URL (https://...) and JOBFLOW_SECRET in Project Settings > Script properties.");
  }
  var hour = parseInt(props.getProperty("DIGEST_HOUR") || "8", 10);
  return {
    url: url,
    secret: secret,
    hour: hour >= 0 && hour <= 23 ? hour : 8,
    sendEmpty: (props.getProperty("DIGEST_SEND_EMPTY") || "").toLowerCase() === "true",
    last: props.getProperty(DIGEST_LAST_KEY),
  };
}

function digestFetch_(since) {
  var c = digestConfig_();
  var path = "/api/digest" + (since ? "?since=" + encodeURIComponent(since) : "");
  var res = UrlFetchApp.fetch(c.url + path, { method: "get", headers: { Authorization: "Bearer " + c.secret }, muteHttpExceptions: true });
  if (res.getResponseCode() !== 200) throw new Error("JobFlow answered HTTP " + res.getResponseCode() + ": " + res.getContentText().slice(0, 500));
  return JSON.parse(res.getContentText());
}

/** Sends the digest to the script's own account. `force` sends even when there is nothing new. */
function digestSend_(force) {
  var c = digestConfig_();
  var startedAt = new Date().toISOString();
  var d = digestFetch_(c.last);
  if (d.empty && !force && !c.sendEmpty) {
    Logger.log("Nothing new since " + d.since + "; no email sent.");
    PropertiesService.getScriptProperties().setProperty(DIGEST_LAST_KEY, startedAt);
    return;
  }
  var me = Session.getEffectiveUser().getEmail();
  if (!me) throw new Error("Could not tell which account this script runs as; nothing sent.");
  MailApp.sendEmail({ to: me, subject: d.subject, body: d.text, htmlBody: d.html, name: "JobFlow" });
  // Only after the email went out, so a failed run is covered by the next one.
  PropertiesService.getScriptProperties().setProperty(DIGEST_LAST_KEY, startedAt);
  Logger.log("Sent to " + me + ": " + d.subject);
}

function digestPreview() {
  var c = digestConfig_();
  var d = digestFetch_(c.last);
  Logger.log("Since " + d.since + (d.empty ? " (nothing new; the daily run would " + (c.sendEmpty ? "still send" : "send nothing") + ")" : ""));
  Logger.log("Subject: " + d.subject);
  Logger.log(d.text);
}

function digestSendNow() {
  digestSend_(true);
}

function digestRun() {
  digestSend_(false);
}

function digestInstall() {
  var c = digestConfig_();
  digestUninstall();
  ScriptApp.newTrigger("digestRun").timeBased().everyDays(1).atHour(c.hour).create();
  Logger.log("Installed: digestRun() sends the digest every day around " + c.hour + ":00 (" + Session.getScriptTimeZone() + ").");
}

function digestUninstall() {
  ScriptApp.getProjectTriggers().forEach(function (t) {
    if (t.getHandlerFunction() === "digestRun") ScriptApp.deleteTrigger(t);
  });
}
