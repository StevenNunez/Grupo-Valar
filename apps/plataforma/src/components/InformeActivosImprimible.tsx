"use client";

import { CifraInforme as Cifra, HojaInforme, TituloInforme as Titulo } from "./ui/PiezasInforme";
import { formatearFecha, formatearPesos } from "@/lib/formato";
import type { FilaInformeActivo } from "@/lib/informe-activos";
import type { Tramo } from "@/lib/depreciacion";

/**
 * Activos a una fecha de corte, para imprimir o guardar como PDF: lo que vale
 * cada activo propio y cuánto se depreció en el período. Sale con los filtros
 * que estén puestos en la pantalla.
 */
export function InformeActivosImprimible({ filas, desde, corte, filtros, tramos, emitidoPor }: {
  filas: FilaInformeActivo[];
  desde: string;
  corte: string;
  filtros: string;
  tramos: Tramo[];
  emitidoPor: string;
}) {
  const propios = filas.filter((f) => f.valorCorte != null);
  const compra = propios.reduce((t, f) => t + (f.valorCompra ?? 0), 0);
  const alCorte = propios.reduce((t, f) => t + (f.valorCorte ?? 0), 0);
  const periodo = propios.reduce((t, f) => t + (f.depreciacionPeriodo ?? 0), 0);
  const pct = (n: number | null) => (n == null ? "—" : `${n.toLocaleString("es-CL", { maximumFractionDigits: 1 })} %`);

  return (
    <HojaInforme titulo="ACTIVOS" unidad={filtros} periodo={`Valor al ${formatearFecha(corte)} · depreciación desde el ${formatearFecha(desde)}`}
      origen="Control de Gestión · Activos" emitidoPor={emitidoPor}>
      <section className="mt-6 grid grid-cols-4 gap-4">
        <Cifra etiqueta="Activos" valor={String(filas.length)} nota={`${propios.length} propios con valor (sin los dados de baja)`} />
        <Cifra etiqueta="Valor de compra" valor={formatearPesos(compra)} nota="Propios, neto" />
        <Cifra etiqueta={`Valor al ${formatearFecha(corte)}`} valor={formatearPesos(alCorte)} />
        <Cifra etiqueta="Depreciación del período" valor={formatearPesos(periodo)} />
      </section>
      <p className="mt-3 text-[10px] text-ink-soft">
        Depreciación interna de gestión (no tributaria): {tramos.map((t) => `${t.porcentaje} % a los ${t.meses} meses`).join(", ")}; después del último tramo el valor queda fijo.
        Lo arrendado, lo del cliente y lo dado de baja o extraviado se listan sin valor: no son patrimonio. Lo que ya estaba antes de junio de 2026 muestra su valor solo como dato y no suma.
      </p>

      <section className="mt-6">
        <Titulo>Detalle</Titulo>
        <table className="mt-2 w-full text-[10px]">
          <thead>
            <tr className="border-b border-mist-deep text-left text-ink-soft">
              <th className="py-1 pr-2 font-semibold">Código</th>
              <th className="py-1 pr-2 font-semibold">Activo</th>
              <th className="py-1 pr-2 font-semibold">Tipo</th>
              <th className="py-1 pr-2 font-semibold">Compra</th>
              <th className="py-1 pr-2 text-right font-semibold">Valor compra</th>
              <th className="py-1 pr-2 text-right font-semibold">Depr. al corte</th>
              <th className="py-1 pr-2 text-right font-semibold">Valor al corte</th>
              <th className="py-1 text-right font-semibold">Depr. período</th>
            </tr>
          </thead>
          <tbody>
            {filas.map((f) => (
              <tr key={f.codigo + f.nombre} className="border-b border-mist">
                <td className="py-1 pr-2 font-mono">{f.codigo}</td>
                <td className="py-1 pr-2">{f.nombre}{f.previo && <span className="text-ink-soft"> · ya estaba, no suma</span>}{f.propiedad !== "propio" && <span className="text-ink-soft"> · {f.propiedad === "arrendado" ? "arrendado" : "del cliente"}</span>}</td>
                <td className="py-1 pr-2">{f.tipo}</td>
                <td className="py-1 pr-2">{f.fecha ? formatearFecha(f.fecha) : "—"}</td>
                <td className="py-1 pr-2 text-right tabular-nums">{f.valorCompra != null ? formatearPesos(f.valorCompra) : "—"}</td>
                <td className="py-1 pr-2 text-right tabular-nums">{pct(f.pctCorte)}</td>
                <td className="py-1 pr-2 text-right tabular-nums">{f.valorCorte != null ? formatearPesos(f.valorCorte) : "—"}</td>
                <td className="py-1 text-right tabular-nums">{f.depreciacionPeriodo != null ? formatearPesos(f.depreciacionPeriodo) : "—"}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </section>
    </HojaInforme>
  );
}
