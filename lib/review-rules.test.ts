import { describe, expect, it } from "vitest";
import { cleanText, parseReviewInput, publicName, reviewLinkState, starsFromQuery } from "./review-rules";
import { reviewAskWindow } from "./review-window";

const ZONE = "Atlantic/Canary";

describe("reviewAskWindow", () => {
  it("pide las que acabaron antes de hoy, de los últimos 7 días", () => {
    const now = new Date("2026-12-27T11:00:00Z");
    expect(reviewAskWindow(now, ZONE)).toEqual({
      from: new Date("2026-12-20T11:00:00Z"),
      to: new Date("2026-12-27T00:00:00Z"),
    });
  });
  it("no escribe de noche ni a primera hora, según la hora del salón", () => {
    expect(reviewAskWindow(new Date("2026-12-27T10:59:00Z"), ZONE)).toBeNull();
    expect(reviewAskWindow(new Date("2026-12-27T21:00:00Z"), ZONE)).toBeNull();
    // En verano Canarias va una hora por delante de UTC
    expect(reviewAskWindow(new Date("2026-07-10T10:00:00Z"), ZONE)?.to).toEqual(new Date("2026-07-09T23:00:00Z"));
  });
});

describe("reviewLinkState", () => {
  const appt = { status: "completed", endsAt: new Date("2026-12-26T11:00:00Z"), reviewAskedAt: null };
  it("solo con la cita realizada", () => {
    expect(reviewLinkState({ ...appt, status: "booked" }, new Date("2026-12-27T11:00:00Z"))).toBe("not_yet");
    expect(reviewLinkState({ ...appt, status: "no_show" }, new Date("2026-12-27T11:00:00Z"))).toBe("not_yet");
    expect(reviewLinkState(appt, new Date("2026-12-27T11:00:00Z"))).toBe("open");
  });
  it("vale 30 días desde el correo", () => {
    const asked = { ...appt, reviewAskedAt: new Date("2026-12-29T11:00:00Z") };
    expect(reviewLinkState(asked, new Date("2027-01-28T11:00:00Z"))).toBe("open");
    expect(reviewLinkState(asked, new Date("2027-01-28T11:00:01Z"))).toBe("closed");
  });
});

describe("parseReviewInput", () => {
  it("limpia el comentario; vacío es sin comentario", () => {
    expect(parseReviewInput({ stars: 5, comment: "  Genial \r\n", visibility: "web" })).toEqual({
      stars: 5, comment: "Genial", visibility: "web",
    });
    expect(parseReviewInput({ stars: 1, comment: "   ", visibility: "private" })?.comment).toBeNull();
  });
  it("rechaza lo que no vale", () => {
    for (const bad of [
      null, "x", { stars: 0, visibility: "web" }, { stars: 6, visibility: "web" }, { stars: 4.5, visibility: "web" },
      { stars: "5", visibility: "web" }, { stars: 5, visibility: "todos" }, { stars: 5, comment: 3, visibility: "web" },
      { stars: 5, comment: "a".repeat(601), visibility: "web" },
    ]) {
      expect(parseReviewInput(bad)).toBeNull();
    }
  });
  it("cuenta un emoji como un carácter, igual que la base de datos", () => {
    expect(cleanText("💅".repeat(600))).toBe("💅".repeat(600));
    expect(cleanText("💅".repeat(601))).toBeUndefined();
  });
});

describe("starsFromQuery y publicName", () => {
  it("solo de 1 a 5", () => {
    expect(["1", "5", "0", "6", "3.5", undefined, ["4"]].map(starsFromQuery)).toEqual([1, 5, null, null, null, null, null]);
  });
  it("nombre e inicial, nunca el apellido", () => {
    expect(publicName(" Laura  Gómez Ruiz ")).toBe("Laura G.");
    expect(publicName("Ana")).toBe("Ana");
    expect(publicName("Zoe álvarez")).toBe("Zoe Á.");
  });
});
