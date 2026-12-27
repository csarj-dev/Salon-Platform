"use client";

import { useState } from "react";
import { textAction } from "@/components/admin/panel-ui";

// Copia un enlace al portapapeles. Si el navegador no deja (página sin https, permiso denegado),
// lo enseña para copiarlo a mano.
export function CopyLinkButton({ url, label, copiedLabel }: { url: string; label: string; copiedLabel: string }) {
  const [state, setState] = useState<"idle" | "copied" | "manual">("idle");

  async function onClick() {
    try {
      await navigator.clipboard.writeText(url);
      setState("copied");
    } catch {
      setState("manual");
    }
  }

  return (
    <div className="flex flex-wrap items-center gap-2">
      <button type="button" className={textAction()} onClick={onClick}>
        {label}
      </button>
      {state === "copied" && (
        <span role="status" className="text-sm text-muted-foreground">
          {copiedLabel}
        </span>
      )}
      {state === "manual" && (
        <input
          readOnly
          autoFocus
          aria-label={label}
          value={url}
          onFocus={(e) => e.currentTarget.select()}
          className="h-9 w-64 max-w-full rounded-md border bg-background px-2 text-sm"
        />
      )}
    </div>
  );
}
