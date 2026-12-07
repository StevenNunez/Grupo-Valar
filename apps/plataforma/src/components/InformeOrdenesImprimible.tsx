"use client";

import { CifraInforme as Cifra, HojaInforme, porcentajeDe, TituloInforme as Titulo } from "./ui/PiezasInforme";
import { formatearFecha, formatearPesos } from "@/lib/formato";
import { agruparOrdenes, agruparPorCategoria, type Grupo, type OrdenInforme } from "@/lib/informe-ordenes";

/**
 * El informe de órdenes de compra para imprimir o guardar como PDF: cuántas OC,
 * por cuánto, quién las emitió y en qué contratos y categorías se gastó. Sale
 * con los filtros que estén puestos en pantalla, y el encabezado los dice.
 */
export function InformeOrdenesImprimible({
  ordenes,
  periodo,
  filtros,
  nombreContrato,
  emitidoPor,
}: {
  ordenes: OrdenInforme[];
  periodo: string;
  filtros: string;
  nombreContrato: (id: string) => string;
  emitidoPor: string;
}) {
  const neto = ordenes.reduce((t, o) => t + o.neto, 0);
  const total = ordenes.reduce((t, o) => t + o.total, 0);
  const proveedores = new Set(ordenes.map((o) => o.rutProveedor || o.proveedor)).size;

  return (
    <HojaInforme titulo="ÓRDENES DE COMPRA" unidad={filtros} periodo={periodo} origen="Abastecimiento · Informes" emitidoPor={emitidoPor}>
      <section className="mt-6 grid grid-cols-4 gap-4">
        <Cifra etiqueta="Órdenes" valor={String(ordenes.length)} />
        <Cifra etiqueta="Neto" valor={formatearPesos(neto)} />
        <Cifra etiqueta="Total con IVA" valor={formatearPesos(total)} />
        <Cifra etiqueta="Proveedores" valor={String(proveedores)} />
      </section>

      <TablaGrupos titulo="Por persona que emite" grupos={agruparOrdenes(ordenes, (o) => o.emisor)} neto={neto} />
      <TablaGrupos titulo="Por contrato" grupos={agruparOrdenes(ordenes, (o) => o.contratoId)} neto={neto} nombre={nombreContrato} />
      <TablaGrupos
        titulo="Por categoría"
        grupos={agruparPorCategoria(ordenes)}
        neto={neto}
        nota="Por ítem: una OC con materiales y fletes suma en las dos categorías, y la columna OC dice en cuántas aparece."
      />

      <section className="mt-6">
        <Titulo>Detalle de las órdenes</Titulo>
        <table className="mt-2 w-full text-[10px]">
          <thead>
            <tr className="border-b border-mist-deep text-left text-ink-soft">
              <th className="py-1 pr-2 font-semibold">N.º</th>
              <th className="py-1 pr-2 font-semibold">Fecha</th>
              <th className="py-1 pr-2 font-semibold">Proveedor</th>
              <th className="py-1 pr-2 font-semibold">Contrato</th>
              <th className="py-1 pr-2 font-semibold">Emite</th>
              <th className="py-1 pr-2 text-right font-semibold">Neto</th>
              <th className="py-1 text-right font-semibold">Total</th>
            </tr>
          </thead>
          <tbody>
            {ordenes.map((o) => (
              <tr key={o.id} className="border-b border-mist align-top">
                <td className="py-1 pr-2 font-semibold whitespace-nowrap">{o.numero}</td>
                <td className="py-1 pr-2 whitespace-nowrap">{formatearFecha(o.fecha)}</td>
                <td className="py-1 pr-2">{o.proveedor}</td>
                <td className="py-1 pr-2">{o.contratoId}</td>
                <td className="py-1 pr-2">{o.emisor}</td>
                <td className="py-1 pr-2 text-right tabular-nums">{formatearPesos(o.neto)}</td>
                <td className="py-1 text-right tabular-nums">{formatearPesos(o.total)}</td>
              </tr>
            ))}
          </tbody>
          <tfoot>
            <tr className="font-semibold">
              <td className="pt-2" colSpan={5}>Total</td>
              <td className="pt-2 pr-2 text-right tabular-nums">{formatearPesos(neto)}</td>
              <td className="pt-2 text-right tabular-nums">{formatearPesos(total)}</td>
            </tr>
          </tfoot>
        </table>
      </section>
    </HojaInforme>
  );
}

function TablaGrupos({
  titulo,
  grupos,
  neto,
  nombre,
  nota,
}: {
  titulo: string;
  grupos: Grupo[];
  neto: number;
  nombre?: (clave: string) => string;
  nota?: string;
}) {
  return (
    <section className="mt-6 break-inside-avoid">
      <Titulo>{titulo}</Titulo>
      <table className="mt-2 w-full text-xs">
        <thead>
          <tr className="border-b border-mist-deep text-left text-ink-soft">
            <th className="py-1 pr-2 font-semibold"> </th>
            <th className="py-1 pr-2 text-right font-semibold">OC</th>
            <th className="py-1 pr-2 text-right font-semibold">Neto</th>
            <th className="py-1 pr-2 text-right font-semibold">Total</th>
            <th className="py-1 text-right font-semibold">% del neto</th>
          </tr>
        </thead>
        <tbody>
          {grupos.map((g) => (
            <tr key={g.clave} className="border-b border-mist">
              <td className="py-1 pr-2">{nombre ? nombre(g.clave) : g.clave}</td>
              <td className="py-1 pr-2 text-right tabular-nums">{g.ordenes}</td>
              <td className="py-1 pr-2 text-right tabular-nums">{formatearPesos(g.neto)}</td>
              <td className="py-1 pr-2 text-right tabular-nums">{formatearPesos(g.total)}</td>
              <td className="py-1 text-right tabular-nums">{porcentajeDe(g.neto, neto)}</td>
            </tr>
          ))}
        </tbody>
      </table>
      {nota && <p className="mt-1 text-[10px] text-ink-soft">{nota}</p>}
    </section>
  );
}
