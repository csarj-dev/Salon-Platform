"use client";

import { useEffect, useId, useRef, useState, useTransition } from "react";
import { Link, useRouter } from "@/i18n/navigation";
import { Button } from "@/components/ui/button";
import { retryCardPaymentAction } from "@/app/[locale]/(site)/booking/confirmed/[token]/actions";
import type { PaymentForm } from "@/lib/redsys/gateway";

// Lleva a la clienta a la página de pago de Redsys: un formulario oculto que se envía solo.
// (Redsys pide un POST con los datos firmados, así que no basta con cambiar de dirección.)
export function PayRedirect({ form }: { form: PaymentForm }) {
  const ref = useRef<HTMLFormElement>(null);
  useEffect(() => {
    ref.current?.submit();
  }, [form]);
  return (
    <form ref={ref} method="post" action={form.action} className="hidden" aria-hidden="true">
      {Object.entries(form.fields).map(([name, value]) => (
        <input key={name} type="hidden" name={name} value={value} />
      ))}
    </form>
  );
}

type RetryProps = {
  token: string;
  locale: string;
  label: string; // «Probar otra vez · 15,00 €»
  pendingLabel: string; // «Abriendo el pago…»
  errorLabel: string;
  // Casilla «el depósito no se devuelve»: solo si aún no la aceptó (cita creada por recepción)
  terms?: { strong: string; rest: string; linkLabel: string; errorLabel: string } | null;
};

// Botón de la página de la cita para pagar (o volver a pagar) el depósito con tarjeta
export function RetryPayment({ token, locale, label, pendingLabel, errorLabel, terms = null }: RetryProps) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  const [form, setForm] = useState<PaymentForm | null>(null);
  const [error, setError] = useState(false);
  const termsId = useId();
  const [accepted, setAccepted] = useState(false);
  const [termsError, setTermsError] = useState(false);

  function askTerms() {
    setTermsError(true);
    document.getElementById(termsId)?.focus();
  }

  function retry() {
    setError(false);
    if (terms && !accepted) {
      askTerms();
      return;
    }
    startTransition(async () => {
      const result = await retryCardPaymentAction(token, locale, accepted);
      if (result.ok) {
        setForm(result.form);
        return;
      }
      if (result.error === "terms") {
        askTerms();
        return;
      }
      setError(true);
      // Puede que ya no haga falta (se pagó en otra pestaña, o se pasó el plazo): se repinta la página
      router.refresh();
    });
  }

  const busy = pending || form !== null;
  return (
    <div className="space-y-2">
      {terms && (
        <div className="space-y-1 pb-1">
          <label className="flex min-h-11 items-start gap-3 text-sm">
            <input
              id={termsId}
              type="checkbox"
              checked={accepted}
              disabled={busy}
              onChange={(e) => {
                setAccepted(e.target.checked);
                setTermsError(false);
              }}
              aria-invalid={termsError || undefined}
              aria-describedby={termsError ? `${termsId}-error` : undefined}
              className="mt-0.5 size-5 shrink-0 accent-primary aria-invalid:outline-2 aria-invalid:outline-offset-2 aria-invalid:outline-destructive"
            />
            <span>
              <strong className="font-medium">{terms.strong}</strong> {terms.rest}
            </span>
          </label>
          {termsError && (
            <p id={`${termsId}-error`} role="alert" className="pl-8 text-sm text-destructive">
              {terms.errorLabel}
            </p>
          )}
          <Link
            href="/legal/booking-terms"
            target="_blank"
            className="ml-8 inline-flex min-h-9 items-center text-sm underline underline-offset-4"
          >
            {terms.linkLabel}
          </Link>
        </div>
      )}
      <Button type="button" size="lg" className="h-12 w-full px-5" disabled={busy} onClick={retry}>
        {busy ? pendingLabel : label}
      </Button>
      {error && (
        <p role="alert" className="text-sm text-destructive">
          {errorLabel}
        </p>
      )}
      {form && <PayRedirect form={form} />}
    </div>
  );
}