"use client";

import { Copy } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";

/** The local command for this application, with a copy button. */
export function PrefillCommand({ applicationId }: { applicationId: string }) {
  const command = `pnpm prefill ${applicationId}`;
  return (
    <div className="flex flex-wrap items-center gap-2">
      <code className="rounded-md bg-muted px-2.5 py-1.5 font-mono text-xs">{command}</code>
      <Button
        size="sm"
        variant="ghost"
        onClick={async () => {
          try {
            await navigator.clipboard.writeText(command);
            toast.success("Command copied");
          } catch {
            toast.error("Your browser blocked the clipboard. Select the command and copy it instead.");
          }
        }}
      >
        <Copy /> Copy
      </Button>
    </div>
  );
}
