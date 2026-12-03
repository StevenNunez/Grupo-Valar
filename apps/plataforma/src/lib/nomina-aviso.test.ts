import { writeFileSync } from "node:fs";
import { describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

const { asuntoDelAviso, cuerpoDelAviso } = await import("./nomina-aviso");
type Aviso = Parameters<typeof cuerpoDelAviso>[0];

// Datos inventados.
const empresa = { nombreEnOrdenes: "VALAR SpA.", razonSocial: "Empresa de Prueba SpA", rut: "76.000.000-0", direccion: "Av. Siempre Viva 123, Calama" };
const firma = { nombre: "Ana Pérez", area: "Finanzas", telefono: null, correo: "ana@ejemplo.cl", empresa: "VALAR SpA.", direccion: empresa.direccion };

const partido: Aviso = {
  proveedorId: "PRV-1",
  nombre: "Equipos <Norte> & Cía.",
  rut: "76935140-K",
  correo: "pagos@ejemplo.cl",
  monto: 7_616_000,
  documentos: [
    { texto: "Factura N.º 8841", monto: 6_000_000 },
    { texto: "Factura N.º 8850 · cuota 2", monto: 1_616_000 },
  ],
  transferencias: [5_000_000, 2_616_000],
  cuentas: [{ banco: "Santander", terminacion: "5420" }],
  avisado: null,
};

describe("aviso de pago al proveedor", () => {
  const { texto, html } = cuerpoDelAviso(partido, "2026-12-02", empresa, firma);
  if (process.env.GUARDAR_AVISO) writeFileSync(process.env.GUARDAR_AVISO, html);

  it("dice cuánto, cuándo y a qué cuenta, sin el número completo", () => {
    expect(texto).toContain("$7.616.000 el 2 de diciembre de 2026");
    expect(texto).toContain("Santander terminada en 5420");
    expect(html).toContain("Factura N.º 8850 · cuota 2");
  });

  it("explica el pago partido por el tope del banco", () => {
    expect(texto).toContain("llega en 2 transferencias: $5.000.000 + $2.616.000");
    const unaSola = cuerpoDelAviso({ ...partido, transferencias: [7_616_000] }, "2026-12-02", empresa, firma);
    expect(unaSola.texto).not.toContain("transferencias:");
  });

  it("escapa el nombre del proveedor y lleva la firma de Teo Labs", () => {
    expect(html).toContain("Equipos &lt;Norte&gt; &amp; Cía.");
    expect(html).not.toContain("<Norte>");
    expect(html).toContain("https://www.teolabs.app");
    expect(texto).toContain("Desarrollado por Teo Labs ®");
  });

  it("el asunto nombra el documento si es uno solo", () => {
    expect(asuntoDelAviso(partido, "VALAR SpA.")).toBe("Aviso de pago de VALAR SpA. · 2 documentos · $7.616.000");
    expect(asuntoDelAviso({ ...partido, documentos: [partido.documentos[0]], monto: 6_000_000 }, "VALAR SpA.")).toBe(
      "Aviso de pago de VALAR SpA. · Factura N.º 8841 · $6.000.000",
    );
  });
});
