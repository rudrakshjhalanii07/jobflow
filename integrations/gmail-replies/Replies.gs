/**
 * JobFlow: application emails and outreach drafts, between Gmail and JobFlow.
 *
 * Runs in your own Google account (script.google.com), next to the LinkedIn
 * alerts script or on its own. Every 15 minutes it:
 *   1. asks JobFlow which senders matter (companies and people you applied
 *      to or wrote to, ATS and assessment senders, company names in subjects)
 *      and forwards only those emails, as plain text (at most 20,000
 *      characters each). JobFlow keeps a short snippet, never the email.
 *   2. creates the Gmail drafts you asked for in JobFlow (approved outreach,
 *      "Create Gmail draft"). It NEVER sends: there is no send call in this
 *      file. You open Drafts, read, and send yourself.
 *   3. checks drafts it made: sent by you (JobFlow marks the outreach sent and
 *      schedules a follow-up), still a draft, or deleted.
 * Setup: README.md in this folder.
 *
 * Script properties (Project Settings > Script properties), the same two as
 * the LinkedIn alerts script:
 *   JOBFLOW_URL     e.g. https://jobflow-omega-taupe.vercel.app
 *   JOBFLOW_SECRET  the deployment's INGEST_WEBHOOK_SECRET
 *
 * Functions to run from the editor:
 *   mailPreview()    dry run on the last 7 days: shows what would be forwarded and how
 *                    JobFlow reads it; stores nothing, creates no draft
 *   mailInstall()    runs mailSync() every 15 minutes from now on
 *   mailUninstall()  stops it
 *   mailSync()       one run (what the trigger runs)
 */

var MAIL_DAYS = 2;
var MAIL_MAX_TEXT = 20000;
var MAIL_BATCH = 25;
var MAIL_KEEP_DAYS = 14;
var MAIL_LABEL = "JobFlow/read";
var MAIL_SKIP_SENDERS = ["jobalerts-noreply@linkedin.com", "jobs-noreply@linkedin.com", "jobs-listings@linkedin.com"];

function mailConfig_() {
  var props = PropertiesService.getScriptProperties();
  var url = (props.getProperty("JOBFLOW_URL") || "").replace(/\/+$/, "");
  var secret = props.getProperty("JOBFLOW_SECRET") || "";
  if (!/^https:\/\//.test(url) || !secret) {
    throw new Error("Set JOBFLOW_URL (https://...) and JOBFLOW_SECRET in Project Settings > Script properties.");
  }
  return { url: url, secret: secret };
}

function mailCall_(method, path, body) {
  var c = mailConfig_();
  var options = {
    method: method,
    headers: { Authorization: "Bearer " + c.secret },
    muteHttpExceptions: true,
  };
  if (body) {
    options.contentType = "application/json";
    options.payload = JSON.stringify(body);
  }
  var res = UrlFetchApp.fetch(c.url + path, options);
  var code = res.getResponseCode();
  var text = res.getContentText();
  if (code !== 200) throw new Error("JobFlow answered HTTP " + code + " on " + path + ": " + text.slice(0, 500));
  return JSON.parse(text);
}

function addressOf_(from) {
  var m = /<([^>]+)>/.exec(from);
  return (m ? m[1] : from).trim().toLowerCase();
}

function baseDomain_(domain) {
  var parts = domain.toLowerCase().split(".");
  if (parts.length <= 2) return parts.join(".");
  var twoLevel = /^(co|com|org|net|ac|gov|edu)$/.test(parts[parts.length - 2]) && parts[parts.length - 1].length === 2;
  return parts.slice(twoLevel ? -3 : -2).join(".");
}

function mentions_(text, name) {
  var escaped = name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  return new RegExp("(^|[^A-Za-z0-9])" + escaped + "($|[^A-Za-z0-9])", "i").test(text);
}

/** Is this email one JobFlow asked for? Decided here, so nothing else leaves Gmail. */
function watched_(message, watch) {
  var from = addressOf_(message.getFrom());
  if (MAIL_SKIP_SENDERS.indexOf(from) >= 0) return false;
  if (watch.addresses.indexOf(from) >= 0) return true;
  var domain = baseDomain_(from.slice(from.lastIndexOf("@") + 1));
  if (watch.domains.indexOf(domain) >= 0) return true;
  if (watch.threads.indexOf(message.getThread().getId()) >= 0) return true;
  var subject = message.getSubject() || "";
  return watch.names.some(function (n) { return n.length >= 3 && mentions_(subject, n); });
}

function mailPayload_(m) {
  return {
    id: m.getId(),
    threadId: m.getThread().getId(),
    from: m.getFrom(),
    subject: (m.getSubject() || "").slice(0, 1000),
    date: m.getDate().toISOString(),
    text: (m.getPlainBody() || "").slice(0, MAIL_MAX_TEXT),
  };
}

/** Received (not sent by you) messages from the last `days` days, newest first. */
function recentMessages_(days) {
  var me = Session.getActiveUser().getEmail().toLowerCase();
  var out = [];
  var threads = GmailApp.search("newer_than:" + days + "d -in:spam -in:trash -in:drafts", 0, 200);
  for (var i = 0; i < threads.length; i++) {
    var messages = threads[i].getMessages();
    for (var j = 0; j < messages.length; j++) {
      var m = messages[j];
      if (m.isDraft() || addressOf_(m.getFrom()) === me) continue;
      if (Date.now() - m.getDate().getTime() > days * 86400000) continue;
      out.push(m);
    }
  }
  out.sort(function (a, b) { return b.getDate().getTime() - a.getDate().getTime(); });
  return out;
}

