"use client";

import { LogoMark } from "./Logo";
import { FirmaTeoLabs } from "./FirmaTeoLabs";
import { direccionCompleta } from "@/lib/empresa";
import { useEmpresa } from "@/lib/empresa-cliente";
import { formatearFecha, formatearPesos, mesLargo } from "@/lib/formato";

/**
 * El informe de Compras y Servicios, listo para imprimir o guardar como PDF.
 *
 * Responde la pregunta de siempre —"¿cuánto gastamos con terceros en Carpas, y
 * en qué?"— con los filtros que estén puestos en pantalla: contrato o anexo,
 * período, estatus y búsqueda. Lo que se ve es lo que sale, y el encabezado lo
 * dice. Lo anulado no entra.
 *
 * Mismo camino que el informe del Dashboard: la impresión del navegador hace el
 * PDF ("Guardar como PDF") y `@media print` deja solo la hoja.
 */

/** Una fila del informe, ya calculada por la vista (estado y saldo salen de la misma lógica que la lista). */
export type FilaInforme = {
  id: string;
  documento: string | null;
  origen: string;
  fecha: string;
  periodo: string;
  proveedor: string;
  unidad: string;
  categoria: string;
  detalle: string;
  estado: string;
  neto: number;
  iva: number;
  total: number;
  pagado: number;
  porPagar: number;
};

