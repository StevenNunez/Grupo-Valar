"use client";

import { useState } from "react";
import { estadosActivo, propiedades, type ActivoFila, type FilaDeLista } from "@/lib/activos";
import { formatearNumero, formatearPesos } from "@/lib/formato";
import { Chip } from "../ui/Chip";

/** Fichas que se ven de una al abrir una fila con muchas; el resto, con un botón. */
const DE_UNA = 12;

const estadoDe = (f: ActivoFila) => (f.estado === "en_mantencion" && f.estadoOperacion === "fuera_servicio" ? "Fuera de servicio" : estadosActivo[f.estado] ?? f.estado);

/** Solo lo que se sale de lo normal: propio, operativo e identificado no se dice. */
function Avisos({ f }: { f: ActivoFila }) {
  const avisos = [
    f.estado !== "operativo" && <Chip key="e" tono={f.estado === "en_mantencion" ? "aviso" : "critico"}>{estadoDe(f)}</Chip>,
    f.propiedad !== "propio" && <Chip key="p" tono="neutro">{propiedades.find((p) => p.id === f.propiedad)?.titulo}</Chip>,
    !f.identificado && <Chip key="i" tono="aviso">Por identificar</Chip>,
  ].filter(Boolean);
  return avisos.length ? <span className="mt-1 flex flex-wrap gap-1.5">{avisos}</span> : null;
}

/**
 * La lista de activos: una fila por cosa. Lo repetido en el mismo lugar viene junto desde la
 * base («Barrera roja × 31») y se abre para ver cada ficha; el detalle va al tocarla.
 */
export function ListaActivos({ filas, lugarDe, elegidos, eligiendo, alElegir, alAbrir }: {
  filas: FilaDeLista[];
  lugarDe: (f: ActivoFila) => string;
  elegidos: Map<string, ActivoFila>;
  /** Con «Elegir varios» puesto aparecen las casillas. */
  eligiendo: boolean;
  alElegir: (fichas: ActivoFila[], poner: boolean) => void;
  alAbrir: (f: ActivoFila) => void;
}) {
  const columnas = `md:grid md:items-center md:gap-x-6 ${eligiendo ? "md:grid-cols-[1.25rem_minmax(0,1fr)_11rem_8rem_8rem]" : "md:grid-cols-[minmax(0,1fr)_11rem_8rem_8rem]"}`;
  return (
    <div>
      <div aria-hidden="true" className={`hidden border-b border-mist px-6 py-3 text-xs font-semibold uppercase tracking-[0.12em] text-ink-soft lg:px-8 ${columnas}`}>
        {eligiendo && <span />}
        <span>Activo</span><span>Está en</span><span className="text-right">Costó</span><span className="text-right">Vale hoy</span>
      </div>
      <ul className="divide-y divide-mist">
        {filas.map((g) => <Fila key={g.clave} g={g} columnas={columnas} lugarDe={lugarDe} elegidos={elegidos} eligiendo={eligiendo} alElegir={alElegir} alAbrir={alAbrir} />)}
      </ul>
    </div>
  );
}

