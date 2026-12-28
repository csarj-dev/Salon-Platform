"use client";

import { SegmentLinks } from "./panel-ui";
import { useUrlFilters } from "./use-url-filters";

const PATH = "/admin/reviews";

type Props = {
  tabs: { id: string; label: string }[]; // la primera es la de por defecto
  staff: { id: number; name: string }[];
  labels: { tabs: string; staff: string; allStaff: string };
};

// Todas / Por atender / 3 estrellas o menos / Ocultas, y la profesional. Todo en la URL.
export function ReviewToolbar({ tabs, staff, labels }: Props) {
  const { params, navigate } = useUrlFilters(PATH);
  const current = params.get("tab");
  const active = tabs.some((t) => t.id === current) ? current : tabs[0]?.id;
  const selected = params.get("staff") ?? "";

  const hrefFor = (id: string) => {
    const next = new URLSearchParams(params.toString());
    next.set("tab", id);
    return `${PATH}?${next}`;
  };

  return (
    <div className="flex flex-wrap items-center justify-between gap-3">
      <SegmentLinks label={labels.tabs} items={tabs.map((t) => ({ href: hrefFor(t.id), label: t.label, active: t.id === active }))} />
      {staff.length > 1 && (
        <label className="w-full sm:w-auto">
          <span className="sr-only">{labels.staff}</span>
          <select
            key={selected}
            defaultValue={selected}
            onChange={(e) => navigate({ staff: e.target.value || null })}
            className="h-11 w-full rounded-lg border bg-card px-3 text-sm outline-none focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50"
          >
            <option value="">{labels.allStaff}</option>
            {staff.map((s) => (
              <option key={s.id} value={s.id}>
                {s.name}
              </option>
            ))}
          </select>
        </label>
      )}
    </div>
  );
}
