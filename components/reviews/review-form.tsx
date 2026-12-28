"use client";

import { useState, useTransition } from "react";
import { useTranslations } from "next-intl";
import { deleteReviewAction, saveReviewAction, type ReviewActionResult } from "@/app/[locale]/(site)/review/[token]/actions";
import { Star } from "@/components/reviews/stars";
import { Button, buttonVariants } from "@/components/ui/button";
import { Link, useRouter } from "@/i18n/navigation";
import { REVIEW_LINK_DAYS, REVIEW_TEXT_MAX, REVIEW_VISIBILITIES, type ReviewVisibility } from "@/lib/review-rules";
import { cn } from "@/lib/utils";

type Props = {
  token: string;
  publicName: string; // «Laura G.»
  stars: number | null; // las que tocó en el correo, o las que ya puso
  comment: string;
  visibility: ReviewVisibility;
  existing: boolean; // ya la había valorado: puede cambiarla o borrarla
};

// Formulario para valorar la cita (tablero «Valorar»). Lo que se elige aquí lo vuelve a comprobar el servidor.
export function ReviewForm({ token, publicName, stars: initialStars, comment: initialComment, visibility, existing }: Props) {
  const t = useTranslations("Review");
  const router = useRouter();
  const [stars, setStars] = useState(initialStars);
  const [comment, setComment] = useState(initialComment);
  const [place, setPlace] = useState<ReviewVisibility>(visibility);
  const [error, setError] = useState<string | null>(null);
  const [removing, setRemoving] = useState(false); // preguntando si la borra
  const [removed, setRemoved] = useState(false);
  const [pending, startTransition] = useTransition();
  const page = `/review/${token}`;

  function run(action: () => Promise<ReviewActionResult>, done?: () => void) {
    setError(null);
    startTransition(async () => {
      try {
        const result = await action();
        if (!result.ok) {
          setError(t(`errors.${result.error}`));
          return;
        }
        done?.();
        // Sin ?stars ni ?edit: la página enseña el resultado
        router.replace(page);
        router.refresh();
      } catch {
        setError(t("errors.server")); // sin conexión
      }
    });
  }

  function submit(e: React.FormEvent) {
    e.preventDefault();
    if (stars === null) {
      setError(t("pick"));
      return;
    }
    run(() => saveReviewAction(token, { stars, comment, visibility: place }));
  }

  if (removed) {
    return (
      <p role="status" className="rounded-lg border bg-card p-4">
        {t("removed")}
      </p>
    );
  }

  return (
    <form onSubmit={submit} className="space-y-5">
      <fieldset className="rounded-lg border bg-card px-3 py-3.5">
        <legend className="sr-only">{t("stars")}</legend>
        <div className="flex justify-center gap-1.5">
          {[1, 2, 3, 4, 5].map((n) => (
            <label key={n} className="relative flex size-14 cursor-pointer items-center justify-center rounded-lg has-focus-visible:ring-3 has-focus-visible:ring-ring/50">
              <input
                type="radio"
                name="stars"
                value={n}
                checked={stars === n}
                onChange={() => {
                  setStars(n);
                  setError(null);
                }}
                aria-label={`${t("starLabel", { n })}, ${t(`words.${n as 1 | 2 | 3 | 4 | 5}`)}`}
                className="absolute inset-0 cursor-pointer opacity-0"
              />
              <Star on={stars !== null && n <= stars} className="size-[42px]" />
            </label>
          ))}
        </div>
        <p className={cn("text-center", stars === null ? "text-muted-foreground" : "font-semibold")}>
          {stars === null ? t("pick") : t(`words.${stars as 1 | 2 | 3 | 4 | 5}`)}
        </p>
      </fieldset>

      <label className="block space-y-1.5">
        <span className="font-medium">
          {t("comment")} <span className="font-normal text-muted-foreground">{t("optional")}</span>
        </span>
        <textarea
          rows={4}
          maxLength={REVIEW_TEXT_MAX}
          value={comment}
          onChange={(e) => setComment(e.target.value)}
          className="w-full rounded-md border border-foreground/35 bg-card p-3 text-base outline-none focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50"
        />
      </label>

      <fieldset className="space-y-2">
        <legend className="pb-2 font-medium">{t("where")}</legend>
        {REVIEW_VISIBILITIES.map((v) => (
          <label
            key={v}
            className={cn("flex min-h-12 cursor-pointer items-center gap-3 rounded-md border bg-card px-3.5 py-2", place === v && "border-foreground")}
          >
            <input
              type="radio"
              name="visibility"
              value={v}
              checked={place === v}
              onChange={() => setPlace(v)}
              className="size-5 shrink-0 accent-primary"
            />
            {t(`places.${v}`, { name: publicName })}
          </label>
        ))}
      </fieldset>

      {error && (
        <p role="alert" className="text-sm text-destructive">
          {error}
        </p>
      )}

      <div className="flex flex-col gap-2">
        <Button type="submit" className="h-12 text-base" disabled={pending}>
          {pending && !removing ? t("sending") : t(existing ? "save" : "send")}
        </Button>
        {existing && (
          <Link href={page} className={cn(buttonVariants({ variant: "ghost" }), "h-11")}>
            {t("back")}
          </Link>
        )}
      </div>

      <p className="text-sm text-muted-foreground">
        {t("note", { days: REVIEW_LINK_DAYS })}{" "}
        <Link href="/legal/privacy" className="text-foreground underline underline-offset-4">
          {t("privacy")}
        </Link>
      </p>

      {existing &&
        (removing ? (
          <div role="group" aria-label={t("remove")} className="space-y-3 rounded-lg border p-4">
            <p className="text-sm font-medium">{t("confirmRemove")}</p>
            <div className="flex flex-wrap gap-2">
              <Button type="button" variant="destructive" className="h-11 px-5" disabled={pending} onClick={() => run(() => deleteReviewAction(token), () => setRemoved(true))}>
                {pending ? t("removing") : t("removeYes")}
              </Button>
              <Button type="button" variant="ghost" className="h-11 px-5" disabled={pending} onClick={() => setRemoving(false)}>
                {t("back")}
              </Button>
            </div>
          </div>
        ) : (
          <button
            type="button"
            onClick={() => setRemoving(true)}
            className="inline-flex min-h-11 cursor-pointer items-center text-sm font-medium text-destructive underline underline-offset-4"
          >
            {t("remove")}
          </button>
        ))}
    </form>
  );
}
