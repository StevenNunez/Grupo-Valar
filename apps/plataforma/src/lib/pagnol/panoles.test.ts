import { describe, expect, it } from "vitest";
import { panolDelContrato, type PanolDePagnol } from "./panoles";

const central: PanolDePagnol = { id: "c", nombre: "Oficina Central", activo: true, central: true, contratos: [{ id: "1", nombre: "Oficina Central", codigo: "OFICINA" }] };
const lince: PanolDePagnol = { id: "l", nombre: "Pañol FC 001", activo: true, central: false, contratos: [{ id: "2", nombre: "Obras Lince", codigo: "FC 001" }] };

describe("pañol del contrato", () => {
  it("lo encuentra por el código del contrato, sin importar mayúsculas ni espacios", () => {
    expect(panolDelContrato([central, lince], "fc 001 ")?.id).toBe("l");
  });
  it("prefiere el de faena antes que Oficina Central si los dos lo atienden", () => {
    const centralConLince = { ...central, contratos: [...central.contratos!, { id: "2", nombre: "Obras Lince", codigo: "FC 001" }] };
    expect(panolDelContrato([centralConLince, lince], "FC 001")?.id).toBe("l");
  });
  it("Oficina Central es el pañol del contrato OFICINA", () => {
    expect(panolDelContrato([central, lince], "OFICINA")?.id).toBe("c");
  });
  it("sin pañol que lo atienda, o inactivo, no propone nada", () => {
    expect(panolDelContrato([central, { ...lince, activo: false }], "FC 001")).toBeNull();
    expect(panolDelContrato([central, lince], "ZN116")).toBeNull();
  });
  it("antes de que Pagnol mande el código, no adivina por el nombre", () => {
    expect(panolDelContrato([{ ...lince, contratos: [{ id: "2", nombre: "FC 001" }] }], "FC 001")).toBeNull();
  });
});
