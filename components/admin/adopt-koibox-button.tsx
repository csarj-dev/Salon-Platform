"use client";

import { useState, useTransition } from "react";
import { useTranslations } from "next-intl";
import { useRouter } from "@/i18n/navigation";
import { adoptKoiboxAction } from "@/app/[locale]/admin/(panel)/appointments/actions";
import { Button } from "@/components/ui/button";

// «Gestionar desde la app»: trae la cita de Koibox a la app y abre su ficha.
// Si Koibox no tiene un móvil válido de la clienta, lo pide antes.
export function AdoptKoiboxButton({
  account,
  koiboxAppointmentId,
  needsPhone,
  openHref, // la ficha de la cita nueva: lleva «__ID__» donde va su número
}: {
  account: string;
  koiboxAppointmentId: number;
  needsPhone: boolean;
  openHref: string;
}) {
  const t = useTranslations("Admin.agenda.koiboxAppt");
  const router = useRouter();
  const [phone, setPhone] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();

  function onClick() {
    setError(null);
    startTransition(async () => {
      const result = await adoptKoiboxAction({ account, koiboxAppointmentId, phone: needsPhone ? phone : undefined });
      if (result.ok) {
        router.replace(openHref.replace("__ID__", String(result.appointmentId)), { scroll: false });
        return;
      }
      if (result.error === "serviceUnlinked" || result.error === "serviceMismatch") {
        setError(t(`errors.${result.error}`, { names: result.names }));
      } else if (result.error === "koibox") {
        setError(t("errors.koibox", { message: result.message }));
      } else {
        setError(t(`errors.${result.error}`));
      }
    });
  }

  return (
    <div className="space-y-2">
      {needsPhone && (
        <label className="block space-y-1 text-sm">
          <span className="font-medium">{t("phoneLabel")}</span>
          <input
            type="tel"
            inputMode="tel"
            autoComplete="off"
            value={phone}
            onChange={(e) => setPhone(e.target.value)}
            className="h-11 w-full rounded-md border bg-card px-3 outline-none focus-visible:ring-2 focus-visible:ring-ring"
          />
        </label>
      )}
      <Button
        type="button"
        className="h-11 w-full"
        onClick={onClick}
        disabled={pending || (needsPhone && phone.trim().length < 9)}
      >
        {pending ? t("adopting") : t("adopt")}
      </Button>
      <p className="text-xs text-muted-foreground">{t("adoptHint")}</p>
      {error && (
        <p role="alert" className="text-sm text-danger">
          {error}
        </p>
      )}
    </div>
  );
}
