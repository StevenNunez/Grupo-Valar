"use client";

import { useState } from "react";
import { confirmarRecepcionSegunFactura, reclamarRecepcionSegunFactura } from "@/lib/ciclo-oc";
import { mensajeParaPersona } from "@/lib/errores";
import { anunciarOrdenAPagnol, estadoDeOrdenEnPagnol } from "@/lib/pagnol/navegador";

/**
 * «¿Te llegó?» de una recepción que dio por hecha la factura (0163).
 *
 * «Sí, llegó» la deja confirmada con el nombre de quien responde. «No me llegó»
 * la deshace: la factura vuelve a quedar retenida y se le avisa a quien hizo la
 * OC para pedir la nota de crédito. Si la OC está anunciada a Pagnol, se le
 * vuelve a pedir que espere esas líneas (la recepción según factura se las
 * había descontado).
 */
export function ConfirmarSegunFactura({ recepcionId, ordenId, alListo }: {
  recepcionId: string;
  ordenId: string;
  alListo: (aviso: { tono: "info" | "aviso"; texto: string }) => void;
}) {
  const [reclamando, setReclamando] = useState(false);
  const [motivo, setMotivo] = useState("");
  const [trabajando, setTrabajando] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function confirmar() {
    setTrabajando(true);
    setError(null);
    try {
      await confirmarRecepcionSegunFactura(recepcionId);
      alListo({ tono: "info", texto: "Listo: quedó confirmado que llegó." });
    } catch (e) {
      setError(mensajeParaPersona(e, "ConfirmarSegunFactura"));
    } finally {
      setTrabajando(false);
    }
  }

  async function reclamar() {
    if (motivo.trim().length < 5) return setError("Cuenta qué no llegó (al menos 5 caracteres).");
    setTrabajando(true);
    setError(null);
    try {
      await reclamarRecepcionSegunFactura(recepcionId, motivo.trim());
      let texto = "Anotado: la factura queda retenida y se le avisó a quien hizo la orden para pedir la nota de crédito.";
      let tono: "info" | "aviso" = "info";
      const p = await estadoDeOrdenEnPagnol(ordenId);
      if (p.ok && p.modo === "pagnol" && p.anuncio.estado === "anunciada") {
        const r = await anunciarOrdenAPagnol(ordenId, null);
        if (!r.ok) {
          tono = "aviso";
          texto += ` Pagnol no volvió a esperar esas líneas: ${r.error}`;
        }
      }
      alListo({ tono, texto });
    } catch (e) {
      setError(mensajeParaPersona(e, "ConfirmarSegunFactura"));
    } finally {
      setTrabajando(false);
    }
  }

  return (
    <div className="mt-2">
      {!reclamando ? (
        <div className="flex flex-wrap gap-2">
          <button type="button" disabled={trabajando} onClick={() => void confirmar()}
            className="rounded-full bg-cyan-deep px-4 py-1.5 text-sm font-semibold text-white transition-colors hover:bg-cyan-hondo disabled:opacity-60">
            Sí, llegó
          </button>
          <button type="button" disabled={trabajando} onClick={() => { setError(null); setReclamando(true); }}
            className="rounded-full border border-mist-deep px-4 py-1.5 text-sm font-semibold text-peligro transition-colors hover:border-peligro disabled:opacity-60">
            No me llegó
          </button>
        </div>
      ) : (
        <div>
          <label className="block text-sm font-semibold text-ink" htmlFor={`reclamo-${recepcionId}`}>¿Qué no llegó?</label>
          <textarea id={`reclamo-${recepcionId}`} rows={2} value={motivo} onChange={(e) => setMotivo(e.target.value)}
            placeholder="Ej.: llegaron 8 de los 10 discos; faltan 2."
            className="mt-1.5 w-full rounded-xl border border-mist-deep bg-white px-3 py-2 text-sm text-ink outline-none focus:border-cyan focus:ring-2 focus:ring-cyan/20" />
          <div className="mt-2 flex flex-wrap gap-2">
            <button type="button" disabled={trabajando} onClick={() => void reclamar()}
              className="rounded-full bg-peligro px-4 py-1.5 text-sm font-semibold text-white disabled:opacity-60">
              {trabajando ? "Guardando…" : "Avisar que no llegó"}
            </button>
            <button type="button" disabled={trabajando} onClick={() => setReclamando(false)}
              className="rounded-full border border-mist-deep px-4 py-1.5 text-sm font-semibold text-ink-soft hover:text-ink">
              Volver
            </button>
          </div>
        </div>
      )}
      {error && <p role="alert" className="mt-2 text-sm text-peligro">{error}</p>}
    </div>
  );
}
