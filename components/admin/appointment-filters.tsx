"use client";

import { cn } from "@/lib/utils";
import { useUrlFilters } from "./use-url-filters";

type Option = { id: number; name: string };

type Props = {
  staff: Option[];
  locations: Option[];
  labels: {
    search: string;
    searchPlaceholder: string;
    staff: string;
    allStaff: string;
    location: string;
    allLocations: string;
    searching: string;
  };
};

const fieldClass =
  "h-11 rounded-lg border bg-card px-3 text-sm outline-none focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50";

// Búsqueda y filtros de Citas. Todo va en la URL (?q, ?staff, ?location).
// Va fuera de la lista que se recarga: al buscar no se desmonta ni pierde lo escrito.
export function AppointmentFilters({ staff, locations, labels }: Props) {
  // Buscar o filtrar sale de la vista de una clienta (?client)
  const { params, pending, text, onText, navigate } = useUrlFilters("/admin/appointments/list", ["client"]);
  const staffValue = params.get("staff") ?? "";
  const locationValue = params.get("location") ?? "";

  return (
    <div className="flex flex-wrap items-end gap-3">
      <label className="flex min-w-0 flex-[1_1_18rem] flex-col gap-1">
        <span className="sr-only">{labels.search}</span>
        <input
          type="search"
          value={text}
          onChange={(e) => onText(e.target.value)}
          placeholder={labels.searchPlaceholder}
          className={cn(fieldClass, "w-full")}
        />
      </label>
      {staff.length > 1 && (
        <label className="flex flex-col gap-1 text-xs text-muted-foreground">
          {labels.staff}
          <select
            key={staffValue}
            defaultValue={staffValue}
            onChange={(e) => navigate({ staff: e.target.value || null })}
            className={cn(fieldClass, "text-foreground")}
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
      {locations.length > 1 && (
        <label className="flex flex-col gap-1 text-xs text-muted-foreground">
          {labels.location}
          <select
            key={locationValue}
            defaultValue={locationValue}
            onChange={(e) => navigate({ location: e.target.value || null })}
            className={cn(fieldClass, "text-foreground")}
          >
            <option value="">{labels.allLocations}</option>
            {locations.map((l) => (
              <option key={l.id} value={l.id}>
                {l.name}
              </option>
            ))}
          </select>
        </label>
      )}
      <span
        role="status"
        aria-live="polite"
        className={cn("text-sm text-muted-foreground", pending ? "min-h-11 content-center" : "sr-only")}
      >
        {pending ? labels.searching : ""}
      </span>
    </div>
  );
}