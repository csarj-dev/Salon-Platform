"use client";

import { useState, useTransition } from "react";
import { useTranslations } from "next-intl";
import { checkSalesNowAction, setReconciledAction } from "@/app/[locale]/admin/(panel)/payments/actions";
import { textAction } from "@/components/admin/panel-ui";
import { Button } from "@/components/ui/button";

// «Comprobar ahora»: lee las ventas de Koibox y dice cuántas cuadran
export function CheckSalesButton() {
  const t = useTranslations("Admin.payments");
  const [pending, startTransition] = useTransition();
  const [message, setMessage] = useState<{ text: string; error: boolean } | null>(null);

  function onClick() {
    setMessage(null);
    startTransition(async () => {
      const r = await checkSalesNowAction();
      if (!r.ok) setMessage({ text: t(`errors.${r.error}`), error: true });
      else if (r.failed > 0) setMessage({ text: t("checkFailed", { count: r.failed }), error: true });
      else setMessage({ text: t("checked", { checked: r.checked, settled: r.settled }), error: false });
    });
  }

  return (
    <div className="flex flex-col items-end gap-1">
      <Button variant="outline" className="h-10 px-4" disabled={pending} onClick={onClick}>
        {pending ? t("checking") : t("checkNow")}
      </Button>
      {message && (
        <p role={message.error ? "alert" : "status"} className={message.error ? "text-sm text-destructive" : "text-sm text-muted-foreground"}>
          {message.text}
        </p>
      )}
    </div>
  );
}

// «Marcar cuadrada» o «Desmarcar» en una fila
export function ReconcileButton({ paymentId, reconciled }: { paymentId: number; reconciled: boolean }) {
  const t = useTranslations("Admin.payments");
  const [pending, startTransition] = useTransition();
  const [error, setError] = useState<string | null>(null);

  function onClick() {
    setError(null);
    startTransition(async () => {
      const r = await setReconciledAction([paymentId], !reconciled);
      if (!r.ok) setError(t(`errors.${r.error}`));
    });
  }

  return (
    <span className="inline-flex flex-col gap-1">
      <button type="button" className={textAction()} disabled={pending} onClick={onClick}>
        {pending ? t("saving") : reconciled ? t("unmark") : t("mark")}
      </button>
      {error && (
        <span role="alert" className="text-sm text-destructive">
          {error}
        </span>
      )}
    </span>
  );
}

// «Marcar todas cuadradas»: las que faltan de lo que se ve, después de confirmarlo
export function ReconcileAllButton({ paymentIds }: { paymentIds: number[] }) {
  const t = useTranslations("Admin.payments");
  const [pending, startTransition] = useTransition();
  const [error, setError] = useState<string | null>(null);
  if (paymentIds.length === 0) return null;

  function onClick() {
    if (!window.confirm(t("confirmMarkAll", { count: paymentIds.length }))) return;
    setError(null);
    startTransition(async () => {
      const r = await setReconciledAction(paymentIds, true);
      if (!r.ok) setError(t(`errors.${r.error}`));
    });
  }

  return (
    <span className="inline-flex flex-col gap-1">
      <button type="button" className={textAction()} disabled={pending} onClick={onClick}>
        {pending ? t("saving") : t("markAll", { count: paymentIds.length })}
      </button>
      {error && (
        <span role="alert" className="text-sm text-destructive">
          {error}
        </span>
      )}
    </span>
  );
}