export function InformeEgresosImprimible({
  filas,
  unidad,
  periodo,
  filtros,
  anuladas,
  emitidoPor,
}: {
  filas: FilaInforme[];
  /** "Carpas · anexo del contrato 9500013862 Misceláneos" o "Todos los contratos". */
  unidad: string;
  periodo: string;
  /** Filtros extra puestos (estatus, búsqueda), o nulo. */
  filtros: string | null;
  anuladas: number;
  emitidoPor: string;
}) {
  const datos = useEmpresa();
  const suma = (ls: FilaInforme[], k: "neto" | "iva" | "total" | "pagado" | "porPagar") => ls.reduce((t, f) => t + f[k], 0);
  const neto = suma(filas, "neto");
  const porcentaje = (n: number) => (neto > 0 ? `${((n / neto) * 100).toLocaleString("es-CL", { minimumFractionDigits: 1, maximumFractionDigits: 1 })}%` : "—");

  const agrupar = (clave: (f: FilaInforme) => string) => {
    const m = new Map<string, FilaInforme[]>();
    for (const f of filas) m.set(clave(f), [...(m.get(clave(f)) ?? []), f]);
    return [...m.entries()].map(([nombre, ls]) => ({ nombre, ls }));
  };
  const porOrigen = agrupar((f) => f.origen).sort((a, b) => suma(b.ls, "neto") - suma(a.ls, "neto"));
  const porCategoria = agrupar((f) => f.categoria || "Sin categoría").sort((a, b) => suma(b.ls, "neto") - suma(a.ls, "neto"));
  const porProveedor = agrupar((f) => f.proveedor || "Sin proveedor").sort((a, b) => suma(b.ls, "neto") - suma(a.ls, "neto"));
  const porMes = agrupar((f) => f.periodo.slice(0, 7)).sort((a, b) => a.nombre.localeCompare(b.nombre));
  const variasUnidades = new Set(filas.map((f) => f.unidad)).size > 1;
  const detalle = [...filas].sort((a, b) => a.periodo.localeCompare(b.periodo) || a.fecha.localeCompare(b.fecha));

  return (
    <article className="hoja mx-auto w-full max-w-[210mm] bg-white p-8 text-ink lg:p-12">
      <header className="flex items-start justify-between gap-8 border-b-2 border-ink pb-5">
        <div className="flex items-center gap-3">
          <LogoMark className="h-9 w-auto text-ink" />
          <div>
            <p className="font-display text-base font-semibold leading-tight tracking-[0.1em]">{datos.razonSocial.toUpperCase()}</p>
            <p className="text-xs text-ink-soft">RUT {datos.rut}</p>
          </div>
        </div>
        <div className="text-right">
          <h1 className="font-display text-2xl font-semibold">COMPRAS Y SERVICIOS</h1>
          <p className="mt-1 text-sm font-semibold">{unidad}</p>
          <p className="text-sm text-ink-soft">{periodo}</p>
        </div>
      </header>

      <p className="mt-4 text-xs text-ink-soft">
        {filas.length} {filas.length === 1 ? "movimiento" : "movimientos"}
        {filtros ? ` · ${filtros}` : ""}
        {anuladas > 0 ? ` · ${anuladas} ${anuladas === 1 ? "anulado no incluido" : "anulados no incluidos"}` : ""} · Una orden de compra
        cuenta desde que se emite · Emitido el {formatearFecha(new Date().toISOString().slice(0, 10))} por {emitidoPor}
      </p>

      <section className="mt-6">
        <Titulo>Resumen</Titulo>
        <div className="mt-3 grid grid-cols-4 gap-4 border-y border-mist-deep py-4">
          <Cifra etiqueta="Gasto neto" valor={formatearPesos(neto)} nota={`IVA ${formatearPesos(suma(filas, "iva"))}`} />
          <Cifra etiqueta="Total con IVA" valor={formatearPesos(suma(filas, "total"))} />
          <Cifra etiqueta="Pagado" valor={formatearPesos(suma(filas, "pagado"))} nota="Con IVA" />
          <Cifra etiqueta="Por pagar" valor={formatearPesos(suma(filas, "porPagar"))} nota="Con IVA, lo facturado" />
        </div>
      </section>

      <section className="mt-7">
        <Titulo>Por tipo de egreso</Titulo>
        <TablaGrupos grupos={porOrigen} etiqueta="Tipo" suma={suma} porcentaje={porcentaje} />
      </section>

      <section className="mt-7">
        <Titulo>Por categoría</Titulo>
        <TablaGrupos grupos={porCategoria} etiqueta="Categoría" suma={suma} porcentaje={porcentaje} />
      </section>

      <section className="mt-7">
        <Titulo>Por proveedor</Titulo>
        <TablaGrupos grupos={porProveedor} etiqueta="Proveedor" suma={suma} porcentaje={porcentaje} conSaldo />
      </section>

      {porMes.length > 1 && (
        <section className="mt-7">
          <Titulo>Mes a mes</Titulo>
          <TablaGrupos
            grupos={porMes.map((g) => ({ ...g, nombre: mesLargo(`${g.nombre}-01`) }))}
            etiqueta="Mes"
            suma={suma}
            porcentaje={porcentaje}
          />
        </section>
      )}

      {/* Un div y no una section: al imprimir, una section no se parte entre hojas y el detalle saltaría entero a la siguiente. */}
      <div className="mt-7">
        <Titulo>Detalle</Titulo>
        <table className="mt-3 w-full border-collapse text-[11px]">
          <thead>
            <tr className="border-b-2 border-ink text-left text-[9px] font-semibold uppercase tracking-[0.1em]">
              <th className="py-1.5 pr-2">Fecha</th>
              <th className="py-1.5 pr-2">Documento</th>
              <th className="py-1.5 pr-2">Proveedor</th>
              <th className="py-1.5 pr-2">Detalle</th>
              <th className="py-1.5 pr-2">Estado</th>
              <th className="py-1.5 pl-3 text-right">Neto</th>
              <th className="py-1.5 pl-3 text-right">Total</th>
            </tr>
          </thead>
          <tbody>
            {detalle.map((f) => (
              <tr key={`${f.id}|${f.periodo}`} className="border-b border-mist align-top">
                <td className="whitespace-nowrap py-1.5 pr-2">{formatearFecha(f.fecha)}</td>
                <td className="py-1.5 pr-2">
                  <span className="block font-semibold">{f.id}</span>
                  {f.documento && <span className="block text-ink-soft">{f.documento}</span>}
                  <span className="block text-ink-soft">{f.origen}</span>
                </td>
                <td className="py-1.5 pr-2">{f.proveedor}</td>
                <td className="py-1.5 pr-2">
                  <span className="block">{f.detalle}</span>
                  <span className="block text-ink-soft">
                    {f.categoria}
                    {variasUnidades ? ` · ${f.unidad}` : ""}
                  </span>
                </td>
                <td className="py-1.5 pr-2 text-ink-soft">{f.estado}</td>
                <td className="whitespace-nowrap py-1.5 pl-3 text-right tabular-nums">{formatearPesos(f.neto)}</td>
                <td className="whitespace-nowrap py-1.5 pl-3 text-right tabular-nums">{formatearPesos(f.total)}</td>
              </tr>
            ))}
            {/* En el cuerpo y no en un tfoot: el tfoot se repite al pie de cada hoja impresa. */}
            <tr className="border-t-2 border-ink font-semibold">
              <td className="py-2" colSpan={5}>Total</td>
              <td className="whitespace-nowrap py-2 pl-3 text-right tabular-nums">{formatearPesos(neto)}</td>
              <td className="whitespace-nowrap py-2 pl-3 text-right tabular-nums">{formatearPesos(suma(filas, "total"))}</td>
            </tr>
          </tbody>
        </table>
      </div>

      <div className="mt-12 grid grid-cols-2 gap-10 text-center text-xs">
        <div>
          <div className="mx-auto h-12" />
          <p className="border-t border-ink pt-2 font-semibold">{emitidoPor}</p>
          <p className="mt-0.5 text-ink-soft">Elaborado por</p>
        </div>
        <div>
          <div className="mx-auto h-12" />
          <p className="border-t border-ink pt-2 font-semibold">{datos.representante}</p>
          <p className="mt-0.5 text-ink-soft">Revisado por</p>
        </div>
      </div>

      <p className="mt-8 border-t border-mist pt-3 text-center text-[10px] text-ink-soft">
        {datos.razonSocial} · {direccionCompleta(datos)} · Documento generado por la Plataforma Valar desde Compras y Servicios.
      </p>
      <div className="mt-8 flex justify-center border-t border-mist pt-3">
        <FirmaTeoLabs />
      </div>
    </article>
  );
}

