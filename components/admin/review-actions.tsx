"use client";

import { useState, useTransition, type ReactNode } from "react";
import { useTranslations } from "next-intl";
import {
  hideReviewAction, markReviewHandledAction, replyToReviewAction, showReviewAction, type ReviewPanelResult,
} from "@/app/[locale]/admin/(panel)/reviews/actions";
import { textAction } from "@/components/admin/panel-ui";
import { Button } from "@/components/ui/button";
import { HIDE_REASONS, REVIEW_TEXT_MAX, type HideReason } from "@/lib/review-rules";

type Props = {
  id: number;
  clientFirstName: string;
  reply: string | null;
  canReply: boolean; // se ve en la web y tiene comentario
  canHide: boolean;
  canShow: "again" | "publish" | null; // oculto, o esperando el visto bueno
  canMark: boolean; // por atender
  children?: ReactNode; // el estado y el enlace de WhatsApp, en la misma fila
};

const box = "space-y-3 rounded-lg bg-background p-3.5";

// Responder, ocultar el comentario (con motivo), volver a enseñarlo o darla por atendida
export function ReviewActions({ id, clientFirstName, reply, canReply, canHide, canShow, canMark, children }: Props) {
  const t = useTranslations("Admin.reviews");
  const [open, setOpen] = useState<"reply" | "hide" | null>(null);
  const [text, setText] = useState(reply ?? "");
  const [reason, setReason] = useState<HideReason | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();

  function toggle(next: "reply" | "hide" | null) {
    setError(null);
    setText(reply ?? "");
    setReason(null);
    setOpen(next);
  }

  function run(action: () => Promise<ReviewPanelResult>) {
    setError(null);
    startTransition(async () => {
      const result = await action().catch(() => ({ ok: false, error: "server" }) as const);
      if (result.ok) setOpen(null);
      else setError(t(`errors.${result.error}`));
    });
  }

  return (
    <div className="space-y-2">
      {open === "reply" && (
        <form
          className={box}
          onSubmit={(e) => {
            e.preventDefault();
            run(() => replyToReviewAction(id, text));
          }}
        >
          <label className="block space-y-1.5">
            <span className="font-medium">{t("replyLabel", { name: clientFirstName })}</span>
            <textarea
              rows={3}
              autoFocus
              required
              maxLength={REVIEW_TEXT_MAX}
              value={text}
              onChange={(e) => setText(e.target.value)}
              className="w-full rounded-lg border border-foreground/35 bg-card px-3 py-2.5 outline-none focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50"
            />
          </label>
          <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
            <Button type="submit" className="h-11 px-4" disabled={pending || text.trim() === ""}>
              {pending ? t("saving") : t("saveReply")}
            </Button>
            {reply && (
              <button type="button" className={textAction("danger")} disabled={pending} onClick={() => run(() => replyToReviewAction(id, ""))}>
                {t("removeReply")}
              </button>
            )}
            <button type="button" className={textAction()} disabled={pending} onClick={() => toggle(null)}>
              {t("cancel")}
            </button>
          </div>
        </form>
      )}
      {open === "hide" && (
        <form
          className={box}
          onSubmit={(e) => {
            e.preventDefault();
            if (reason) run(() => hideReviewAction(id, reason));
          }}
        >
          <fieldset>
            <legend className="font-medium">{t("hideQuestion")}</legend>
            {HIDE_REASONS.map((r) => (
              <label key={r} className="flex min-h-11 w-fit cursor-pointer items-center gap-2.5">
                <input type="radio" name={`reason-${id}`} checked={reason === r} onChange={() => setReason(r)} className="size-[18px] accent-primary" />
                {t(r === "insults" ? "hideInsults" : "hidePersonal")}
              </label>
            ))}
          </fieldset>
          <p className="text-muted-foreground">{t("hideNote")}</p>
          <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
            <Button type="submit" className="h-11 bg-danger px-4 text-card hover:bg-danger/85" disabled={pending || !reason}>
              {pending ? t("saving") : t("hide")}
            </Button>
            <button type="button" className={textAction()} disabled={pending} onClick={() => toggle(null)}>
              {t("cancel")}
            </button>
          </div>
        </form>
      )}
      <div className="flex flex-wrap items-center gap-x-5">
        {children}
        {canShow && (
          <button type="button" className={textAction()} disabled={pending} onClick={() => run(() => showReviewAction(id))}>
            {t(canShow === "again" ? "show" : "publish")}
          </button>
        )}
        {canReply && open !== "reply" && (
          <button type="button" className={textAction()} disabled={pending} onClick={() => toggle("reply")}>
            {t(reply ? "editReply" : "reply")}
          </button>
        )}
        {canHide && open !== "hide" && (
          <button type="button" className={textAction()} disabled={pending} onClick={() => toggle("hide")}>
            {t("hide")}
          </button>
        )}
        {canMark && (
          <button type="button" className={textAction()} disabled={pending} onClick={() => run(() => markReviewHandledAction(id))}>
            {t("handled")}
          </button>
        )}
      </div>
      {error && (
        <p role="alert" className="text-sm text-destructive">
          {error}
        </p>
      )}
    </div>
  );
}
