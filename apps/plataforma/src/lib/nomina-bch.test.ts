import { describe, expect, it } from "vitest";
import {
  aWindows1252,
  archivoNominaBch,
  digitoVerificador,
  limpiarTexto,
  leerNominaBch,
  lineasNominaBch,
  medioDePago,
  nombrePorDefecto,
  partirEnTope,
  transferenciasDeLineas,
  revisarNomina,
  rutValido,
  type NominaBch,
  type TransferenciaBch,
} from "./nomina-bch";

/* Datos inventados: RUT válidos de mentira, cuentas que no existen. */
const empresa = { rut: "11.111.111-1", convenio: "7" };
const HOY = "2026-12-02";

function transferencia(t: Partial<TransferenciaBch> = {}): TransferenciaBch {
  return {
    rut: "12.345.678-5",
    nombre: "Ferretería Ñandú SpA",
    banco: "012",
    tipoCuenta: "corriente",
    numeroCuenta: "000123-456",
    monto: 119_000,
    descripcion: "Pago Proveedores",
    correo: "pagos@ejemplo.cl",
    ...t,
  };
}

function nomina(t: TransferenciaBch[] = [transferencia()], n: Partial<NominaBch> = {}): NominaBch {
  return { nombre: nombrePorDefecto("2026-12-03"), fechaPago: "2026-12-03", transferencias: t, ...n };
}

describe("RUT", () => {
  it("dígito verificador por módulo 11, con K y 0", () => {
    expect(digitoVerificador("12345678")).toBe("5");
    expect(digitoVerificador("11111111")).toBe("1");
    expect(rutValido("12.345.678-5")).toBe(true);
    expect(rutValido("12345678-4")).toBe(false);
    expect(rutValido("999.999-3")).toBe(false); // bajo 1.000.000
  });
});

describe("medio de pago según banco y tipo de cuenta", () => {
  it("Banco de Chile 01/06, otros bancos 07/08; vista va como corriente", () => {
    expect(medioDePago("001", "corriente")).toBe("01");
    expect(medioDePago("001", "ahorro")).toBe("06");
    expect(medioDePago("012", "vista")).toBe("07");
    expect(medioDePago("037", "ahorro")).toBe("08");
  });
});

describe("revisarNomina: lo que el banco rechazaría", () => {
  it("una nómina correcta no tiene problemas", () => {
    expect(revisarNomina(empresa, nomina(), HOY)).toEqual([]);
  });

  it("monto con decimales", () => {
    const p = revisarNomina(empresa, nomina([transferencia({ monto: 575_412.6 })]), HOY);
    expect(p).toHaveLength(1);
    expect(p[0]).toMatchObject({ fila: 0 });
    expect(p[0].mensaje).toMatch(/decimales/);
  });

  it("fecha anterior a hoy", () => {
    const p = revisarNomina(empresa, nomina(undefined, { fechaPago: "2026-12-01" }), HOY);
    expect(p.map((x) => x.mensaje)).toContain("La fecha de pago no puede ser anterior a hoy.");
  });

  it("RUT, banco y cuenta", () => {
    const p = revisarNomina(
      empresa,
      nomina([transferencia({ rut: "12345678-4", banco: "999", numeroCuenta: "12A45" })]),
      HOY,
    );
    expect(p.map((x) => x.mensaje).join(" ")).toMatch(/RUT.*banco.*dígitos/);
  });

  it("los espacios de más no son problema: se limpian", () => {
    expect(limpiarTexto("  GRUAS  CUMBRES DEL NORTE ")).toBe("GRUAS CUMBRES DEL NORTE");
    // El espacio invisible (0xA0) que se cuela al copiar desde un correo.
    expect(limpiarTexto("Transportes VG Spa ")).toBe("Transportes VG Spa");
    expect(revisarNomina(empresa, nomina([transferencia({ nombre: "  Ferretería   Sur " })]), HOY)).toEqual([]);
  });
});

