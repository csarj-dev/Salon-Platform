"use client";

import { Button } from "@/components/ui/button";

// Abre la ventana de imprimir del navegador (desde ahí también «Guardar como PDF")
export function PrintButton({ label }: { label: string }) {
  return (
    <Button type="button" variant="outline" onClick={() => window.print()} className="print:hidden">
      {label}
    </Button>
  );
}
