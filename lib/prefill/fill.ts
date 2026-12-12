import type { Frame } from "@playwright/test";
import type { FillPlan } from "./plan";

/**
 * Puts the plan into the form: typing, choosing options and attaching the
 * résumé. Nothing is clicked or pressed, so nothing can be submitted from
 * here. Returns the fields it couldn't fill, for you to do by hand.
 */
export async function applyPlan(frame: Frame, plan: FillPlan): Promise<string[]> {
  const failed: string[] = [];
  for (const step of plan.steps) {
    const target = frame.locator(`[data-jobflow-field="${step.optionKey ?? step.key}"]`);
    try {
      if (step.kind === "file") await target.setInputFiles(step.value);
      else if (step.kind === "select") await target.selectOption({ label: step.value });
      else if (step.kind === "radio" || step.kind === "checkbox") await target.check();
      else await target.fill(step.value);
    } catch (e) {
      failed.push(`${step.label}: ${e instanceof Error ? e.message.split("\n")[0] : e}`);
    }
  }
  return failed;
}
