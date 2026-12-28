"use client";

import { useState, type ReactNode } from "react";
import { Button } from "@/components/ui/button";

// «Ver más valoraciones»: las demás ya vienen en la página, solo se despliegan
export function MoreReviews({ label, rules, children }: { label: string; rules: string; children: ReactNode }) {
  const [open, setOpen] = useState(false);
  return (
    <>
      {open && children}
      <div className="flex flex-wrap items-center justify-between gap-x-8 gap-y-3 pt-2">
        <p className="max-w-2xl text-sm text-muted-foreground">{rules}</p>
        {children && !open && (
          <Button type="button" variant="outline" className="h-12 bg-card px-5 text-base" onClick={() => setOpen(true)}>
            {label}
          </Button>
        )}
      </div>
    </>
  );
}
