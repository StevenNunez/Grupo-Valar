import { describe, expect, it } from "vitest";
import { costoMensual, cubiertoHasta, estadoDe, periodoPropuesto, sumarDias, unMesDesde, type Arriendo } from "./arriendos";

function arriendo(a: Partial<Arriendo>): Arriendo {
  return {
    id: "AR-1", tipo: "vehiculo", descripcion: "Camioneta", identificador: null, cantidad: 1, proveedorId: null,
    proveedor: "Rent a Car", referencia: null, contratoId: "C-1", anexoId: null, faena: null, modalidad: "mes",
    moneda: "CLP", tarifa: 1_000_000, unidadesMes: null, conOperador: false, conCombustible: false, inicio: "2026-01-01",
    termino: null, devueltoEl: null, observaciones: null, estadoOperacion: null, respaldos: [], ...a,
  };
}
const respaldo = (desde: string, hasta: string) => ({ id: desde, tipo: "oc" as const, documentoId: "OC", etiqueta: "OC", desde, hasta, observaciones: null });

describe("períodos", () => {
  it("un mes desde una fecha, contando ese día", () => {
    expect(unMesDesde("2026-11-01")).toBe("2026-11-30");
    expect(unMesDesde("2026-11-16")).toBe("2026-12-15");
    expect(unMesDesde("2026-01-31")).toBe("2026-02-28");
    expect(unMesDesde("2026-12-20")).toBe("2027-01-19");
  });

  it("propone días o jornadas de 8 horas", () => {
    expect(periodoPropuesto("2026-11-12", { modalidad: "dia", unidadesMes: 22 })).toBe("2026-12-03");
    expect(periodoPropuesto("2026-12-01", { modalidad: "hora", unidadesMes: 24 })).toBe("2026-12-03");
    expect(periodoPropuesto("2026-11-09", { modalidad: "dia", unidadesMes: null })).toBe("2026-11-09");
    expect(sumarDias("2026-12-31", 1)).toBe("2027-01-01");
  });
});

describe("vigencia por respaldos", () => {
  const hoy = new Date();
  const iso = (dias: number) => sumarDias(new Intl.DateTimeFormat("en-CA").format(hoy), dias);

  it("la manda el último período pagado", () => {
    const a = arriendo({ respaldos: [respaldo(iso(-60), iso(-31)), respaldo(iso(-30), iso(20))] });
    expect(cubiertoHasta(a)).toBe(iso(20));
    expect(estadoDe(a)).toBe("al_dia");
    expect(estadoDe(arriendo({ respaldos: [respaldo(iso(-20), iso(5))] }))).toBe("por_renovar");
    expect(estadoDe(arriendo({ respaldos: [respaldo(iso(-40), iso(-1))] }))).toBe("sin_oc");
    expect(estadoDe(arriendo({}))).toBe("sin_respaldo");
  });

  it("devuelto gana aunque falte la OC", () => {
    expect(estadoDe(arriendo({ devueltoEl: iso(-3), respaldos: [respaldo(iso(-40), iso(-10))] }))).toBe("devuelto");
  });
});

describe("costo mensual", () => {
  it("por mes, por día con días al mes, y en UF", () => {
    expect(costoMensual(arriendo({ cantidad: 3, tarifa: 206_371 }), null)).toBe(619_113);
    expect(costoMensual(arriendo({ modalidad: "dia", tarifa: 66_000, unidadesMes: 22 }), null)).toBe(1_452_000);
    expect(costoMensual(arriendo({ modalidad: "dia", tarifa: 25_000 }), null)).toBeNull();
    expect(costoMensual(arriendo({ moneda: "UF", tarifa: 5.3, cantidad: 2 }), 40_000)).toBe(424_000);
    expect(costoMensual(arriendo({ moneda: "UF", tarifa: 5.3 }), null)).toBeNull();
  });
});
