"use client";

import { useState } from "react";
import { formatearMonto, formatearPesos, mesCorto, mesLargo } from "@/lib/formato";
import { partesDelConsumo, type Cifras } from "@/lib/cifras";
import { VerGasto } from "./VerGasto";

/** De qué se compone el consumo: cuatro barras, siempre en el mismo orden, con monto y %. */
/** Con un solo contrato a la vista, cada parte lleva a lo que la compone. */
export function ComposicionDelConsumo({ cifras, unidadId, mes }: { cifras: Cifras; unidadId: string | null; mes: string | null }) {
  const total = cifras.consumo;
  const pct = (n: number) => (total > 0 ? (n / total) * 100 : 0);
  const mayor = Math.max(1, ...partesDelConsumo.map((p) => cifras[p.id]));
  return (
    <ul className="flex flex-col gap-4 px-6 py-6 lg:px-8">
      {partesDelConsumo.map((p) => (
        <li key={p.id}>
          <div className="flex items-baseline justify-between gap-3 text-sm">
            {unidadId && cifras[p.id] !== 0 ? (
              <VerGasto unidadId={unidadId} parte={p.id} mes={mes}>{p.titulo}</VerGasto>
            ) : (
              <span className="font-semibold text-ink">{p.titulo}</span>
            )}
            <span className="tabular-nums text-ink" title={formatearPesos(cifras[p.id])}>
              {formatearMonto(cifras[p.id])}
              <span className="ml-2 inline-block w-12 text-right text-ink-soft">
                {pct(cifras[p.id]).toLocaleString("es-CL", {
                  minimumFractionDigits: 1,
                  maximumFractionDigits: 1,
                })}
                %
              </span>
            </span>
          </div>
          <div className="mt-1.5 h-2.5" aria-hidden="true">
            <div
              className="h-full rounded-r bg-cyan-deep"
              style={{ width: `${Math.max(0, (cifras[p.id] / mayor) * 100)}%` }}
            />
          </div>
          {p.id === "recursosHumanos" && cifras.finiquitos > 0 && (
            <p className="mt-1 text-xs text-ink-soft">
              Incluye {formatearMonto(cifras.finiquitos)} en finiquitos
              {cifras.finiquitosProyectados > 0 &&
                `, ${formatearMonto(cifras.finiquitosProyectados)} proyectados`}
            </p>
          )}
        </li>
      ))}
    </ul>
  );
}

/** El consumo de cada mes. El mes que se está mirando queda marcado; los demás, atenuados. */
export function TendenciaDelConsumo({
  meses,
  elegido,
}: {
  meses: { periodo: string; consumo: number }[];
  elegido: string | null;
}) {
  const [sobre, setSobre] = useState<string | null>(null);
  const mayor = Math.max(1, ...meses.map((m) => m.consumo));
  const visto = meses.find((m) => m.periodo === (sobre ?? elegido)) ?? meses.at(-1);

  if (meses.length === 0)
    return (
      <p className="px-6 py-12 text-center text-sm text-ink-soft">
        Todavía no hay consumo cargado.
      </p>
    );

  return (
    <div className="px-6 py-6 lg:px-8">
      <p className="text-sm text-ink-soft" aria-live="polite">
        {visto && (
          <>
            {mesLargo(visto.periodo)}:{" "}
            <strong className="font-semibold tabular-nums text-ink">
              {formatearPesos(visto.consumo)}
            </strong>
          </>
        )}
      </p>
      <div className="mt-4 overflow-x-auto">
        <ol
          className="flex h-48 items-stretch gap-0.5 border-b border-mist-deep"
          style={{ minWidth: `${meses.length * 2.75}rem` }}
        >
          {meses.map((m) => {
            const marcado = elegido === null || elegido === m.periodo || sobre === m.periodo;
            return (
              <li key={m.periodo} className="flex-1">
                <button
                  type="button"
                  onMouseEnter={() => setSobre(m.periodo)}
                  onMouseLeave={() => setSobre(null)}
                  onFocus={() => setSobre(m.periodo)}
                  onBlur={() => setSobre(null)}
                  aria-label={`${mesLargo(m.periodo)}: ${formatearPesos(m.consumo)}`}
                  className="flex h-full w-full flex-col items-center justify-end gap-1 outline-none focus-visible:bg-mist/50"
                >
                  <span className="text-xs tabular-nums text-ink-soft">
                    {formatearMonto(m.consumo)}
                  </span>
                  <span
                    className={`block w-full max-w-10 rounded-t transition-colors ${marcado ? "bg-cyan-deep" : "bg-mist-deep"}`}
                    style={{ height: `${Math.max(0, (m.consumo / mayor) * 78)}%` }}
                  />
                </button>
              </li>
            );
          })}
        </ol>
        <div
          className="flex gap-0.5"
          style={{ minWidth: `${meses.length * 2.75}rem` }}
          aria-hidden="true"
        >
          {meses.map((m, i) => (
            <span key={m.periodo} className="flex-1 pt-1.5 text-center text-xs text-ink-soft">
              {mesCorto(m.periodo)}
              {(i === 0 || m.periodo.slice(5, 7) === "01") && (
                <span className="block">{m.periodo.slice(0, 4)}</span>
              )}
            </span>
          ))}
        </div>
      </div>
    </div>
  );
}
