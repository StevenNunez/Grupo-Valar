"use client";

import { useFiltro } from "@/lib/vista-guardada";

/**
 * Si la utilidad suma los activos. Parte apagado: un activo está a valor de
 * compra y al venderlo darían menos, así que lo real es sin ellos. Es una sola
 * marca, recordada por persona, para el Dashboard y Contratos.
 */
export const useSumarActivos = () => useFiltro<boolean>("sumar-activos", false);

export function SumarActivos() {
  const [sumar, poner] = useSumarActivos();
  return (
    <button
      type="button"
      role="switch"
      aria-checked={sumar}
      onClick={() => poner(!sumar)}
      className="inline-flex min-h-9 items-center gap-2.5 text-sm font-semibold text-ink"
    >
      <span aria-hidden="true" className={`flex h-6 w-10 shrink-0 items-center rounded-full p-0.5 transition-colors ${sumar ? "bg-cyan-deep" : "bg-ink-soft/40"}`}>
        <span className={`size-5 rounded-full bg-white transition-transform ${sumar ? "translate-x-4" : ""}`} />
      </span>
      Sumar los activos a la utilidad
    </button>
  );
}
