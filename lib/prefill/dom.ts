// Code that runs inside the application form's page (every frame), passed to
// Playwright as functions. Each must be self-contained: no imports, no outer
// variables. It reads the form; it never clicks, submits or navigates.

import type { CapturedField, FormField } from "./plan";

type JobflowGlobal = {
  labelFor: (el: Element) => { text: string; star: boolean };
  collect: () => CapturedField[];
};

/**
 * Installed before any page script (addInitScript). Defines
 * window.__jobflow (label reading, value collection, shared with
 * extractFields) and listens, in the capture phase, for the owner's own
 * submit: a form submit event, or a click on a submit-like button. Then it
 * sends the form's values to window.__jobflowCapture (a Playwright binding).
 * It only listens; it never presses anything.
 */
export function installCapture() {
  const w = window as unknown as { __jobflow?: JobflowGlobal; __jobflowCapture?: (p: unknown) => void };
  if (w.__jobflow) return;
  const clean = (s: string | null | undefined) =>
    (s ?? "")
      .replace(/\s+/g, " ")
      .replace(/\s*\*\s*$/, "")
      .trim()
      .slice(0, 300);
  const textOf = (el: Element | null | undefined) => (el ? ((el as HTMLElement).innerText ?? el.textContent ?? "") : "");

  function groupLabel(el: Element): string {
    const legend = el.closest("fieldset")?.querySelector("legend");
    if (legend) return textOf(legend);
    const group = el.closest('[role="radiogroup"], [role="group"]');
    if (group?.getAttribute("aria-label")) return group.getAttribute("aria-label") ?? "";
    const labelledby = group?.getAttribute("aria-labelledby");
    if (labelledby) return labelledby.split(/\s+/).map((id) => textOf(document.getElementById(id))).join(" ");
    // A question block: the nearest container with a label that isn't this option's own.
    let node: Element | null = el.parentElement;
    for (let i = 0; node && i < 6; i++, node = node.parentElement) {
      const candidates = Array.from(node.querySelectorAll("label, legend, .application-label, [class*='label'], [class*='question'] > div, h3, h4, p"));
      const own = (el as HTMLInputElement).labels ? Array.from((el as HTMLInputElement).labels ?? []) : [];
      const found = candidates.find((c) => !own.includes(c as HTMLLabelElement) && !c.contains(el) && !c.querySelector("input, select, textarea") && clean(textOf(c)));
      if (found) return textOf(found);
    }
    return "";
  }

  function labelFor(el: Element): { text: string; star: boolean } {
    const input = el as HTMLInputElement;
    const type = (input.type || "").toLowerCase();
    let raw = "";
    if (type === "radio" || type === "checkbox") {
      const group = groupLabel(el);
      const own = textOf(input.labels?.[0]) || textOf(el.closest("label"));
      raw = type === "radio" ? group || own : own || group;
    } else {
      raw =
        textOf(input.labels?.[0]) ||
        (el.getAttribute("aria-labelledby") ?? "")
          .split(/\s+/)
          .filter(Boolean)
          .map((id) => textOf(document.getElementById(id)))
          .join(" ") ||
        el.getAttribute("aria-label") ||
        textOf(el.closest("label")) ||
        groupLabel(el) ||
        el.getAttribute("placeholder") ||
        "";
    }
    return { text: clean(raw) || clean(el.getAttribute("name")), star: /\*\s*$/.test(raw.trim()) };
  }

  function optionLabel(el: HTMLInputElement): string {
    return clean(textOf(el.labels?.[0]) || textOf(el.closest("label")) || el.getAttribute("aria-label") || el.value);
  }

  function collect(): CapturedField[] {
    const out: CapturedField[] = [];
    const seenRadio = new Set<string>();
    for (const el of Array.from(document.querySelectorAll("input, select, textarea"))) {
      const input = el as HTMLInputElement;
      const type = el.tagName === "INPUT" ? (input.type || "text").toLowerCase() : el.tagName.toLowerCase();
      if (["hidden", "submit", "button", "image", "reset", "password"].includes(type)) continue;
      const label = labelFor(el).text;
      const name = input.name || input.id || "";
      if (type === "radio") {
        const group = name || label;
        if (seenRadio.has(group)) continue;
        seenRadio.add(group);
        const checked = name ? (document.querySelector(`input[type="radio"][name="${CSS.escape(name)}"]:checked`) as HTMLInputElement | null) : input.checked ? input : null;
        out.push({ label, name, type, value: checked ? optionLabel(checked) : "" });
      } else if (type === "checkbox") {
        out.push({ label, name, type, value: input.checked ? "checked" : "" });
      } else if (type === "file") {
        out.push({ label, name, type, value: Array.from(input.files ?? []).map((f) => f.name).join(", ") });
      } else if (el.tagName === "SELECT") {
        const s = el as HTMLSelectElement;
        out.push({ label, name, type: "select", value: Array.from(s.selectedOptions).map((o) => clean(o.textContent)).join(", ") });
      } else {
        out.push({ label, name, type, value: (input.value ?? "").slice(0, 20000) });
      }
    }
    return out;
  }

  w.__jobflow = { labelFor, collect };

  let last = 0;
  const send = () => {
    const now = Date.now();
    if (now - last < 3000 || typeof w.__jobflowCapture !== "function") return;
    last = now;
    try {
      w.__jobflowCapture({ url: location.href, fields: collect() });
    } catch {
      // The snapshot is a record, never a reason to get in the way of your submit.
    }
  };
  document.addEventListener("submit", send, true);
  document.addEventListener(
    "click",
    (e) => {
      const b = (e.target as Element | null)?.closest?.("button, input[type=submit], [role=button]") as HTMLButtonElement | null;
      if (!b) return;
      const text = clean(b.innerText || b.value || b.getAttribute("aria-label"));
      if ((b.type === "submit" && b.closest("form")) || /^(submit|send)( (my|your))?( application)?$|^apply( now)?$|^submit application$/i.test(text)) send();
    },
    true,
  );
}

