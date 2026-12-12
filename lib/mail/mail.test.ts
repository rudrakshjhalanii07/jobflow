import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { classifyMail, newPart, snippetOf } from "./classify";
import { baseDomain, contactFromSender, matchMail, mentionsName, parseAddress, suggestedStatus, websiteDomain, type MailCandidate } from "./match";

// Fictional companies and people throughout.

describe("classifyMail", () => {
  const read = (subject: string, text = "") => classifyMail({ subject, text });

  it("reads a rejection even when it thanks you for applying", () => {
    const r = read("Your application to Lumen Labs", "Thank you for applying to Lumen Labs. Unfortunately, we have decided to move forward with other candidates.");
    expect(r.kind).toBe("rejection");
    expect(r.quote).toContain("Unfortunately");
  });
  it("reads other rejection wordings", () => {
    expect(read("Update", "We will not be moving forward with your application.").kind).toBe("rejection");
    expect(read("Update", "We regret to inform you that the position has been filled.").kind).toBe("rejection");
  });
  it("reads confirmations", () => {
    expect(read("Thanks for applying to Lumen Labs!").kind).toBe("received");
    expect(read("Application received", "We have received your application and will review it.").kind).toBe("received");
  });
  it("reads interview invitations", () => {
    expect(read("Next steps", "We'd love to schedule a call with you. What is your availability next week?").kind).toBe("interview");
    expect(read("Hello", "Please pick a slot: https://calendly.com/jane-lumen/30min").kind).toBe("interview");
  });
  it("reads assessments", () => {
    expect(read("Lumen Labs coding challenge", "Please complete the assessment on HackerRank within 3 days.").kind).toBe("assessment");
    expect(read("Next step", "Here is our take-home assignment.").kind).toBe("assessment");
  });
  it("reads offers, not benefits copy", () => {
    expect(read("Offer", "We are pleased to extend an offer for the role.").kind).toBe("offer");
    expect(read("Thanks for applying", "We offer flexible hours and great benefits.").kind).toBe("received");
  });
  it("ignores the quoted thread under a reply", () => {
    const text = "Sounds good, talk soon.\n\nOn Tue, 3 Dec 2026 at 10:00, Jane <jane@lumen.example> wrote:\n> Unfortunately we are not moving forward";
    expect(newPart(text)).toBe("Sounds good, talk soon.\n");
    expect(read("Re: hello", text).kind).toBe("other");
  });
  it("keeps snippets short", () => {
    expect(snippetOf("x".repeat(1000)).length).toBeLessThanOrEqual(300);
  });
});

describe("addresses and domains", () => {
  it("parses senders", () => {
    expect(parseAddress('"Jane Rao" <Jane@Lumen.Example>')).toEqual({ name: "Jane Rao", email: "jane@lumen.example" });
    expect(parseAddress("noreply@lumen.example")).toEqual({ name: null, email: "noreply@lumen.example" });
    expect(parseAddress("not an address")).toBeNull();
  });
  it("reduces domains", () => {
    expect(baseDomain("mail.lumen.co.in")).toBe("lumen.co.in");
    expect(baseDomain("eu.greenhouse.io")).toBe("greenhouse.io");
    expect(websiteDomain("https://www.lumen.example/careers")).toBe("lumen.example");
    expect(websiteDomain("gmail.com")).toBeNull();
  });
  it("matches names as whole words only", () => {
    expect(mentionsName("Your application to Lumen Labs", "Lumen Labs")).toBe(true);
    expect(mentionsName("Illuminated", "Lumen")).toBe(false);
    expect(mentionsName("The team", "The")).toBe(false);
  });
  it("offers people, not robots or ATS senders, as contacts", () => {
    expect(contactFromSender({ name: "Jane Rao", email: "jane@lumen.example" })).toEqual({ name: "Jane Rao", email: "jane@lumen.example" });
    expect(contactFromSender({ name: "Lumen Labs", email: "no-reply@lumen.example" })).toBeNull();
    expect(contactFromSender({ name: "Lumen Hiring Team", email: "notifications@greenhouse.io" })).toBeNull();
    expect(contactFromSender({ name: null, email: "jane@lumen.example" })).toBeNull();
  });
});

