import { describe, expect, it } from "vitest";
import { armarZip, crc32, nombreSeguro } from "./zip";
import { cobradoPorContrato } from "./contratos";
import { agruparPorCategoria, type OrdenInforme } from "./informe-ordenes";

describe("crc32", () => {
  it("da el valor de referencia", () => {
    expect(crc32(new TextEncoder().encode("123456789"))).toBe(0xcbf43926);
  });
});

describe("armarZip", () => {
  it("arma un ZIP legible: cabecera local, directorio central y cierre", async () => {
    const a = new TextEncoder().encode("hola");
    const zip = armarZip([{ nombre: "OC22-001 - Ñandú.pdf", datos: a }], new Date(2026, 11, 7, 10, 30));
    const b = new Uint8Array(await zip.arrayBuffer());
    const v = new DataView(b.buffer);
    expect(v.getUint32(0, true)).toBe(0x04034b50);
    const nombre = new TextEncoder().encode("OC22-001 - Ñandú.pdf");
    expect(v.getUint16(26, true)).toBe(nombre.length);
    expect(new TextDecoder().decode(b.slice(30 + nombre.length, 30 + nombre.length + 4))).toBe("hola");
    const fin = b.length - 22;
    expect(v.getUint32(fin, true)).toBe(0x06054b50);
    expect(v.getUint16(fin + 10, true)).toBe(1);
    expect(v.getUint32(v.getUint32(fin + 16, true), true)).toBe(0x02014b50);
  });
});

describe("nombreSeguro", () => {
  it("saca lo que Windows no acepta", () => {
    expect(nombreSeguro('OC 1/2: "Ferretería"')).toBe("OC 1 2 Ferretería");
  });
});

describe("cobradoPorContrato", () => {
  it("usa el monto cobrado y, si quedó en 0, el neto menos retenciones", () => {
    const m = cobradoPorContrato([
      { contrato_id: "A", monto_neto: 1000, monto_cobrado: 900, retenciones: 100 },
      { contrato_id: "A", monto_neto: 500, monto_cobrado: 0, retenciones: 50 },
      { contrato_id: "B", monto_neto: 300, monto_cobrado: 0, retenciones: 0 },
    ]);
    expect(m.get("A")).toBe(1350);
    expect(m.get("B")).toBe(300);
  });
});

describe("agruparPorCategoria", () => {
  it("suma por ítem y cuenta cada OC una vez por categoría", () => {
    const oc = (id: string, lineas: [string, number][]): OrdenInforme => ({
      id, numero: id, fecha: "2026-12-01", proveedor: "P", rutProveedor: "", contratoId: "C", estado: "emitida",
      condicionesPago: "", emisorId: null, emisor: "E", neto: 0, iva: 0, total: 0,
      lineas: lineas.map(([categoria, neto], i) => ({ itemId: `${id}-${i}`, descripcion: "", cantidad: 1, unidad: "un", precioUnitario: neto, categoria, neto, iva: Math.round(neto * 0.19) })),
    });
    const g = agruparPorCategoria([oc("1", [["Materiales", 100], ["Materiales", 50], ["Fletes", 30]]), oc("2", [["Fletes", 70]])]);
    expect(g).toEqual([
      { clave: "Materiales", ordenes: 1, neto: 150, total: 150 + 19 + 10 },
      { clave: "Fletes", ordenes: 2, neto: 100, total: 100 + 6 + 13 },
    ]);
  });
});