describe("el archivo", () => {
  const lineas = lineasNominaBch(empresa, nomina([transferencia(), transferencia({ correo: null, banco: "001" })]), HOY);

  it("cabecera, una 02 por transferencia y la 03 solo con correo; todas de 400", () => {
    expect(lineas.map((l) => l.slice(0, 2))).toEqual(["01", "02", "03", "02"]);
    for (const l of lineas) expect(l).toHaveLength(400);
  });

  it("cabecera con empresa, convenio, fecha, total y tipo de pago", () => {
    const c = lineas[0];
    expect(c.slice(0, 15)).toBe("010111111111007");
    expect(c.slice(20, 45)).toBe("Pago Prov. 03-12-2026    ");
    expect(c.slice(45, 55)).toBe("0120261203");
    expect(c.slice(55, 68)).toBe("0000023800000"); // 238.000 + "00"
    expect(c.slice(-6)).toBe("010201");
  });

  it("la transferencia: medio, RUT, nombre, banco, cuenta sin guion, monto y correlativo", () => {
    const t = lineas[1];
    expect(t.slice(22, 34)).toBe("070123456785");
    expect(t.slice(34, 94).trimEnd()).toBe("Ferretería Ñandú SpA");
    expect(t.slice(169, 172)).toBe("012");
    expect(t.slice(172, 194).trimEnd()).toBe("000123456");
    expect(t.slice(194, 210)).toBe("0000000011900000");
    expect(t.slice(329, 333)).toBe("0001");
    expect(lineas[3].slice(22, 24)).toBe("01"); // Banco de Chile
    expect(lineas[3].slice(329, 333)).toBe("0002");
  });

  it("no se genera con problemas", () => {
    expect(() => lineasNominaBch(empresa, nomina([transferencia({ monto: 10.5 })]), HOY)).toThrow(/decimales/);
  });

  it("Windows-1252 con CRLF: la Ñ ocupa un byte y el nombre lleva la hora", () => {
    expect([...aWindows1252("Ñá")]).toEqual([0xd1, 0xe1]);
    const { bytes, nombreArchivo } = archivoNominaBch(empresa, nomina(), HOY, new Date(2026, 11, 2, 16, 8));
    expect(nombreArchivo).toBe("Pago Nomina BCH_202612021608.txt");
    expect(bytes.length).toBe(3 * 402);
    expect([...bytes.slice(400, 402)]).toEqual([0x0d, 0x0a]);
  });
});

describe("leerNominaBch: revisar un archivo ya hecho", () => {
  const original = archivoNominaBch(empresa, nomina(), HOY, new Date(2026, 11, 2)).bytes;

  it("lee de vuelta lo que escribe, sin anomalías", () => {
    const leida = leerNominaBch(original);
    expect(leida.anomalias).toEqual([]);
    expect(leida.totalDeclarado).toBe(119_000);
    expect(leida.nomina.transferencias[0]).toMatchObject({
      rut: "12345678-5",
      nombre: "Ferretería Ñandú SpA",
      banco: "012",
      numeroCuenta: "000123456",
      correo: "pagos@ejemplo.cl",
    });
  });

  /** Cambia un pedazo del archivo, como lo haría una planilla mal copiada. */
  const romper = (de: string, a: string) =>
    leerNominaBch(aWindows1252(new TextDecoder("windows-1252").decode(original).replace(de, a)));

  it("monto con coma decimal, como el de la nómina del 02-09", () => {
    const a = romper("0000000011900000Pago", "0000000011,9000Pago").anomalias.join(" ");
    expect(a).toMatch(/monto no es numérico/);
  });

  it("el espacio invisible copiado de un correo", () => {
    expect(romper("Ñandú SpA ", "Ñandú SpA ").anomalias.join(" ")).toMatch(/espacio invisible/);
  });

  it("saltos de línea de Unix y líneas cortas", () => {
    const a = romper("\r\n", "\n").anomalias.join(" ");
    expect(a).toMatch(/sin CR/);
  });
});

