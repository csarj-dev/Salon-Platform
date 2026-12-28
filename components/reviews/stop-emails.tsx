"use client";

import { useState, useTransition } from "react";
import { useTranslations } from "next-intl";
import { stopReviewEmailsAction } from "@/app/[locale]/(site)/review/[token]/actions";
import { Button } from "@/components/ui/button";

// La baja se confirma con un botón: algunos correos abren solos los enlaces para revisarlos, y con
// solo abrir la página darían de baja a la clienta sin querer.
export function StopEmails({ token }: { token: string }) {
  const t = useTranslations("Review");
  const [state, setState] = useState<"ask" | "done" | "notFound" | "server">("ask");
  const [pending, startTransition] = useTransition();

  if (state === "done") {
    return (
      <p role="status" className="font-medium">
        {t("stop.done")}
      </p>
    );
  }
  return (
    <div className="space-y-3">
      <Button
        type="button"
        className="h-12 px-6 text-base"
        disabled={pending}
        onClick={() =>
          startTransition(async () => {
            const result = await stopReviewEmailsAction(token).catch(() => ({ ok: false, error: "server" }) as const);
            setState(result.ok ? "done" : result.error === "notFound" ? "notFound" : "server");
          })
        }
      >
        {pending ? t("sending") : t("stop.button")}
      </Button>
      {state !== "ask" && (
        <p role="alert" className="text-sm text-destructive">
          {t(`errors.${state}`)}
        </p>
      )}
    </div>
  );
}
