import { describe, expect, it } from "vitest";
import { mesesEntre, porcentajeDepreciado, TRAMOS_DE_FABRICA, validarTramos, valorDepreciado } from "./depreciacion";

describe("depreciación de gestión", () => {
  it("cuenta los meses como age() de Postgres", () => {
    expect(mesesEntre("2026-06-01", "2026-12-01")).toBe(6);
    expect(mesesEntre("2026-06-01", "2027-06-01")).toBe(12);
    expect(mesesEntre("2026-01-31", "2026-03-01")).toBeCloseTo(1 + 1 / 30, 5);
    expect(mesesEntre("2026-06-15", "2026-06-30")).toBe(0.5);
  });

  it("es el ejemplo de la reunión: $1.000.000, ingreso 01-06, corte 01-12 → 20 %, $800.000", () => {
    expect(porcentajeDepreciado(TRAMOS_DE_FABRICA, "2026-06-01", "2026-12-01")).toBe(20);
    expect(valorDepreciado(1_000_000, TRAMOS_DE_FABRICA, "2026-06-01", "2026-12-01")).toBe(800_000);
  });

  it("avanza en proporción y queda fijo después del último tramo", () => {
    expect(porcentajeDepreciado(TRAMOS_DE_FABRICA, "2026-06-01", "2026-06-01")).toBe(0);
    expect(porcentajeDepreciado(TRAMOS_DE_FABRICA, "2026-06-01", "2026-09-01")).toBe(10);
    expect(porcentajeDepreciado(TRAMOS_DE_FABRICA, "2026-06-01", "2027-03-01")).toBe(30);
    expect(porcentajeDepreciado(TRAMOS_DE_FABRICA, "2026-06-01", "2027-06-01")).toBe(40);
    expect(porcentajeDepreciado(TRAMOS_DE_FABRICA, "2026-06-01", "2029-01-01")).toBe(40);
  });

  it("sin fecha o con corte anterior al ingreso, no se deprecia", () => {
    expect(porcentajeDepreciado(TRAMOS_DE_FABRICA, null, "2026-12-01")).toBe(0);
    expect(porcentajeDepreciado(TRAMOS_DE_FABRICA, "2026-12-10", "2026-12-01")).toBe(0);
  });

  it("los tramos son editables: con 24 meses al 60 % sigue bajando", () => {
    const tramos = [...TRAMOS_DE_FABRICA, { meses: 24, porcentaje: 60 }];
    expect(porcentajeDepreciado(tramos, "2026-01-01", "2027-07-01")).toBe(50);
  });

  it("valida los tramos antes de guardarlos", () => {
    expect(validarTramos(TRAMOS_DE_FABRICA)).toBeNull();
    expect(validarTramos([])).toMatch(/al menos/);
    expect(validarTramos([{ meses: 6, porcentaje: 40 }, { meses: 12, porcentaje: 20 }])).toMatch(/subir/);
    expect(validarTramos([{ meses: 6, porcentaje: 120 }])).toMatch(/0 a 100/);
  });
});
