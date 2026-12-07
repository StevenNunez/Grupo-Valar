"use client";

import { useEffect, useState } from "react";
import { formatearPesos } from "@/lib/formato";

/** Una transferencia ya hecha al proveedor, por fuera de la nómina. */
export type PagoHecho = { fecha: string; monto: number; referencia: string };

const hoy = () => new Date().toISOString().slice(0, 10);
const entero = (v: string) => Math.max(0, Math.round(Number(v.replace(/\D/g, "")) || 0));
const campo = "w-full rounded-lg border border-mist-deep bg-white px-3 py-2 text-sm text-ink outline-none focus:border-cyan focus:ring-2 focus:ring-cyan/20";

/**
 * «Pagué el 50 % el 9 y el otro 50 % el 10»: al ingresar una compra directa
 * (sin orden de compra) se anotan los pagos que ya se hicieron, cada uno con su
 * día. La compra queda por su saldo y pasa sola a «pagada» al completar el total.
 */
export function PagosHechos({ activos, alActivar, abonos, alCambiar, total }: {
  activos: boolean;
  alActivar: (v: boolean) => void;
  abonos: PagoHecho[];
  alCambiar: (a: PagoHecho[]) => void;
  /** El total de la compra con IVA: lo que se puede llegar a pagar. */
  total: number;
}) {
  const suma = abonos.reduce((t, a) => t + a.monto, 0);
  const falta = total - suma;
  /* Parte con dos mitades, que es lo más común. El total sale de las líneas, que
     se llenan después: mientras no se toque un monto, las mitades lo siguen. */
  const [tocado, setTocado] = useState(false);
  const mitades = (t: number): PagoHecho[] => {
    const mitad = Math.round(t / 2);
    return [{ fecha: abonos[0]?.fecha ?? hoy(), monto: mitad, referencia: abonos[0]?.referencia ?? "" },
      { fecha: abonos[1]?.fecha ?? hoy(), monto: t - mitad, referencia: abonos[1]?.referencia ?? "" }];
  };
  useEffect(() => {
    if (activos && !tocado && abonos.length === 2 && suma !== total) alCambiar(mitades(total));
    // Solo cuando cambia el total de la compra.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [total]);

  function activar(v: boolean) {
    alActivar(v);
    if (v && abonos.length === 0) alCambiar(mitades(total));
  }
  const cambiar = (i: number, cambio: Partial<PagoHecho>) => {
    if (cambio.monto !== undefined) setTocado(true);
    alCambiar(abonos.map((a, j) => (j === i ? { ...a, ...cambio } : a)));
  };

  return (
    <div className="rounded-xl border border-mist-deep p-4">
      <label className="flex items-start gap-2 text-sm">
        <input type="checkbox" checked={activos} onChange={(e) => activar(e.target.checked)} className="mt-0.5" />
        <span>
          <span className="font-semibold text-ink">Ya se pagó una parte o en partes</span>
          <span className="block text-xs text-ink-soft">
            Transferencias hechas directo al proveedor. Anota cada una con su día; lo que falte queda por pagar.
          </span>
        </span>
      </label>

      {activos && (
        <div className="mt-3 flex flex-col gap-2">
          {abonos.map((a, i) => (
            <div key={i} className="grid gap-2 sm:grid-cols-[1fr_1fr_1fr_auto] sm:items-end">
              <label className="text-xs font-semibold text-ink-soft">Pago {i + 1} · día
                <input type="date" value={a.fecha} max={hoy()} onChange={(e) => cambiar(i, { fecha: e.target.value })} className={`${campo} mt-1`} />
              </label>
              <label className="text-xs font-semibold text-ink-soft">Monto
                <input inputMode="numeric" value={a.monto.toLocaleString("es-CL")} onChange={(e) => cambiar(i, { monto: entero(e.target.value) })} className={`${campo} mt-1`} />
              </label>
              <label className="text-xs font-semibold text-ink-soft">N° de transferencia (opcional)
                <input value={a.referencia} onChange={(e) => cambiar(i, { referencia: e.target.value })} className={`${campo} mt-1`} />
              </label>
              <button type="button" onClick={() => alCambiar(abonos.filter((_, j) => j !== i))}
                className="pb-2 text-xs text-ink-soft hover:text-peligro hover:underline">Quitar</button>
            </div>
          ))}
          <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
            <button type="button" onClick={() => alCambiar([...abonos, { fecha: hoy(), monto: Math.max(falta, 0), referencia: "" }])}
              className="font-semibold text-cyan-deep hover:underline">+ Otro pago</button>
            <span className={falta < 0 ? "font-semibold text-peligro" : "text-ink-soft"}>
              {total === 0
                ? "El total sale de las líneas del documento: llénalas y los montos se reparten solos."
                : <>Pagado {formatearPesos(suma)} de {formatearPesos(total)}
                  {falta > 0 ? ` · queda por pagar ${formatearPesos(falta)}` : falta === 0 ? " · pagada completa" : ` · pasa del total por ${formatearPesos(-falta)}`}</>}
            </span>
          </div>
        </div>
      )}
    </div>
  );
}
