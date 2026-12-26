import { describe, expect, it } from "vitest";
import {
  armarUnidades,
  cifrasVacias,
  plazoDe,
  resultadoDe,
  utilidadDe,
  textoUtilidadPct,
  type FilaCifras,
} from "./cifras";
import type { Anexo } from "./anexos";
import type { Contrato } from "./control-de-gestion";

const contrato = (x: Partial<Contrato>) =>
  ({
    id: "C",
    nombre: "Misceláneos",
    nombreCorto: "",
    cliente: "",
    vigencia: "vigente",
    montoVigente: 1000,
    montoAnexos: 0,
    inicio: null,
    terminoVigente: "2026-12-31",
    ...x,
  }) as Contrato;
const anexo = (x: Partial<Anexo>) =>
  ({
    id: "A",
    contratoId: "C",
    numero: 1,
    monto: 0,
    estado: "vigente",
    nombre: null,
    descripcion: "",
    padreId: null,
    sumaAlContrato: false,
    nuevaFechaTermino: null,
    inicio: null,
    ...x,
  }) as Anexo;
const fila = (unidadId: string, periodo: string, x: Partial<FilaCifras>): FilaCifras => ({
  ...cifrasVacias(),
  unidadId,
  periodo,
  ...x,
});

describe("armarUnidades", () => {
  it("el adicional de un anexo suma al anexo y no al contrato", () => {
    const u = armarUnidades(
      [contrato({})],
      [
        anexo({ id: "CARPAS", nombre: "Carpas", monto: 80 }),
        anexo({ id: "AD1", padreId: "CARPAS", monto: 30, sumaAlContrato: true }),
        anexo({ id: "AD2", padreId: "CARPAS", monto: 43, sumaAlContrato: true, estado: "anulado" }),
      ],
    );
    expect(u.map((x) => [x.id, x.base, x.adicionales, x.ventaVigente])).toEqual([
      ["C", 1000, 0, 1000],
      ["C#CARPAS", 80, 30, 110],
    ]);
  });

  it("un adicional directo es parte del contrato, no otra unidad", () => {
    const u = armarUnidades(
      [contrato({ montoVigente: 1200, montoAnexos: 200 })],
      [anexo({ id: "X", monto: 200, sumaAlContrato: true })],
    );
    expect(u).toHaveLength(1);
    expect(u[0]).toMatchObject({
      base: 1000,
      adicionales: 200,
      ventaVigente: 1200,
      cuantosAdicionales: 1,
    });
  });
});

describe("resultadoDe", () => {
  const unidades = armarUnidades([contrato({}), contrato({ id: "R", montoVigente: null })], []);
  const filas = [
    fila("C", "2026-11-01", { cobrado: 300, consumo: 200, porPagar: 50, compras: 200 }),
    fila("C", "2026-12-01", { cobrado: 100, consumo: 80, porPagar: 30, recursosHumanos: 80 }),
    fila("R", "2026-12-01", { cobrado: 500, consumo: 100, porPagar: 0, servicios: 100 }),
    fila("OTRO", "2026-12-01", { cobrado: 999, consumo: 999 }),
  ];

  it("a la fecha: pagado más por pagar es el consumo", () => {
    const r = resultadoDe(unidades, filas);
    expect(r.consumo).toBe(380);
    expect(r.pagado + r.porPagar).toBe(r.consumo);
    expect(r.margen).toBe(900 - 380);
    // El recurrente no lleva monto total: su cobro no baja lo por cobrar del otro.
    expect(r.porCobrar).toBe(1000 - 400);
  });

  it("en un mes: cobrado y consumo son del mes; por cobrar y por pagar siguen a la fecha", () => {
    const r = resultadoDe([unidades[0]], filas, "2026-12-01");
    expect(r).toMatchObject({
      cobrado: 100,
      consumo: 80,
      pagado: 50,
      porPagarTotal: 80,
      porCobrar: 600,
    });
  });

  it("sin nada cobrado no inventa un porcentaje", () => {
    expect(resultadoDe([unidades[0]], []).margenPct).toBeNull();
  });

  it("la utilidad de un contrato abierto cuenta con lo que falta cobrar; la de uno cerrado, no", () => {
    const abierta = { ...unidades[0], activos: { valor: 25, cantidad: 1, sinValor: 0, anotado: false } };
    const r = resultadoDe([abierta], filas);
    expect(utilidadDe(r, true)).toBe((abierta.ventaVigente ?? 0) - r.consumo + 25);
    // Los activos son un dato aparte: suman solo si se marca.
    expect(utilidadDe(r, false)).toBe((abierta.ventaVigente ?? 0) - r.consumo);
    const cerrada = resultadoDe([{ ...abierta, cerrado: true }], filas);
    expect(utilidadDe(cerrada, true)).toBe(r.cobrado - r.consumo + 25);
  });

  it("sin monto total no inventa lo que falta por cobrar", () => {
    const r = resultadoDe([{ ...unidades[0], ventaVigente: null }], filas);
    expect(r.porLlegar).toBe(0);
    expect(utilidadDe(r, true)).toBe(r.cobrado - r.consumo + r.activosCapitalizados.valor);
  });
});

describe("textoUtilidadPct", () => {
  it("abierto es sobre la venta, cerrado sobre lo cobrado", () => {
    expect(textoUtilidadPct({ cobrado: 400, porLlegar: 600 }, 250, false)).toBe("25,0% de la venta");
    expect(textoUtilidadPct({ cobrado: 400, porLlegar: 0 }, -20, true)).toBe("-5,0% de lo cobrado");
    expect(textoUtilidadPct({ cobrado: 0, porLlegar: 0 }, -20, false)).toBeNull();
  });
});

describe("plazoDe", () => {
  it("cuenta los días que lleva y los que dura", () => {
    expect(
      plazoDe({ inicio: "2026-12-01", termino: "2026-12-31" }, new Date(2026, 11, 26)),
    ).toEqual({ transcurridos: 25, total: 30 });
    expect(plazoDe({ inicio: null, termino: "2026-12-31" })).toEqual({
      transcurridos: null,
      total: null,
    });
  });
});
