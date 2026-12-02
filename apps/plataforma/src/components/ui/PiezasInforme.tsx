"use client";

import { LogoMark } from "../Logo";
import { FirmaTeoLabs } from "../FirmaTeoLabs";
import { direccionCompleta } from "@/lib/empresa";
import { useEmpresa } from "@/lib/empresa-cliente";

/**
 * Las piezas comunes de los informes de Egresos (Compras y Servicios,
 * Personal): la hoja, su encabezado con la marca, las firmas y el pie. Cada
 * informe pone lo suyo en el medio. Se imprimen con `ui/Impresion`.
 */

export function HojaInforme({
  titulo,
  unidad,
  periodo,
  origen,
  children,
  emitidoPor,
}: {
  /** "COMPRAS Y SERVICIOS", "PERSONAL". */
  titulo: string;
  unidad: string;
  periodo: string;
  /** De qué pantalla sale, para el pie: "Compras y Servicios". */
  origen: string;
  emitidoPor: string;
  children: React.ReactNode;
}) {
  const datos = useEmpresa();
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
          <h1 className="font-display text-2xl font-semibold">{titulo}</h1>
          <p className="mt-1 text-sm font-semibold">{unidad}</p>
          <p className="text-sm text-ink-soft">{periodo}</p>
        </div>
      </header>

      {children}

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
        {datos.razonSocial} · {direccionCompleta(datos)} · Documento generado por la Plataforma Valar desde {origen}.
      </p>
      <div className="mt-8 flex justify-center border-t border-mist pt-3">
        <FirmaTeoLabs />
      </div>
    </article>
  );
}

export function TituloInforme({ children }: { children: React.ReactNode }) {
  return (
    <h2 className="border-b border-mist-deep pb-1 text-[11px] font-semibold uppercase tracking-[0.12em] text-ink-soft">{children}</h2>
  );
}

export function CifraInforme({ etiqueta, valor, nota }: { etiqueta: string; valor: string; nota?: string }) {
  return (
    <div>
      <p className="text-[10px] font-semibold uppercase tracking-[0.12em] text-ink-soft">{etiqueta}</p>
      <p className="mt-1 font-display text-lg font-semibold tabular-nums">{valor}</p>
      {nota && <p className="mt-0.5 text-[10px] text-ink-soft">{nota}</p>}
    </div>
  );
}

/** "Emitido el 02 dic 2026": la fecha de hoy. */
export const hoyIso = () => new Date().toISOString().slice(0, 10);

/** Un porcentaje a la chilena: "61,3%". */
export const porcentajeDe = (parte: number, total: number) =>
  total > 0 ? `${((parte / total) * 100).toLocaleString("es-CL", { minimumFractionDigits: 1, maximumFractionDigits: 1 })}%` : "—";
