// Leer de una cita de Koibox lo que hace falta para traerla a la app (lib/koibox-adopt.ts).
// Lógica pura.
import { phoneSchema } from "../booking-schema";
import type { KoiboxAppointment, KoiboxClientRef } from "./types";

// El teléfono de la clienta según Koibox, como lo guardamos nosotros (null si no tiene o no vale).
// Con un prefijo distinto al del salón, se guarda con «+» delante.
export function koiboxClientPhone(c: KoiboxClientRef | null | undefined, countryCode: string): string | null {
  if (c == null || typeof c === "number" || !c.movil) return null;
  const number = c.movil.replace(/[\s-]/g, "");
  const prefix = (c.prefijo_tel ?? "").replace(/\D/g, "");
  const raw = number.startsWith("+") || !prefix || prefix === countryCode ? number : `+${prefix}${number}`;
  const parsed = phoneSchema.safeParse(raw);
  return parsed.success ? parsed.data : null;
}

// Ids de los servicios de una cita de Koibox (vienen como objetos o como números)
export function koiboxServiceIds(a: KoiboxAppointment): { id: number; name: string | null }[] {
  const list = Array.isArray(a.servicios) ? (a.servicios as unknown[]) : [];
  return list.flatMap((s) => {
    if (typeof s === "number") return [{ id: s, name: null }];
    if (s && typeof s === "object" && typeof (s as { id?: unknown }).id === "number") {
      const o = s as { id: number; nombre?: string };
      return [{ id: o.id, name: o.nombre ?? null }];
    }
    return [];
  });
}
