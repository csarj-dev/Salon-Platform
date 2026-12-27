// Qué correo se reenvía desde el panel según el estado de la cita.
// Caducada, hecha o ausente: no hay nada que reenviar.
export function resendKind(status: string): "confirmation" | "cancellation" | "deposit_pending" | null {
  if (status === "booked") return "confirmation";
  if (status === "cancelled") return "cancellation";
  if (status === "pending_deposit") return "deposit_pending"; // el enlace para pagarlo
  return null;
}