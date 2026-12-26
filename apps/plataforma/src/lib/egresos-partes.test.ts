import { describe, expect, it } from "vitest";
import type { EgresoTercero } from "./egresos";
import { agruparPartes, partesDe, soloGasto, type LineaCosto } from "./egresos-partes";

const linea = (x: Partial<LineaCosto>): LineaCosto => ({
  id: "IT-1", contrato_id: "FC", familia: "compras", periodo: "2026-11-01", tipo: "ordinario", neto: 100,
  es_activo: false, origen: "item", orden_id: null, compra_id: null, ...x,
});
const egreso = (x: Partial<EgresoTercero>) =>
  ({ id: "OC-1", origen: "orden", ordenId: "OC-1", contratoId: "FC", periodo: "2026-11-01", tipo: "ordinario",
    neto: 1000, iva: 190, total: 1190, netoRecibido: 1000, netoFacturado: 0, totalFacturado: 0, totalPagado: 0, ...x }) as EgresoTercero;

describe("en qué se gastó", () => {
  const mapa = agruparPartes(
    [
      linea({ id: "a", orden_id: "OC-1", familia: "servicios", neto: 250 }),
      linea({ id: "b", orden_id: "OC-1", neto: 750 }),
      linea({ id: "c", orden_id: "OC-2", familia: "servicios", neto: 500 }),
      linea({ id: "d", familia: "servicios", neto: 80 }),
      linea({ id: "e", compra_id: "CO-2", es_activo: true, neto: 60 }),
    ],
    new Map([["d", "CO-1"]]),
  );

  it("una orden de servicios es servicio aunque se haya cargado como orden", () => {
    const e = egreso({ id: "OC-2", ordenId: "OC-2", neto: 500 });
    expect(soloGasto(e, mapa, "servicios")).toBe(e);
    expect(soloGasto(e, mapa, "compras")).toBeNull();
  });

  it("de una orden mixta cuenta solo su parte, y las partes suman la orden", () => {
    const servicios = soloGasto(egreso({}), mapa, "servicios")!;
    const compras = soloGasto(egreso({}), mapa, "compras")!;
    expect(servicios).toMatchObject({ neto: 250, netoRecibido: 250, netoEntero: 1000 });
    expect(servicios.neto + compras.neto).toBe(1000);
  });

  it("la línea de una compra sin orden se encuentra por su factura", () => {
    expect(partesDe(egreso({ id: "CO-1", origen: "compra", ordenId: null }), mapa)).toEqual({ servicios: 80 });
    expect(partesDe(egreso({ id: "CO-2", origen: "compra", ordenId: null }), mapa)).toEqual({ activos: 60 });
  });

  it("sin líneas va por cómo se cargó", () => {
    expect(partesDe(egreso({ id: "SV-9", origen: "servicio", ordenId: null }), mapa)).toEqual({ servicios: 1000 });
  });
});