function Fila({ g, columnas, lugarDe, elegidos, eligiendo, alElegir, alAbrir }: {
  g: FilaDeLista; columnas: string; lugarDe: (f: ActivoFila) => string; elegidos: Map<string, ActivoFila>; eligiendo: boolean;
  alElegir: (fichas: ActivoFila[], poner: boolean) => void; alAbrir: (f: ActivoFila) => void;
}) {
  const [abierta, setAbierta] = useState(false);
  const [todas, setTodas] = useState(false);
  const f = g.fichas[0];
  const varias = g.fichas.length > 1;
  const puestas = g.fichas.filter((x) => elegidos.has(x.clave)).length;
  const datos = [varias ? (g.fichas.length !== g.unidades ? `${formatearNumero(g.fichas.length)} fichas` : null) : f.pagnolId ? f.codigo : null, f.patente, f.ordenNumero ?? (!varias && f.documento ? `Doc. ${f.documento}` : null)].filter(Boolean).join(" · ");
  const mostradas = todas ? g.fichas : g.fichas.slice(0, DE_UNA);

  return (
    <li>
      <div className={`relative px-6 py-3 transition-colors hover:bg-mist/30 lg:px-8 ${columnas} max-md:flex max-md:flex-wrap max-md:items-start max-md:gap-x-3`}>
        {eligiendo && (
          <input type="checkbox" aria-label={`Elegir ${g.nombre}`} checked={puestas === g.fichas.length} onChange={(e) => alElegir(g.fichas, e.target.checked)}
            ref={(n) => { if (n) n.indeterminate = puestas > 0 && puestas < g.fichas.length; }}
            className="relative z-10 h-5 w-5 accent-cyan max-md:mt-0.5" />
        )}
        <div className="min-w-0 max-md:flex-1">
          {/* El botón cubre la fila entera: se puede tocar en cualquier parte. */}
          <button type="button" aria-expanded={varias ? abierta : undefined} onClick={() => (varias ? setAbierta((a) => !a) : alAbrir(f))}
            className="flex w-full items-start gap-2 text-left text-sm font-semibold text-ink after:absolute after:inset-0 after:content-[''] focus-visible:outline-none focus-visible:after:ring-2 focus-visible:after:ring-inset focus-visible:after:ring-cyan">
            <span className="line-clamp-2 min-w-0" title={g.nombre}>{g.nombre}</span>
            {g.unidades > 1 && <span className="shrink-0 rounded-md bg-mist px-1.5 text-xs font-semibold leading-5 text-ink">× {formatearNumero(g.unidades)}</span>}
            {varias && (
              <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" aria-hidden="true" className={`mt-1 shrink-0 text-ink-soft transition-transform ${abierta ? "rotate-180" : ""}`}>
                <path d="m6 9 6 6 6-6" strokeLinecap="round" strokeLinejoin="round" />
              </svg>
            )}
          </button>
          {datos && <span className="block truncate text-xs text-ink-soft">{datos}</span>}
          <Avisos f={f} />
        </div>
        <div className="text-sm text-ink max-md:order-last max-md:mt-1 max-md:w-full max-md:text-xs max-md:text-ink-soft">
          <span className="block truncate" title={lugarDe(f)}>{lugarDe(f)}</span>
        </div>
        <Montos valor={g.valor} actual={g.valorActual} soloDato={f.previo} />
      </div>
      {varias && abierta && (
        <div className="border-t border-mist bg-mist/20 px-6 py-2 lg:px-8">
          <ul className="divide-y divide-mist">
            {mostradas.map((x, i) => (
              <li key={x.clave} className="flex items-center gap-3 py-2 text-sm">
                {eligiendo && <input type="checkbox" aria-label={`Elegir ${x.codigo} ${i + 1}`} checked={elegidos.has(x.clave)} onChange={(e) => alElegir([x], e.target.checked)} className="h-5 w-5 shrink-0 accent-cyan" />}
                <button type="button" onClick={() => alAbrir(x)} className="min-w-0 flex-1 truncate text-left font-medium text-cyan-deep hover:underline">
                  {x.pagnolId ? x.codigo : `Unidad ${i + 1}`}
                  {x.cantidad > 1 && ` × ${formatearNumero(x.cantidad)}`}
                  <span className="font-normal text-ink-soft">{[x.responsablePagnol && ` · lo tiene ${x.responsablePagnol}`, x.observaciones && ` · ${x.observaciones}`].filter(Boolean).join("")}</span>
                </button>
                <span className="shrink-0 tabular-nums text-ink-soft">{x.valor ? formatearPesos(x.valor) : "Sin valor"}</span>
              </li>
            ))}
          </ul>
          {g.fichas.length > mostradas.length && (
            <button type="button" onClick={() => setTodas(true)} className="py-2 text-sm font-semibold text-cyan-deep hover:underline">Ver las {g.fichas.length}</button>
          )}
        </div>
      )}
    </li>
  );
}

function Montos({ valor, actual, soloDato }: { valor: number | null; actual: number | null; soloDato: boolean }) {
  return (
    <div className="contents max-md:block max-md:shrink-0 max-md:text-right">
      <span className={`block text-right text-sm tabular-nums ${soloDato ? "text-ink-soft" : "font-semibold text-ink"}`}>
        <span className="sr-only">Costó </span>{valor ? formatearPesos(valor) : <span className="font-normal text-ink-soft">Sin valor</span>}
        {soloDato && !!valor && <span className="block text-xs font-normal">solo dato</span>}
      </span>
      <span className="block text-right text-sm tabular-nums text-ink-soft max-md:text-xs">
        {actual != null ? <><span className="md:sr-only">hoy </span>{formatearPesos(actual)}</> : <span className="max-md:hidden">—</span>}
      </span>
    </div>
  );
}
