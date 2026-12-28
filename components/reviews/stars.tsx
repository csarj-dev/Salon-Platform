import { cn } from "@/lib/utils";

const PATH = "M12 2.6l2.9 5.9 6.5.95-4.7 4.58 1.1 6.47L12 17.45 6.2 20.5l1.1-6.47L2.6 9.45l6.5-.95z";

export function Star({ on, className }: { on: boolean; className?: string }) {
  return (
    <svg
      viewBox="0 0 24 24"
      aria-hidden="true"
      className={cn("shrink-0 stroke-star", on ? "fill-star" : "fill-card", className)}
      strokeWidth={1.4}
      strokeLinejoin="round"
    >
      <path d={PATH} />
    </svg>
  );
}

// La nota de una valoración. `label`: «4 de 5 estrellas», lo que oye un lector de pantalla
export function Stars({ value, label, className = "size-5" }: { value: number; label: string; className?: string }) {
  return (
    <span role="img" aria-label={label} className="inline-flex gap-0.5">
      {[1, 2, 3, 4, 5].map((n) => (
        <Star key={n} on={n <= value} className={className} />
      ))}
    </span>
  );
}
