import { describe, expect, it, vi } from "vitest";

vi.mock("./supabase", () => ({ supabase: {} }));

import { explicarCaso, facturasDelSii, motivosDe, tituloDelCaso, type PagoPorRevisar } from "./pagos-por-revisar";

function caso(c: Partial<PagoPorRevisar>): PagoPorRevisar {
  return {
    clave: "x", tipo: "de_mas", contra: "factura", posible: false, ordenId: "O", ordenNumero: "OC22-001270", documento: null,
    contrato: "ZN116", proveedor: "Barnet", pagado: 1_190_000, comparado: 1_090_000, monto: 100_000, facturas: 1, facturado: 1_090_000,
    porFacturar: 0, fechaPago: "2026-12-11", dias: 13, sii: [], resuelto: null, ...c,
  };
}
const sii = (folio: string, total: number) => ({ id: folio, folio, fecha: "2026-12-14", total, citada: false });

describe("explicarCaso: qué pasó, con los montos comparados", () => {
  it("suma todas las facturas de la orden", () => {
    expect(explicarCaso(caso({ facturas: 3 }))).toContain("sus 3 facturas suman $1.090.000");
    expect(explicarCaso(caso({}))).toContain("su factura es de $1.090.000");
  });
  it("con solo una parte facturada, lo que falta es factura y no plata de más", () => {
    const t = explicarCaso(caso({ tipo: "sin_factura", contra: null, facturas: 2, facturado: 476_000, monto: 714_000 }));
    expect(t).toContain("Sus 2 facturas suman $476.000");
    expect(t).toContain("faltan facturas por $714.000");
  });
  it("sin ninguna factura dice cuándo se pagó", () => {
    expect(explicarCaso(caso({ tipo: "sin_factura", contra: null, facturas: 0, monto: 1_190_000 }))).toBe("Se pagaron $1.190.000 hace 13 días y no hay factura registrada.");
  });
  it("la del SII sin registrar es solo una posibilidad", () => {
    const c = caso({ contra: "sii", posible: true, sii: [sii("1134", 1_090_000)] });
    expect(tituloDelCaso(c)).toBe("Posible pago de más");
    expect(explicarCaso(c)).toContain("N° 1134");
  });
});

describe("facturasDelSii y motivosDe", () => {
  it("muestra tres y cuenta el resto", () => {
    expect(facturasDelSii(["1", "2", "3", "4", "5"].map((f) => sii(f, 1000)))).toContain("y 2 más");
  });
  it("la nota de crédito solo resuelve un pago de más", () => {
    expect(motivosDe("de_mas").map((m) => m.id)).toContain("nota_credito");
    expect(motivosDe("sin_factura").map((m) => m.id)).not.toContain("nota_credito");
  });
});