describe("matchMail", () => {
  const cand = (over: Partial<MailCandidate>): MailCandidate => ({
    applicationId: "a1",
    jobTitle: "Backend Engineer",
    names: ["Lumen Labs"],
    domains: ["lumen.example"],
    contactEmails: [],
    threadIds: [],
    closed: false,
    ...over,
  });
  const mail = (over: Partial<{ fromEmail: string; threadId: string; subject: string; text: string }>) => ({ fromEmail: "x@other.example", threadId: "t1", subject: "", text: "", ...over });

  it("links by a thread already linked", () => {
    expect(matchMail(mail({ threadId: "t9" }), [cand({ threadIds: ["t9"] })], []).by).toBe("thread");
  });
  it("links replies to outreach threads", () => {
    const m = matchMail(mail({ threadId: "t5" }), [cand({})], [{ outreachId: "o1", threadId: "t5", applicationId: "a1", contactId: null, toEmail: null }]);
    expect(m).toMatchObject({ by: "outreach", outreachId: "o1", applicationId: "a1" });
  });
  it("links by the company's own domain", () => {
    expect(matchMail(mail({ fromEmail: "jane@lumen.example" }), [cand({})], [])).toMatchObject({ by: "domain", applicationId: "a1" });
  });
  it("links an ATS email by the company named in it", () => {
    const m = matchMail(mail({ fromEmail: "no-reply@greenhouse.io", subject: "Thank you for applying", text: "Thanks for your interest in Lumen Labs." }), [cand({})], []);
    expect(m).toMatchObject({ by: "name", applicationId: "a1" });
  });
  it("needs the subject to name the company when the sender isn't an ATS", () => {
    const body = mail({ fromEmail: "news@digest.example", subject: "Weekly digest", text: "Lumen Labs raised a round" });
    expect(matchMail(body, [cand({ domains: [] })], []).by).toBeNull();
  });
  it("never links by a free-mail domain", () => {
    expect(matchMail(mail({ fromEmail: "someone@gmail.com" }), [cand({ domains: ["gmail.com"] })], []).by).toBeNull();
  });
  it("picks by job title when several applications share a company, else asks", () => {
    const two = [cand({ applicationId: "a1", jobTitle: "Backend Engineer" }), cand({ applicationId: "a2", jobTitle: "Product Manager" })];
    expect(matchMail(mail({ fromEmail: "jane@lumen.example", subject: "Your Product Manager application" }), two, []).applicationId).toBe("a2");
    const asked = matchMail(mail({ fromEmail: "jane@lumen.example", subject: "Hello" }), two, []);
    expect(asked.applicationId).toBeNull();
    expect(asked.candidates).toEqual(["a1", "a2"]);
  });
});

describe("suggestedStatus", () => {
  const at = (system_key: string | null, is_closed = false) => ({ system_key, is_closed });
  it("suggests only moves forward", () => {
    expect(suggestedStatus("received", at("ready_for_review"))).toBe("applied");
    expect(suggestedStatus("received", at("applied"))).toBeNull();
    expect(suggestedStatus("interview", at("applied"))).toBe("interview");
    expect(suggestedStatus("assessment", at("interview"))).toBeNull();
    expect(suggestedStatus("offer", at("interview"))).toBe("offer");
  });
  it("suggests rejection from any open stage, nothing once closed", () => {
    expect(suggestedStatus("rejection", at("interview"))).toBe("rejected");
    expect(suggestedStatus("rejection", at("rejected", true))).toBeNull();
    expect(suggestedStatus("other", at("applied"))).toBeNull();
  });
});

describe("the Gmail script", () => {
  const source = readFileSync(new URL("../../integrations/gmail-replies/Replies.gs", import.meta.url), "utf8");
  it("never sends email", () => {
    expect(source).not.toMatch(/sendEmail|\.send\(|MailApp|\.reply\(|\.replyAll\(|\.forward\(/);
  });
  it("only creates drafts", () => {
    expect(source).toMatch(/createDraft\(/);
    expect(source).toMatch(/createDraftReply\(/);
  });
});
