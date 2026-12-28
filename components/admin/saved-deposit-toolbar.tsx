"use client";

import { cn } from "@/lib/utils";
import { SegmentLinks } from "./panel-ui";
import { useUrlFilters } from "./use-url-filters";

const PATH = "/admin/deposits/saved";
const fieldClass =
  "h-11 w-full rounded-lg border bg-card px-3 text-sm outline-none focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50";

type Props = {
  tabs: { id: string; label: string }[]; // la primera es la de por defecto
  collectors: { id: string; label: string }[]; // vacío si solo cobra una
  labels: { tabs: string; search: string; searchPlaceholder: string; collector: string; allCollectors: string; searching: string };
};

// Disponibles / Usados / Caducados, buscar a la clienta y filtrar por quien lo cobró. Todo en la URL.
export function SavedDepositToolbar({ tabs, collectors, labels }: Props) {
  const { params, pending, text, onText, navigate } = useUrlFilters(PATH);
  const current = params.get("tab");
  const active = tabs.some((t) => t.id === current) ? current : tabs[0]?.id;
  const collector = params.get("collector") ?? "";

  // Al cambiar de pestaña se conservan la búsqueda y el filtro
  const hrefFor = (id: string) => {
    const next = new URLSearchParams(params.toString());
    next.set("tab", id);
    return `${PATH}?${next}`;
  };

  return (
    <div className="flex flex-wrap items-center justify-between gap-3">
      <SegmentLinks
        label={labels.tabs}
        items={tabs.map((t) => ({ href: hrefFor(t.id), label: t.label, active: t.id === active }))}
      />
      <div className="flex w-full flex-wrap gap-3 sm:w-auto">
        <label className="w-full sm:w-60">
          <span className="sr-only">{labels.search}</span>
          <input
            type="search"
            value={text}
            onChange={(e) => onText(e.target.value)}
            placeholder={labels.searchPlaceholder}
            className={fieldClass}
          />
        </label>
        {collectors.length > 1 && (
          <label className="w-full sm:w-auto">
            <span className="sr-only">{labels.collector}</span>
            <select
              key={collector}
              defaultValue={collector}
              onChange={(e) => navigate({ collector: e.target.value || null })}
              className={cn(fieldClass, "text-foreground")}
            >
              <option value="">{labels.allCollectors}</option>
              {collectors.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.label}
                </option>
              ))}
            </select>
          </label>
        )}
        <span role="status" aria-live="polite" className="sr-only">
          {pending ? labels.searching : ""}
        </span>
      </div>
    </div>
  );
}
