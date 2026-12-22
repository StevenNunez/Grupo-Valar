"use client";

import { Boton } from "./ui/Boton";
import { formatearFecha, formatearPesos } from "@/lib/formato";
import type { FondoPorRendir } from "@/lib/nominas";
import type { Rendicion } from "@/lib/rendiciones";

const TIPOS = { boleta: "Boleta", factura: "Factura", otro: "Otro" } as const;

/**
 * Lo rendido de una caja chica, documento por documento, con su total y lo que
 * falta. Junta todas sus rendiciones (normalmente una; hay otra solo cuando la
 * primera ya tiene su reembolso pagado).
 */
export function DetalleCajaChica({ fondo, rendiciones, entregadasDesde, nombreCentro, categorias, puedeEditar, alAbrir, alEliminar }: {
  fondo: FondoPorRendir;
  rendiciones: Rendicion[];
  /** Cajas chicas de otras personas que salieron de esta: cuentan como rendidas. */
  entregadasDesde: FondoPorRendir[];
  nombreCentro: (id: string) => string;
  categorias: Map<string, string>;
  puedeEditar: boolean;
  alAbrir: (r: Rendicion) => void;
  alEliminar: (r: Rendicion) => void;
}) {
  const ordenadas = [...rendiciones].sort((a, b) => a.id.localeCompare(b.id));
  const varias = ordenadas.length > 1;
  const documentos = ordenadas
    .flatMap((r) => r.documentos.map((d, i) => ({ ...d, rendicion: r.id, clave: `${r.id}-${i}` })))
    .sort((a, b) => a.fecha.localeCompare(b.fecha));
  const enDocumentos = documentos.reduce((t, d) => t + (Number(d.monto) || 0), 0);
  const aOtras = entregadasDesde.reduce((t, h) => t + h.monto, 0);
  /* Gastos cargados a la caja antes de que existieran las rendiciones (0159). */
  const anteriores = fondo.rendido - enDocumentos - aOtras;
  const columnas = varias ? 7 : 6;

  return (
    <div className="border-t border-mist bg-mist/20 px-5 py-4">
      {documentos.length === 0 && fondo.rendido === 0 ? (
        <p className="py-3 text-sm text-ink-soft">Todavía no se rinde nada de esta caja chica.</p>
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full min-w-[52rem] text-sm">
            <thead>
              <tr className="text-left text-xs font-semibold uppercase tracking-wide text-ink-soft">
                <th className="py-2 pr-3">Fecha</th>
                {varias && <th className="py-2 pr-3">Rendición</th>}
                <th className="py-2 pr-3">Comercio</th>
                <th className="py-2 pr-3">Documento</th>
                <th className="py-2 pr-3">Detalle</th>
                <th className="py-2 pr-3">Centro de costo</th>
                <th className="py-2 pr-3">Categoría</th>
                <th className="py-2 text-right">Monto</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-mist">
              {documentos.map((d) => (
                <tr key={d.clave} className="align-top text-ink">
                  <td className="whitespace-nowrap py-2 pr-3">{formatearFecha(d.fecha)}</td>
                  {varias && <td className="whitespace-nowrap py-2 pr-3 text-ink-soft">{d.rendicion}</td>}
                  <td className="py-2 pr-3">{d.comercio || "—"}</td>
                  <td className="py-2 pr-3">{TIPOS[d.tipo_documento] ?? "Otro"}{d.documento ? ` ${d.documento}` : ""}</td>
                  <td className="py-2 pr-3">
                    {d.detalle}
                    {d.observaciones && <span className="block text-xs text-ink-soft">{d.observaciones}</span>}
                  </td>
                  <td className="py-2 pr-3">{nombreCentro(d.centro)}</td>
                  <td className="py-2 pr-3">{categorias.get(d.categoria) ?? (d.categoria || <span className="text-ink-soft">Sin categoría</span>)}</td>
                  <td className="whitespace-nowrap py-2 text-right tabular-nums">{formatearPesos(d.monto)}</td>
                </tr>
              ))}
              {entregadasDesde.map((h) => (
                <tr key={h.id} className="text-ink">
                  <td className="whitespace-nowrap py-2 pr-3">{h.entregadoEn ? formatearFecha(h.entregadoEn) : "—"}</td>
                  <td className="py-2 pr-3" colSpan={columnas - 1}>Entregado a la caja chica de {h.personaNombre} ({h.id})</td>
                  <td className="whitespace-nowrap py-2 text-right tabular-nums">{formatearPesos(h.monto)}</td>
                </tr>
              ))}
              {anteriores !== 0 && (
                <tr className="text-ink-soft">
                  <td className="py-2 pr-3" colSpan={columnas}>Otros gastos cargados a esta caja chica, fuera de sus rendiciones</td>
                  <td className="whitespace-nowrap py-2 text-right tabular-nums">{formatearPesos(anteriores)}</td>
                </tr>
              )}
            </tbody>
            <tfoot className="border-t border-mist-deep text-ink">
              <tr className="font-semibold">
                <td className="pt-2 pr-3" colSpan={columnas}>Total rendido</td>
                <td className="whitespace-nowrap pt-2 text-right tabular-nums">{formatearPesos(fondo.rendido)}</td>
              </tr>
              <tr className={fondo.saldo < 0 ? "font-semibold text-peligro" : "text-ink-soft"}>
                <td className="pt-1 pr-3" colSpan={columnas}>
                  {fondo.saldo < 0 ? "Por reembolsarle" : "Falta rendir"} (de {formatearPesos(fondo.monto)}
                  {fondo.reembolsado ? ` más ${formatearPesos(fondo.reembolsado)} reembolsados` : ""})
                </td>
                <td className="whitespace-nowrap pt-1 text-right tabular-nums">{formatearPesos(Math.abs(fondo.saldo))}</td>
              </tr>
            </tfoot>
          </table>
        </div>
      )}
      {ordenadas.length > 0 && (
        <ul className="mt-3 space-y-2 border-t border-mist pt-3">
          {ordenadas.map((r) => (
            <li key={r.id} className="flex flex-wrap items-center gap-2 text-xs text-ink-soft">
              <span className="mr-auto">
                Rendición {r.id} · {r.documentos.length} documento{r.documentos.length === 1 ? "" : "s"} · {formatearPesos(r.total)}
                {r.reembolsoEntregado > 0 ? " · reembolso pagado" : ""}
                {r.observaciones ? ` · ${r.observaciones}` : ""}
              </span>
              <Boton tamano="chico" variante="secundario" onClick={() => alAbrir(r)}>{puedeEditar ? "Editar" : "Ver"}</Boton>
              {puedeEditar && r.reembolsoEntregado === 0 && (
                <Boton tamano="chico" variante="secundario" onClick={() => alEliminar(r)}>Eliminar</Boton>
              )}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