describe("transferencias: una por pago, partidas en el tope", () => {
  const cuentas = new Map([
    ["CB-1", { id: "CB-1", titularRut: "12345678-5", titularNombre: "Grúas del Sur", banco: "016", tipoCuenta: "corriente" as const, numero: "46914048" }],
    ["CB-2", { id: "CB-2", titularRut: "11111111-1", titularNombre: "Ana Pérez", banco: "001", tipoCuenta: "vista" as const, numero: "99" }],
  ]);
  const opciones = { tope: 5_000_000, glosa: "Pago Proveedores", correo: "avisos@ejemplo.cl" };

  it("sobre el tope se parte: 5 M + 5 M + 5 M, y 5 M + el resto", () => {
    expect(partirEnTope(15_000_000, 5_000_000)).toEqual([5_000_000, 5_000_000, 5_000_000]);
    expect(partirEnTope(7_580_217, 5_000_000)).toEqual([5_000_000, 2_580_217]);
    expect(partirEnTope(5_000_000, 5_000_000)).toEqual([5_000_000]);
  });

  it("dos pagos a la misma cuenta van separados, en su orden (como la macro: caja chica y rendición de una persona)", () => {
    const t = transferenciasDeLineas(
      [{ cuentaId: "CB-2", monto: 100 }, { cuentaId: "CB-1", monto: 4_000_000 }, { cuentaId: "CB-2", monto: 50 }, { cuentaId: "CB-1", monto: 3_000_000 }],
      cuentas,
      opciones,
    );
    expect(t.map((x) => [x.nombre, x.monto])).toEqual([
      ["Ana Pérez", 100],
      ["Grúas del Sur", 4_000_000],
      ["Ana Pérez", 50],
      ["Grúas del Sur", 3_000_000],
    ]);
    expect(t[0]).toMatchObject({ banco: "001", numeroCuenta: "99", descripcion: "Pago Proveedores", correo: "avisos@ejemplo.cl" });
  });
});

describe("un pago sobre el tope", () => {
  it("se parte solo ese pago: 7 M → 5 M + 2 M", async () => {
    const { transferenciasDeLineas } = await import("./nomina-bch");
    const cuentas = new Map([["CB-1", { id: "CB-1", titularRut: "12345678-5", titularNombre: "Grúas del Sur", banco: "016", tipoCuenta: "corriente" as const, numero: "46914048" }]]);
    const t = transferenciasDeLineas([{ cuentaId: "CB-1", monto: 7_000_000 }, { cuentaId: "CB-1", monto: 1_000 }], cuentas, { tope: 5_000_000, glosa: "x", correo: null });
    expect(t.map((x) => x.monto)).toEqual([5_000_000, 2_000_000, 1_000]);
  });
});

describe("banco y tipo de cuenta desde la ficha del proveedor", async () => {
  const { codigoDeBanco, tipoDeCuenta } = await import("./nomina-bch");
  it("reconoce los nombres que vienen en las fichas de Valar", () => {
    expect(codigoDeBanco("BANCO SANTANDER")).toBe("037");
    expect(codigoDeBanco("BANCO DE CREDITO E INVERSIONES")).toBe("016");
    expect(codigoDeBanco("BCI")).toBe("016");
    expect(codigoDeBanco("BANCO DE CHILE /EDWARDS")).toBe("001");
    expect(codigoDeBanco("BANCO ESTADO")).toBe("012");
    expect(codigoDeBanco("BANCO SCOTIABANK")).toBe("014");
    expect(codigoDeBanco("Itaú Corpbanca")).toBe("039");
    expect(codigoDeBanco("")).toBeNull();
    expect(codigoDeBanco("Banco Inventado")).toBeNull();
  });
  it("tipo de cuenta", () => {
    expect(tipoDeCuenta("Cuenta corriente")).toBe("corriente");
    expect(tipoDeCuenta("CuentaRUT")).toBe("vista");
    expect(tipoDeCuenta(null)).toBeNull();
  });
});
