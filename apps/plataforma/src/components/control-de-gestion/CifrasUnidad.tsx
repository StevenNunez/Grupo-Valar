"use client";

import { formatearFecha, formatearPesos } from "@/lib/formato";
import { VerGasto } from "./VerGasto";
import {
  partesDelConsumo,
  textoPlazo,
  quedaDe,
  tituloUtilidad,
  utilidadDe,
  type Resultado,
  type Unidad,
} from "@/lib/cifras";

/**
 * El detalle de un contrato o de un anexo: su plazo, de qué se compone su
 * venta vigente, qué se cobró y qué se gastó. Lo usan el Dashboard y Contratos
 * para que un mismo contrato se lea igual en las dos partes.
 */
export function CifrasUnidad({ u, r }: { u: Unidad; r: Resultado }) {
  const pesos = (n: number | null) => (n === null ? "Sin monto total" : formatearPesos(n));
  const activos = r.activosCapitalizados;
  return (
    <div className="grid gap-x-8 gap-y-6 text-sm grid-cols-[repeat(auto-fit,minmax(min(15rem,100%),1fr))]">
      <Bloque titulo="Lo vendido">
        <Linea etiqueta="Monto base">{pesos(u.base)}</Linea>
        <Linea
          etiqueta={
            u.cuantosAdicionales > 0 ? `Adicionales (${u.cuantosAdicionales})` : "Adicionales"
          }
        >
          {formatearPesos(u.adicionales)}
        </Linea>
        <Linea etiqueta="Venta vigente" fuerte>
          {pesos(u.ventaVigente)}
        </Linea>
        <Linea etiqueta="Cobrado (EP presentados)">{formatearPesos(r.cobrado)}</Linea>
        <Linea etiqueta="De eso, pagó el mandante" suave>
          {formatearPesos(r.pagadoMandante)}
        </Linea>
        <Linea etiqueta="Por cobrar" fuerte>
          {r.porCobrar === null ? "—" : formatearPesos(r.porCobrar)}
        </Linea>
        {r.porCobrar !== null && r.porCobrar < 0 && (
          <p className="pt-1 text-xs text-alerta">
            Se cobró más que la venta vigente: falta registrar un adicional.
          </p>
        )}
      </Bloque>

      <Bloque titulo="Lo gastado">
        {partesDelConsumo.map((p) => (
          <Linea key={p.id} etiqueta={p.titulo}>
            {r[p.id] === 0 ? formatearPesos(0) : <VerGasto unidadId={u.id} parte={p.id}>{formatearPesos(r[p.id])}</VerGasto>}
          </Linea>
        ))}
        {r.finiquitos > 0 && (
          <Linea
            etiqueta={`Incluye finiquitos${r.finiquitosProyectados > 0 ? ` (${formatearPesos(r.finiquitosProyectados)} proyectados)` : ""}`}
            suave
          >
            {formatearPesos(r.finiquitos)}
          </Linea>
        )}
        <Linea etiqueta="Consumo" fuerte>
          {formatearPesos(r.consumo)}
        </Linea>
        <Linea etiqueta="Pagado">{formatearPesos(r.pagado)}</Linea>
        <Linea etiqueta="Por pagar">{formatearPesos(r.porPagar)}</Linea>
        {r.reembolsable > 0 && (
          <Linea etiqueta="Reembolsable, aparte" suave>
            {formatearPesos(r.reembolsable)}
          </Linea>
        )}
      </Bloque>

      <Bloque titulo="Plazo y resultado">
        <Linea etiqueta="Inicio">{u.inicio ? formatearFecha(u.inicio) : "—"}</Linea>
        <Linea etiqueta="Término">{u.termino ? formatearFecha(u.termino) : "—"}</Linea>
        <Linea etiqueta="Días">{textoPlazo(u)}</Linea>
        <Linea etiqueta="Cobrado menos consumo, hoy" suave>
          {formatearPesos(r.margen)}
        </Linea>
        <Linea etiqueta={tituloUtilidad(u.cerrado)} fuerte>
          <span className={quedaDe(r) < 0 ? "text-peligro" : undefined}>
            {formatearPesos(quedaDe(r))}
          </span>
        </Linea>
        <Linea etiqueta="Activos a valor de compra, aparte" suave>
          {formatearPesos(activos.valor)}
        </Linea>
        {activos.sinValor > 0 && (
          <p className="pt-1 text-xs text-alerta">
            {activos.sinValor} de {activos.cantidad} activos sin valor cargado: no suman.
          </p>
        )}
        {activos.valor > 0 && (
          <Linea etiqueta="Sumando los activos" suave>
            {formatearPesos(utilidadDe(r, true))}
          </Linea>
        )}
      </Bloque>
    </div>
  );
}

function Bloque({ titulo, children }: { titulo: string; children: React.ReactNode }) {
  return (
    <div className="min-w-0">
      <h4 className="mb-2 text-xs font-semibold uppercase tracking-[0.14em] text-ink-soft">
        {titulo}
      </h4>
      <dl className="divide-y divide-mist">{children}</dl>
    </div>
  );
}

function Linea({
  etiqueta,
  fuerte = false,
  suave = false,
  children,
}: {
  etiqueta: string;
  fuerte?: boolean;
  suave?: boolean;
  children: React.ReactNode;
}) {
  return (
    <div
      className={`flex items-baseline justify-between gap-4 py-1.5 ${suave ? "text-xs text-ink-soft" : ""}`}
    >
      <dt className={fuerte ? "font-semibold text-ink" : "text-ink-soft"}>{etiqueta}</dt>
      <dd
        className={`text-right tabular-nums ${fuerte ? "font-semibold text-ink" : suave ? "" : "text-ink"}`}
      >
        {children}
      </dd>
    </div>
  );
}
