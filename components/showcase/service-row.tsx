import type { ReactNode } from "react";
import { Link } from "@/i18n/navigation";
import { Badge } from "@/components/ui/badge";
import { Photo } from "@/components/photo";
import type { PhotoView } from "@/lib/photos";

type Props = {
  name: string;
  description: string | null;
  duration: string; // ya formateado: "60 min"
  price: string; // ya formateado: "45,00 €"
  badge?: string; // p. ej. "Con consulta previa"
  action?: ReactNode;
  /** Miniatura; sin foto no se reserva hueco */
  photo?: PhotoView | null;
  /** Enlace a la página del servicio; solo si tiene contenido */
  detailHref?: string;
  detailLabel?: string;
};

// Un servicio de la carta (tablero W2): en ordenador, tarjeta con la foto, el texto y, a la
// derecha, el precio y el botón; en el móvil, fila con el precio arriba y el botón debajo.
export function ServiceRow({
  name, description, duration, price, badge, action, photo, detailHref, detailLabel,
}: Props) {
  return (
    <li className="border-b py-4 last:border-b-0 sm:rounded-lg sm:border sm:bg-card sm:p-3.5 sm:last:border-b">
      <div className="flex gap-4 sm:items-center sm:gap-5">
        {photo && (
          <Photo
            photo={photo}
            ratio="1 / 1"
            sizes="(min-width: 640px) 120px, 84px"
            className="size-21 shrink-0 rounded-md sm:size-30"
          />
        )}
        <div className="min-w-0 flex-1">
          <div className="flex items-baseline justify-between gap-4">
            <h3 className="font-semibold sm:text-lg">{name}</h3>
            <span className="shrink-0 font-semibold tabular-nums sm:hidden">{price}</span>
          </div>
          {description && <p className="mt-1 text-sm sm:text-base">{description}</p>}
          <div className="mt-2 flex flex-wrap items-center gap-x-3 gap-y-1 text-sm text-muted-foreground">
            <span>{duration}</span>
            {badge && <Badge variant="secondary">{badge}</Badge>}
            {detailHref && detailLabel && (
              <Link
                href={detailHref}
                className="inline-flex min-h-11 items-center text-foreground underline underline-offset-4 sm:min-h-0"
              >
                {detailLabel}
              </Link>
            )}
          </div>
          {action && <div className="mt-3 sm:hidden">{action}</div>}
        </div>
        {/* Ordenador: precio y botón a la derecha */}
        <div className="hidden shrink-0 flex-col items-end gap-2.5 sm:flex">
          <span className="text-lg font-semibold tabular-nums">{price}</span>
          {action}
        </div>
      </div>
    </li>
  );
}
