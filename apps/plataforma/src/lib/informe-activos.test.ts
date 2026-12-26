import { describe, expect, it } from "vitest";
import { filasInformeActivos, residualDe } from "./informe-activos";
import type { ActivoFila } from "./activos";

const tramos = [{ meses: 6, porcentaje: 20 }, { meses: 12, porcentaje: 40 }];
const activo = (x: Partial<ActivoFila>): ActivoFila => ({
  clave: "a", pagnolId: null, lineaId: null, codigo: "A-1", nombre: "Taladro", estado: "operativo", externalRef: null,
  identificado: true, propiedad: "propio", origen: null, origenDeLaOrden: false, ubicacion: "oficina_central",
  contratoUbicacion: null, valor: 1_000_000, valorDe: "valar", fecha: "2026-01-01", observaciones: "",
  origenRegistro: "manual", clase: "herramienta_electrica", patente: null, estadoOperacion: null,
  porcentajeDepreciado: null, valorActual: null, cantidad: 1, grupo: "activo", previo: false, anexoOrigen: null, ubicacionPagnol: null, responsablePagnol: null,
  documento: null, ordenNumero: null, compraId: null, ...x,
});

describe("informe de activos", () => {
  it("deprecia entre dos fechas con los tramos", () => {
    const [f] = filasInformeActivos([activo({})], tramos, "2026-07-01", "2027-01-01");
    expect(f.pctDesde).toBe(20);
    expect(f.pctCorte).toBe(40);
    expect(f.valorDesde).toBe(800_000);
    expect(f.valorCorte).toBe(600_000);
    expect(f.depreciacionPeriodo).toBe(200_000);
    expect(f.tipo).toBe("Herramienta eléctrica");
  });
  it("después del último tramo queda fijo: el residual", () => {
    const [f] = filasInformeActivos([activo({})], tramos, "2027-06-01", "2028-06-01");
    expect(f.valorCorte).toBe(600_000);
    expect(f.depreciacionPeriodo).toBe(0);
    expect(residualDe(tramos)).toEqual({ porcentaje: 60, desdeMeses: 12 });
  });
  it("lo que ya estaba se lista con su valor, pero no suma", () => {
    const [f] = filasInformeActivos([activo({ previo: true })], tramos, "2026-01-01", "2026-12-31");
    expect(f.valorCompra).toBe(1_000_000);
    expect(f.valorCorte).toBeNull();
    expect(f.depreciacionPeriodo).toBeNull();
  });
  it("lo dado de baja se lista sin valor, como en la pantalla", () => {
    const [f] = filasInformeActivos([activo({ estado: "de_baja" })], tramos, "2026-01-01", "2026-12-31");
    expect(f.valorCorte).toBeNull();
  });
  it("lo arrendado no se deprecia y lo comprado después del corte no aparece", () => {
    const filas = filasInformeActivos([activo({ propiedad: "arrendado" }), activo({ codigo: "A-2", fecha: "2027-05-01" })], tramos, "2026-01-01", "2026-12-31");
    expect(filas).toHaveLength(1);
    expect(filas[0].valorCorte).toBeNull();
  });
});
