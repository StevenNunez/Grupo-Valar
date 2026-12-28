import { describe, expect, it, vi } from "vitest";

vi.mock("./supabase", () => ({ supabase: {} }));

import { cargadasPorNombre } from "./facturas-sii";

const avla = { rutEmisor: "76363534-1", razonSocial: "AVLA SEGUROS DE CREDITO Y GARANTIA S.A", folio: "317110" };

describe("facturas del SII de un proveedor que no está en el maestro", () => {
  it("se reconocen por el mismo número y el mismo nombre", () => {
    expect(cargadasPorNombre([avla], [{ documento: "0317110", nombre: "Avla Seguros de Crédito y Garantía S.A." }])).toEqual(["76363534-1|317110"]);
  });
  it("otro número u otro nombre no cuentan", () => {
    expect(cargadasPorNombre([avla], [{ documento: "306382", nombre: avla.razonSocial }, { documento: "317110", nombre: "Otro proveedor" }])).toEqual([]);
  });
});
