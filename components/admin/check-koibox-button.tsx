"use client";

import { useState, useTransition } from "react";
import { useTranslations } from "next-intl";
import { checkKoiboxAction } from "@/app/[locale]/admin/(panel)/appointments/actions";
import { Button } from "@/components/ui/button";

// «Comprobar en Koibox»: mira si recepción anuló allí esta cita (sin esperar al cron)
export function CheckKoiboxButton({ appointmentId }: { appointmentId: number }) {
  const t = useTranslations("Admin.card.koibox");
  const [message, setMessage] = useState<{ ok: boolean; text: string } | null>(null);
  const [pending, startTransition] = useTransition();

  function onClick() {
    setMessage(null);
    startTransition(async () => {
      const result = await checkKoiboxAction(appointmentId);
      if (result.ok) setMessage({ ok: true, text: result.cancelled ? t("checkCancelled") : t("checkStill") });
      else if (result.error === "checkFailed") setMessage({ ok: false, text: t("errors.checkFailed", { message: result.message }) });
      else setMessage({ ok: false, text: t(`errors.${result.error}`) });
    });
  }

  return (
    <div className="flex flex-wrap items-center gap-2">
      <Button type="button" variant="outline" className="h-10 border-foreground bg-card px-4" onClick={onClick} disabled={pending}>
        {pending ? t("checking") : t("check")}
      </Button>
      {message && (
        <span role="status" className={message.ok ? "text-sm text-muted-foreground" : "text-sm text-danger"}>
          {message.text}
        </span>
      )}
    </div>
  );
}
