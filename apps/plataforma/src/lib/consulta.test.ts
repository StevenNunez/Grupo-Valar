import { describe, expect, it } from "vitest";
import { aTexto, deTexto } from "./consulta";

describe("lo guardado de una consulta", () => {
  it("un Map y un Set vuelven como Map y Set, también anidados", () => {
    const datos = { repetidos: new Map([["CO-1", [{ id: "CO-2" }]]]), filas: [{ ids: new Set(["a"]) }], vacio: new Map(), nada: null };
    const vuelta = deTexto<typeof datos>(aTexto(datos));
    expect(vuelta).toEqual(datos);
    expect(vuelta.repetidos.get("CO-1")).toEqual([{ id: "CO-2" }]);
  });
});
