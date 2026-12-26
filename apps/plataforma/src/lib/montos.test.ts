import { describe, expect, it } from "vitest";
import { conIva, honorarioEstimado, montoMensualArriendo, sumaHitos } from "./condiciones";
import { ivaDe, netoDesdeTotal } from "./iva";

describe("lib/iva", () => {
  it("el IVA de un neto, al peso; exento es cero", () => {
    expect(ivaDe(100_000)).toBe(19_000);
    expect(ivaDe(329_100)).toBe(62_529);
    expect(ivaDe(100_000, false)).toBe(0);
  });

  it("el neto dentro de un total con IVA", () => {
    expect(netoDesdeTotal(119_000)).toBe(100_000);
    expect(netoDesdeTotal(50_800)).toBe(42_689);
  });
});

describe("IVA y condiciones del contrato", () => {
  it("IVA del 19 % redondeado al peso", () => {
    expect(conIva(100_000)).toEqual({ iva: 19_000, total: 119_000 });
    expect(conIva(42_857)).toEqual({ iva: 8_143, total: 51_000 });
  });

  it("honorario de administración delegada: costo × porcentaje", () => {
    expect(honorarioEstimado({ costo_estimado: 10_000_000, honorario_pct: 12.5, tope: 0 })).toBe(1_250_000);
    expect(honorarioEstimado(undefined)).toBe(0);
  });

  it("arriendo mensual: equipos × tarifa", () => {
    const arriendo = { equipos: [{ cantidad: 3, tarifa: 850_000 }, { cantidad: 1, tarifa: 1_200_000 }] } as Parameters<typeof montoMensualArriendo>[0];
    expect(montoMensualArriendo(arriendo)).toBe(3_750_000);
  });

  it("los hitos de una suma alzada suman sus porcentajes", () => {
    const hitos = { hitos: [{ porcentaje: 30 }, { porcentaje: 50 }, { porcentaje: 20 }] } as Parameters<typeof sumaHitos>[0];
    expect(sumaHitos(hitos)).toBe(100);
  });
});