function TablaGrupos({
  grupos,
  etiqueta,
  suma,
  porcentaje,
  conSaldo = false,
}: {
  grupos: { nombre: string; ls: FilaInforme[] }[];
  etiqueta: string;
  suma: (ls: FilaInforme[], k: "neto" | "iva" | "total" | "pagado" | "porPagar") => number;
  porcentaje: (n: number) => string;
  conSaldo?: boolean;
}) {
  return (
    <table className="mt-3 w-full border-collapse text-sm">
      <thead>
        <tr className="border-b-2 border-ink text-left text-[10px] font-semibold uppercase tracking-[0.1em]">
          <th className="py-2">{etiqueta}</th>
          <th className="py-2 text-right">Mov.</th>
          <th className="py-2 text-right">Neto</th>
          <th className="py-2 text-right">Total</th>
          {conSaldo && <th className="py-2 text-right">Por pagar</th>}
          <th className="py-2 text-right">% del neto</th>
        </tr>
      </thead>
      <tbody>
        {grupos.map((g) => (
          <tr key={g.nombre} className="border-b border-mist">
            <td className="py-1.5 pr-3">{g.nombre}</td>
            <td className="py-1.5 text-right tabular-nums text-ink-soft">{g.ls.length}</td>
            <td className="py-1.5 text-right tabular-nums">{formatearPesos(suma(g.ls, "neto"))}</td>
            <td className="py-1.5 text-right tabular-nums">{formatearPesos(suma(g.ls, "total"))}</td>
            {conSaldo && (
              <td className="py-1.5 text-right tabular-nums text-ink-soft">
                {suma(g.ls, "porPagar") > 0 ? formatearPesos(suma(g.ls, "porPagar")) : "—"}
              </td>
            )}
            <td className="py-1.5 text-right font-semibold tabular-nums">{porcentaje(suma(g.ls, "neto"))}</td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

function Titulo({ children }: { children: React.ReactNode }) {
  return (
    <h2 className="border-b border-mist-deep pb-1 text-[11px] font-semibold uppercase tracking-[0.12em] text-ink-soft">{children}</h2>
  );
}

function Cifra({ etiqueta, valor, nota }: { etiqueta: string; valor: string; nota?: string }) {
  return (
    <div>
      <p className="text-[10px] font-semibold uppercase tracking-[0.12em] text-ink-soft">{etiqueta}</p>
      <p className="mt-1 font-display text-lg font-semibold tabular-nums">{valor}</p>
      {nota && <p className="mt-0.5 text-[10px] text-ink-soft">{nota}</p>}
    </div>
  );
}