function logInbound_(report) {
  report.messages.forEach(function (m) {
    Logger.log(
      (m.matched ? "MATCH" : "skip ") + " | " + m.kind + " | " + m.subject +
        (m.by ? " | by " + m.by : "") + (m.suggestion ? " | suggests " + m.suggestion : "") +
        (m.stored ? " | " + m.stored : "") + (m.reason ? " | " + m.reason : ""),
    );
  });
}

/** Dry run on the last 7 days: nothing is stored and no draft is created. */
function mailPreview() {
  var watch = mailCall_("get", "/api/mail/watch");
  Logger.log("Watching " + watch.addresses.length + " addresses, " + watch.domains.length + " domains, " + watch.names.length + " company names.");
  var todo = recentMessages_(7).filter(function (m) { return watched_(m, watch); }).slice(0, 30);
  if (!todo.length) {
    Logger.log("No email in the last 7 days from a watched sender.");
  } else {
    logInbound_(mailCall_("post", "/api/mail/inbound", { dryRun: true, messages: todo.map(mailPayload_) }));
  }
  var drafts = mailCall_("get", "/api/mail/drafts");
  Logger.log("Drafts waiting to be created: " + drafts.create.length + "; drafts being tracked: " + drafts.track.length + " (preview creates none).");
}

/** One run: forward watched emails, create requested drafts, check tracked drafts. */
function mailSync() {
  var props = PropertiesService.getScriptProperties();
  var seen = JSON.parse(props.getProperty("MAIL_SEEN") || "{}");
  var now = Date.now();
  Object.keys(seen).forEach(function (id) {
    if (now - seen[id] > MAIL_KEEP_DAYS * 86400000) delete seen[id];
  });

  // 1. Emails.
  var watch = mailCall_("get", "/api/mail/watch");
  var todo = recentMessages_(MAIL_DAYS).filter(function (m) { return !seen[m.getId()] && watched_(m, watch); });
  var label = GmailApp.getUserLabelByName(MAIL_LABEL) || GmailApp.createLabel(MAIL_LABEL);
  for (var i = 0; i < todo.length; i += MAIL_BATCH) {
    var batch = todo.slice(i, i + MAIL_BATCH);
    var report = mailCall_("post", "/api/mail/inbound", { dryRun: false, messages: batch.map(mailPayload_) }); // throws: retried next run
    logInbound_(report);
    var matched = {};
    report.messages.forEach(function (r) { if (r.matched) matched[r.id] = true; });
    batch.forEach(function (m) {
      seen[m.getId()] = now;
      if (matched[m.getId()]) m.getThread().addLabel(label);
    });
    props.setProperty("MAIL_SEEN", JSON.stringify(seen));
  }

  // 2 and 3. Drafts: create the ones asked for, check the ones made.
  var work = mailCall_("get", "/api/mail/drafts");
  var results = [];
  work.create.forEach(function (d) {
    try {
      var draft;
      if (d.threadId) {
        var thread = GmailApp.getThreadById(d.threadId);
        draft = thread ? thread.createDraftReply(d.body) : null;
      }
      if (!draft) draft = GmailApp.createDraft(d.to, d.subject, d.body);
      results.push({ outreachId: d.outreachId, state: "created", draftId: draft.getId(), threadId: draft.getMessage().getThread().getId() });
    } catch (e) {
      results.push({ outreachId: d.outreachId, state: "failed", error: String(e).slice(0, 900) });
    }
  });
  var me = Session.getActiveUser().getEmail().toLowerCase();
  work.track.forEach(function (t) {
    var stillDraft = false;
    try {
      stillDraft = Boolean(GmailApp.getDraft(t.draftId));
    } catch (e) {
      stillDraft = false;
    }
    if (stillDraft) return;
    var since = t.createdAt ? Date.parse(t.createdAt) : 0;
    var thread = t.threadId ? GmailApp.getThreadById(t.threadId) : null;
    var sent = thread
      ? thread.getMessages().filter(function (m) {
          return !m.isDraft() && addressOf_(m.getFrom()) === me && m.getDate().getTime() >= since;
        })
      : [];
    if (sent.length) results.push({ outreachId: t.outreachId, state: "sent", threadId: t.threadId, sentAt: sent[sent.length - 1].getDate().toISOString() });
    else results.push({ outreachId: t.outreachId, state: "gone" });
  });
  if (results.length) Logger.log("Drafts: " + JSON.stringify(mailCall_("post", "/api/mail/drafts", { results: results }).results));
  if (!todo.length && !results.length) Logger.log("Nothing new.");
}

/** Run mailSync() every 15 minutes. */
function mailInstall() {
  mailUninstall();
  ScriptApp.newTrigger("mailSync").timeBased().everyMinutes(15).create();
  Logger.log("Installed: mailSync() runs every 15 minutes.");
}

function mailUninstall() {
  ScriptApp.getProjectTriggers().forEach(function (t) {
    if (t.getHandlerFunction() === "mailSync") ScriptApp.deleteTrigger(t);
  });
}
