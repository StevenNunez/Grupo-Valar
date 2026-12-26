"use client";

import { useState } from "react";
import { Panel } from "../ui/Vista";
import type { EgresoTercero } from "@/lib/egresos";
import { formatearMonto, formatearPesos } from "@/lib/formato";

const A_LA_VISTA = 6;

/**
 * A quién se le fue la plata de lo que se está mirando, de mayor a menor. Tocar
 * uno lo busca en el detalle de abajo.
 */
export function GastoPorProveedor({ filas, alcance, alElegir }: { filas: EgresoTercero[]; alcance: string; alElegir: (nombre: string) => void }) {
  const [todos, setTodos] = useState(false);
  const total = filas.reduce((t, e) => t + e.neto, 0);
  const grupos = new Map<string, { nombre: string; rindio: boolean; neto: number; cuantos: number }>();
  for (const e of filas) {
    const nombre = (e.rendidoPor ?? e.tercero).trim();
    const clave = `${e.rendidoPor ? "r" : "p"}|${nombre.toLocaleLowerCase("es")}`;
    const g = grupos.get(clave) ?? { nombre, rindio: Boolean(e.rendidoPor), neto: 0, cuantos: 0 };
    g.neto += e.neto;
    g.cuantos += 1;
    grupos.set(clave, g);
  }
  const lista = [...grupos.entries()].sort((a, b) => b[1].neto - a[1].neto);
  if (lista.length < 2 || total <= 0) return null;
  const mayor = Math.max(1, lista[0][1].neto);

  return (
    <div className="mb-6">
      <Panel titulo="A quién se le pagó o se le debe" nota={`${alcance} · neto, de mayor a menor. Toca uno para ver sus movimientos.`}>
        <ul className="grid gap-x-10 gap-y-1 px-4 py-4 lg:grid-cols-2 lg:px-6">
          {(todos ? lista : lista.slice(0, A_LA_VISTA)).map(([clave, g]) => (
            <li key={clave} className="min-w-0">
              <button type="button" onClick={() => alElegir(g.nombre)} className="w-full rounded-xl px-2 py-2 text-left hover:bg-mist/50">
                <span className="flex items-baseline justify-between gap-3 text-sm">
                  <span className="min-w-0 truncate font-semibold text-ink">{g.rindio ? `Rindió ${g.nombre}` : g.nombre}</span>
                  <span className="shrink-0 tabular-nums text-ink" title={formatearPesos(g.neto)}>
                    {formatearMonto(g.neto)}
                    <span className="ml-2 inline-block w-10 text-right text-ink-soft">{Math.round((g.neto / total) * 100)}%</span>
                  </span>
                </span>
                <span className="mt-1.5 block h-2" aria-hidden="true">
                  <span className="block h-full rounded-r bg-cyan-deep" style={{ width: `${Math.max(0, (g.neto / mayor) * 100)}%` }} />
                </span>
                <span className="mt-1 block text-xs text-ink-soft">{g.cuantos} {g.cuantos === 1 ? "movimiento" : "movimientos"}</span>
              </button>
            </li>
          ))}
        </ul>
        {lista.length > A_LA_VISTA && (
          <div className="px-6 pb-5">
            <button type="button" onClick={() => setTodos(!todos)} className="min-h-9 text-sm font-semibold text-cyan-deep hover:underline">
              {todos ? "Ver solo los mayores" : `Ver los ${lista.length}`}
            </button>
          </div>
        )}
      </Panel>
    </div>
  );
}
