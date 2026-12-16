import { describe, expect, it } from "vitest";
import { planClientPhones, type ClientPhoneRow } from "./client-phones-plan";

const row = (id: number, phone: string, email: string | null = null): ClientPhoneRow => ({
  id, name: `Clienta ${id}`, phone, email, consentAt: null,
});

describe("planClientPhones", () => {
  it("normaliza las que están solas y deja las que ya están bien", () => {
    const plan = planClientPhones([row(1, "641983016"), row(2, "+34600111222")], "34");
    expect(plan.normalize).toEqual([{ id: 1, from: "641983016", to: "+34641983016" }]);
    expect(plan.merge).toEqual([]);
  });

  it("junta las que son el mismo móvil: se queda la que ya tiene el formato bueno", () => {
    const plan = planClientPhones([row(1, "641983016"), row(5, "+34641983016"), row(7, "0034 641 983 016")], "34");
    expect(plan.merge).toHaveLength(1);
    expect(plan.merge[0].keep.id).toBe(5);
    expect(plan.merge[0].drop.map((d) => d.id)).toEqual([1, 7]);
    expect(plan.normalize).toEqual([]);
  });

  it("si ninguna tiene el formato bueno, se queda la más antigua", () => {
    const plan = planClientPhones([row(9, "641 983 016"), row(4, "641983016")], "34");
    expect(plan.merge[0].keep.id).toBe(4);
    expect(plan.merge[0].phone).toBe("+34641983016");
  });
});
