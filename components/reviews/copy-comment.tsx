"use client";

import { useState } from "react";
import { useTranslations } from "next-intl";
import { Button } from "@/components/ui/button";

// «Copiar mi comentario», para pegarlo en Google
export function CopyComment({ text }: { text: string }) {
  const t = useTranslations("Review");
  const [state, setState] = useState<"idle" | "copied" | "failed">("idle");

  async function onClick() {
    try {
      await navigator.clipboard.writeText(text);
      setState("copied");
    } catch {
      setState("failed");
    }
  }

  return (
    <>
      <Button type="button" variant="outline" className="h-12 w-full bg-card text-base" onClick={onClick}>
        {state === "copied" ? t("copied") : t("copy")}
      </Button>
      <p role="status" className="text-sm empty:hidden">
        {state === "failed" ? t("copyError") : ""}
      </p>
    </>
  );
}
