"use client";

import { Fragment, useState } from "react";
import { Panel } from "../ui/Vista";
import { CifrasUnidad } from "./CifrasUnidad";
import { useSumarActivos } from "./SumarActivos";
import { formatearMonto, formatearPesos } from "@/lib/formato";
import { resultadoDe, textoUtilidadPct, tituloUtilidad, tonoUtilidad, utilidadDe, type FilaCifras, type Resultado, type Unidad } from "@/lib/cifras";

/**
 * Una fila por contrato (o por anexo) con las mismas cifras de arriba. Al tocar
 * la fila se abre su detalle. Contratos y anexos van en tablas separadas: un
 * anexo es un contrato más y sus cifras no se suman a las del contrato.
 */
export function TablaUnidades({
  titulo,
  nota,
  unidades,
  filas,
  mes,
}: {
  titulo: string;
  nota: string;
  unidades: Unidad[];
  filas: FilaCifras[];
  mes: string | null;
}) {
  const [abierta, setAbierta] = useState<string | null>(null);
  const [conActivos] = useSumarActivos();
  const total = resultadoDe(unidades, filas, mes);

  return (
    <div className="mb-6">
      <Panel titulo={titulo} nota={nota}>
        <div className="overflow-x-auto">
          <table className="w-full min-w-[62rem] text-sm">
            <thead>
              <tr className="border-b border-mist text-right text-xs font-semibold text-ink-soft">
                <th className="py-3 pl-6 pr-3 text-left lg:pl-8">Nombre</th>
                <th className="px-3 py-3">Venta vigente</th>
                <th className="px-3 py-3">Cobrado{mes && " del mes"}</th>
                <th className="px-3 py-3">Por cobrar</th>
                <th className="px-3 py-3">Consumo{mes && " del mes"}</th>
                <th className="px-3 py-3">Pagado{mes && " del mes"}</th>
                <th className="px-3 py-3">Por pagar</th>
                {mes && <th className="px-3 py-3">Margen del mes</th>}
                <th className="py-3 pl-3 pr-6 lg:pr-8" title={`Venta vigente menos lo gastado hasta hoy${conActivos ? ", más los activos a valor de compra" : ""}`}>
                  {tituloUtilidad(unidades.every((u) => u.cerrado))}
                  {conActivos && <span className="block font-normal">con activos</span>}
                </th>
              </tr>
            </thead>
            <tbody>
              {unidades.map((u) => {
                const r = resultadoDe([u], filas, mes);
                const estaAbierta = abierta === u.id;
                return (
                  <Fragment key={u.id}>
                    <tr
                      className={`border-b border-mist text-right tabular-nums transition-colors hover:bg-mist/30 ${estaAbierta ? "bg-mist/30" : ""}`}
                    >
                      <th scope="row" className="py-3 pl-6 pr-3 text-left lg:pl-8">
                        <button
                          type="button"
                          onClick={() => setAbierta(estaAbierta ? null : u.id)}
                          aria-expanded={estaAbierta}
                          className="flex items-center gap-2 text-left font-semibold text-ink hover:text-cyan-deep"
                        >
                          <svg
                            width="14"
                            height="14"
                            viewBox="0 0 24 24"
                            fill="none"
                            stroke="currentColor"
                            strokeWidth="2.2"
                            aria-hidden="true"
                            className={`shrink-0 transition-transform ${estaAbierta ? "rotate-90" : ""}`}
                          >
                            <path d="m9 6 6 6-6 6" strokeLinecap="round" strokeLinejoin="round" />
                          </svg>
                          <span>
                            {u.nombre}
                            <span className="block text-xs font-normal text-ink-soft">
                              {u.anexoId ? `Anexo de ${u.contrato}` : u.contratoId}
                              {u.cerrado && " · cerrado"}
                            </span>
                          </span>
                        </button>
                      </th>
                      <Celdas r={r} conMargen={mes !== null} aLaFecha={mes ? resultadoDe([u], filas) : r} conActivos={conActivos} cerrado={u.cerrado} />
                    </tr>
                    {estaAbierta && (
                      <tr className="border-b border-mist">
                        <td colSpan={mes ? 9 : 8} className="bg-mist/20 px-6 py-5 lg:px-8">
                          {/* El detalle es siempre a la fecha: es la ficha del contrato, no la del mes. */}
                          {mes && (
                            <p className="mb-4 text-xs text-ink-soft">
                              Este detalle es a la fecha, con todos los meses.
                            </p>
                          )}
                          <CifrasUnidad u={u} r={resultadoDe([u], filas)} />
                        </td>
                      </tr>
                    )}
                  </Fragment>
                );
              })}
            </tbody>
            {unidades.length > 1 && (
              <tfoot>
                <tr className="text-right font-semibold tabular-nums">
                  <th scope="row" className="py-3 pl-6 pr-3 text-left text-ink lg:pl-8">
                    Total
                  </th>
                  <Celdas r={total} conMargen={mes !== null} aLaFecha={mes ? resultadoDe(unidades, filas) : total} conActivos={conActivos} cerrado={unidades.every((u) => u.cerrado)} />
                </tr>
              </tfoot>
            )}
          </table>
        </div>
      </Panel>
    </div>
  );
}

/** La utilidad es siempre de todos los meses, aunque se mire uno: los activos no son de ningún mes. */
function Celdas({ r, conMargen, aLaFecha, conActivos, cerrado }: { r: Resultado; conMargen: boolean; aLaFecha: Resultado; conActivos: boolean; cerrado: boolean }) {
  const utilidad = utilidadDe(aLaFecha, conActivos);
  const pct = textoUtilidadPct(aLaFecha, utilidad, cerrado);
  const celda = (n: number | null, clase = "text-ink", aparte: string | null = null) => (
    <td
      className={`whitespace-nowrap px-3 py-3 last:pr-6 lg:last:pr-8 ${clase}`}
      title={n === null ? "Sin monto total" : formatearPesos(n)}
    >
      {n === null ? "—" : formatearMonto(n)}
      {aparte && <span className="block text-xs font-normal">{aparte}</span>}
    </td>
  );
  return (
    <>
      {celda(r.ventaVigente)}
      {celda(r.cobrado)}
      {celda(r.porCobrar, r.porCobrar !== null && r.porCobrar < 0 ? "text-alerta" : "text-ink")}
      {celda(r.consumo)}
      {celda(r.pagado)}
      {celda(r.porPagarTotal)}
      {conMargen && celda(r.margen, r.margen < 0 ? "text-peligro" : "text-ink")}
      {celda(utilidad, `font-semibold ${tonoUtilidad(utilidad)}`, pct)}
    </>
  );
}