/**
 * Reads the form's fields and tags each element with data-jobflow-field, so
 * the script can address it. Radios become one field per group, each option
 * keeping its own key.
 */
export function extractFields(): FormField[] {
  const j = (window as unknown as { __jobflow?: JobflowGlobal }).__jobflow;
  if (!j) return [];
  const fields: FormField[] = [];
  const radios = new Map<string, FormField>();
  let n = 0;
  for (const el of Array.from(document.querySelectorAll("input, select, textarea"))) {
    const input = el as HTMLInputElement;
    const type = el.tagName === "INPUT" ? (input.type || "text").toLowerCase() : el.tagName.toLowerCase();
    if (["hidden", "submit", "button", "image", "reset", "search"].includes(type)) continue;
    if (input.disabled || input.readOnly) continue;
    const style = getComputedStyle(el);
    const shown = (el as HTMLElement).offsetParent !== null && style.visibility !== "hidden";
    if (!shown && type !== "file") continue;
    const key = String(n++);
    el.setAttribute("data-jobflow-field", key);
    const { text, star } = j.labelFor(el);
    const required = input.required || el.getAttribute("aria-required") === "true" || star;
    const name = input.name || input.id || "";
    if (type === "radio") {
      const group = name || text;
      const optionText = ((input.labels?.[0]?.textContent ?? el.closest("label")?.textContent ?? input.value) || "").replace(/\s+/g, " ").trim();
      const existing = radios.get(group);
      if (existing) {
        existing.options.push({ key, label: optionText, value: input.value });
        existing.required ||= required;
      } else {
        const field: FormField = { key, kind: "radio", label: text, name, required, options: [{ key, label: optionText, value: input.value }] };
        radios.set(group, field);
        fields.push(field);
      }
      continue;
    }
    const kind: FormField["kind"] =
      el.tagName === "SELECT"
        ? "select"
        : el.tagName === "TEXTAREA"
          ? "textarea"
          : (["text", "email", "tel", "url", "number", "checkbox", "file"] as const).find((k) => k === type) ?? "other";
    const options =
      el.tagName === "SELECT"
        ? Array.from((el as HTMLSelectElement).options).map((o) => ({ label: (o.textContent ?? "").replace(/\s+/g, " ").trim(), value: o.value }))
        : [];
    fields.push({ key, kind, label: text, name, required, options, accept: input.accept || undefined });
  }
  return fields;
}
