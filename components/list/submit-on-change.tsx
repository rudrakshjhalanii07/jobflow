"use client";

import type { ComponentProps } from "react";

/** A <select> that submits its GET form when changed (sort, page size). Works without JS via the form's Apply button. */
export function SubmitOnChange(props: ComponentProps<"select">) {
  return (
    // Labelled by the caller (wrapping <label> or aria-label). ux-lint-disable-next-line select-without-label
    <select
      {...props}
      onChange={(e) => {
        props.onChange?.(e);
        e.currentTarget.form?.requestSubmit();
      }}
    />
  );
}
