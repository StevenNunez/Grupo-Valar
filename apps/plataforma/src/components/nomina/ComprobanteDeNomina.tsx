"use client";

import { useEffect, useState } from "react";
import { Boton } from "../ui/Boton";
import { DialogoAdjuntos } from "../ui/Adjuntos";
import { cargarAdjuntos, EVENTO_RESPALDOS, type Adjunto } from "@/lib/adjuntos";

/**
 * El comprobante del banco de una nómina (0145): el PDF o la captura que da el
 * portal al procesarla. Queda como respaldo de la nómina, junto al código de
 * la transacción. Se sube y se abre con el mismo diálogo de respaldos de
 * cualquier registro.
 */
export function ComprobanteDeNomina({ nominaId, referencia }: { nominaId: string; referencia: string | null }) {
  const [archivos, setArchivos] = useState<Adjunto[] | null>(null);
  const [abierto, setAbierto] = useState(false);
  const [vuelta, setVuelta] = useState(0);

  useEffect(() => {
    let vigente = true;
    cargarAdjuntos("nominas_pago", nominaId)
      .then((a) => { if (vigente) setArchivos(a); })
      .catch(() => { if (vigente) setArchivos([]); });
    const refrescar = () => setVuelta((v) => v + 1);
    window.addEventListener(EVENTO_RESPALDOS, refrescar);
    return () => { vigente = false; window.removeEventListener(EVENTO_RESPALDOS, refrescar); };
  }, [nominaId, vuelta]);

  const n = archivos?.length ?? 0;
  return (
    <div className="mb-5 flex flex-wrap items-center gap-3 rounded-2xl border border-mist-deep bg-white px-5 py-4">
      <div className="min-w-0 flex-1">
        <p className="font-semibold text-ink">Comprobante de pago</p>
        <p className="mt-0.5 text-xs text-ink-soft">
          {referencia ? `Transacción ${referencia}. ` : ""}
          {archivos === null ? "Revisando…" : n === 0 ? "Todavía no se sube el comprobante que da el portal del banco al procesar la nómina." : n === 1 ? `Adjunto: ${archivos[0].nombre}` : `${n} archivos adjuntos.`}
        </p>
      </div>
      <Boton variante="secundario" tamano="chico" onClick={() => setAbierto(true)}>
        {n === 0 ? "Subir comprobante" : "Ver o agregar"}
      </Boton>
      <DialogoAdjuntos tabla="nominas_pago" registroId={nominaId} titulo={`Nómina ${nominaId}`} abierto={abierto}
        alCerrar={() => setAbierto(false)} alCambiar={() => setVuelta((v) => v + 1)} />
    </div>
  );
}
