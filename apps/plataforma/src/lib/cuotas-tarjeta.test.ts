import { describe, expect, it } from "vitest";
import { calendarioDeCuotas, cuotasPendientes } from "./cuotas-tarjeta";

describe("calendarioDeCuotas", () => {
  it("reparte el total en cuotas que suman exacto; la primera lleva el resto", () => {
    const c = calendarioDeCuotas(1_000_000, 3, "2026-12-05", null);
    expect(c.map((x) => x.monto)).toEqual([333_334, 333_333, 333_333]);
    expect(c.reduce((t, x) => t + x.monto, 0)).toBe(1_000_000);
    expect(c.map((x) => x.mes)).toEqual(["2026-12", "2027-01", "2027-02"]);
  });

  it("sin cuotas es una sola, en el mes de la compra", () => {
    expect(calendarioDeCuotas(50_000, 1, "2026-12-20", 15)).toEqual([{ numero: 1, monto: 50_000, mes: "2027-01" }]);
    expect(calendarioDeCuotas(50_000, 0, "2026-12-10", 15)).toEqual([{ numero: 1, monto: 50_000, mes: "2026-12" }]);
  });

  it("después del día de cierre parte en el estado de cuenta siguiente", () => {
    expect(calendarioDeCuotas(300, 3, "2026-11-25", 20).map((x) => x.mes)).toEqual(["2026-12", "2027-01", "2027-02"]);
    expect(calendarioDeCuotas(300, 3, "2026-11-20", 20).map((x) => x.mes)).toEqual(["2026-11", "2026-12", "2027-01"]);
  });
});

describe("cuotasPendientes", () => {
  it("cuenta las de meses posteriores al de hoy", () => {
    const c = calendarioDeCuotas(1_000_000, 3, "2026-12-05", null);
    expect(cuotasPendientes(c, "2026-12-08")).toEqual({ cuotas: 2, monto: 666_666 });
    expect(cuotasPendientes(c, "2027-02-01")).toEqual({ cuotas: 0, monto: 0 });
  });
});
