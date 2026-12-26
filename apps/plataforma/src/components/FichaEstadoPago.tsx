"use client";

import { useState } from "react";
import { Chip, type Tono } from "./ui/Chip";
import { Confirmacion, useBorrado } from "./ui/Formulario";
import { RespaldosDeFicha } from "./ui/RespaldosDeFicha";
import { camposDe, mostrarValor, type CampoContrato } from "@/lib/campos";
import { mensajeParaPersona } from "@/lib/errores";
import { formatearFecha, formatearPesos, formatearUf, mesLargo } from "@/lib/formato";
import {
  marcarEpPagado,
  nombreEdp,
  nombreSituacion,
  situacionEp,
  volverEpPendiente,
  type Ciclo,
  type SituacionEp,
} from "@/lib/ingresos";
import { usePuede } from "@/lib/sesion";

/**
 * Un estado de pago en una ficha que se abre: sus montos, sus respaldos y el
 * botón para marcarlo pagado con la fecha en que pagó el mandante.
 *
 * Al presentarlo ya cuenta como cobrado; lo único que cambia después es si el
 * mandante pagó. No se pide su orden ni la factura.
 */

const tonos: Record<SituacionEp, Tono> = {
  pendiente: "aviso",
  pagado: "bueno",
  rechazado: "neutro",
};

const hoy = () => new Date().toLocaleDateString("sv-SE");

export function FichaEstadoPago({
  ep,
  campos,
  abierta,
  alAbrir,
  alCambiar,
  alEditar,
  alVerAdjuntos,
  alImprimir,
}: {
  ep: Ciclo;
  campos: CampoContrato[];
  abierta: boolean;
  alAbrir: () => void;
  alCambiar: () => void;
  alEditar: () => void;
  alVerAdjuntos: () => void;
  alImprimir: () => void;
}) {
  const situacion = situacionEp(ep);
  return (
    <li className="overflow-hidden rounded-2xl border border-mist-deep bg-white">
      <button
        type="button"
        onClick={alAbrir}
        aria-expanded={abierta}
        className="flex w-full items-center gap-4 px-5 py-4 text-left transition-colors hover:bg-mist/30"
      >
        <svg
          width="18"
          height="18"
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          strokeWidth="2"
          aria-hidden="true"
          className={`shrink-0 text-ink-soft transition-transform ${abierta ? "rotate-90" : ""}`}
        >
          <path d="m9 6 6 6-6 6" strokeLinecap="round" strokeLinejoin="round" />
        </svg>
        <span className="min-w-0 flex-1">
          <span className="block text-sm font-semibold text-ink">
            {nombreEdp(ep.numero, ep.tipoEdp)} · {mesLargo(ep.periodo)}
          </span>
          <span className="mt-0.5 block text-xs text-ink-soft">
            {ep.fechaPago
              ? `Pagado el ${formatearFecha(ep.fechaPago)}`
              : `Presentado el ${formatearFecha(ep.fechaPresentacion)}`}
            <span className="sm:hidden"> · {formatearPesos(ep.montoNeto)}</span>
          </span>
        </span>
        <span className="hidden shrink-0 text-right sm:block">
          <span className="block text-sm font-semibold tabular-nums text-ink">
            {formatearPesos(ep.montoNeto)}
          </span>
          {ep.montoUf !== null && (
            <span className="block text-xs tabular-nums text-ink-soft">{formatearUf(ep.montoUf)} UF</span>
          )}
        </span>
        <Chip tono={tonos[situacion]}>{nombreSituacion[situacion]}</Chip>
      </button>

      {abierta && (
        <Detalle
          ep={ep}
          campos={campos}
          alCambiar={alCambiar}
          alEditar={alEditar}
          alVerAdjuntos={alVerAdjuntos}
          alImprimir={alImprimir}
        />
      )}
    </li>
  );
}

function Detalle({
  ep,
  campos,
  alCambiar,
  alEditar,
  alVerAdjuntos,
  alImprimir,
}: {
  ep: Ciclo;
  campos: CampoContrato[];
  alCambiar: () => void;
  alEditar: () => void;
  alVerAdjuntos: () => void;
  alImprimir: () => void;
}) {
  const puedeCargar = usePuede("gestion.editar");
  const situacion = situacionEp(ep);
  const propios = camposDe(campos, ep.contratoId, "estado_pago");
  const [pagando, setPagando] = useState(false);
  const [fecha, setFecha] = useState(hoy());
  const [guardando, setGuardando] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const borrado = useBorrado("estados_pago", ep.id, alCambiar);

  async function guardar(accion: () => Promise<unknown>) {
    setError(null);
    setGuardando(true);
    try {
      await accion();
      setPagando(false);
      alCambiar();
    } catch (e) {
      setError(mensajeParaPersona(e, "FichaEstadoPago"));
    } finally {
      setGuardando(false);
    }
  }

  return (
    <div className="border-t border-mist bg-mist/20 px-5 py-5">
      <dl className="grid gap-x-8 gap-y-1.5 text-sm sm:grid-cols-2">
        <Linea etiqueta="Monto neto">{formatearPesos(ep.montoNeto)}</Linea>
        <Linea etiqueta="Presentado">{formatearFecha(ep.fechaPresentacion)}</Linea>
        <Linea etiqueta="Retención">{formatearPesos(ep.retenciones)}</Linea>
        {/* Lo aprobado queda solo como dato: no cambia ninguna cifra. */}
        {ep.fechaAprobacion && (
          <Linea etiqueta="Aprobado por el mandante">{formatearFecha(ep.fechaAprobacion)}</Linea>
        )}
        {ep.montoCobrado > 0 && (
          <Linea etiqueta="Pagó el mandante">{formatearPesos(ep.montoCobrado)}</Linea>
        )}
        {situacion === "pagado" && (
          <Linea etiqueta="Fecha de pago">
            {ep.fechaPago ? formatearFecha(ep.fechaPago) : "Sin registrar"}
          </Linea>
        )}
        {propios.map((c) => (
          <Linea key={c.id} etiqueta={c.etiqueta}>
            {mostrarValor(c, ep.datos[c.clave])}
          </Linea>
        ))}
      </dl>

      <RespaldosDeFicha tabla="estados_pago" registroId={ep.id} />

      {error && (
        <p
          role="alert"
          className="mt-3 rounded-lg bg-peligro-suave px-3 py-2 text-xs font-medium text-peligro"
        >
          {error}
        </p>
      )}

      {pagando && (
        <form
          onSubmit={(e) => {
            e.preventDefault();
            void guardar(() => marcarEpPagado(ep, fecha));
          }}
          className="mt-4 flex flex-wrap items-end gap-3 rounded-xl border border-mist-deep bg-white p-4"
        >
          <label className="text-sm text-ink">
            <span className="mb-1 block text-xs font-semibold text-ink-soft">
              ¿Cuándo pagó el mandante?
            </span>
            <input
              type="date"
              required
              autoFocus
              value={fecha}
              onChange={(e) => setFecha(e.target.value)}
              className="min-h-11 rounded-xl border border-mist-deep bg-white px-3 py-2 text-ink outline-none focus:border-cyan"
            />
          </label>
          <Boton type="submit" destacado disabled={guardando}>
            {guardando ? "Guardando…" : "Confirmar pago"}
          </Boton>
          <Boton onClick={() => setPagando(false)} disabled={guardando}>
            Cancelar
          </Boton>
        </form>
      )}

      <div className="mt-4 flex flex-wrap gap-2">
        {puedeCargar && situacion === "pendiente" && !pagando && (
          <Boton destacado onClick={() => setPagando(true)}>
            Marcar como pagado
          </Boton>
        )}
        {puedeCargar && situacion === "pagado" && (
          <Boton
            onClick={() => void guardar(() => volverEpPendiente(ep, ep.facturaId !== null))}
            disabled={guardando}
          >
            {guardando ? "Guardando…" : "Volver a pendiente"}
          </Boton>
        )}
        <Boton onClick={alImprimir}>Ver y descargar</Boton>
        {puedeCargar && <Boton onClick={alEditar}>Editar</Boton>}
        <Boton onClick={alVerAdjuntos}>Adjuntar respaldo</Boton>
        {puedeCargar && <Boton onClick={borrado.abrir}>Eliminar</Boton>}
      </div>

      <Confirmacion
        abierto={borrado.confirmando}
        titulo="Eliminar estado de pago"
        detalle={`Se va a eliminar ${ep.id}. Deja de contar en lo cobrado del contrato.`}
        error={borrado.error}
        procesando={borrado.borrando}
        alCancelar={borrado.cerrar}
        alConfirmar={borrado.confirmar}
      />
    </div>
  );
}

function Linea({ etiqueta, children }: { etiqueta: string; children: React.ReactNode }) {
  return (
    <div className="flex justify-between gap-4 border-b border-mist py-1">
      <dt className="text-ink-soft">{etiqueta}</dt>
      <dd className="text-right font-semibold tabular-nums text-ink">{children}</dd>
    </div>
  );
}

function Boton({
  onClick,
  type = "button",
  destacado = false,
  disabled = false,
  children,
}: {
  onClick?: () => void;
  type?: "button" | "submit";
  destacado?: boolean;
  disabled?: boolean;
  children: React.ReactNode;
}) {
  return (
    <button
      type={type}
      onClick={onClick}
      disabled={disabled}
      className={`min-h-10 rounded-full px-4 py-2 text-xs font-semibold transition-colors disabled:opacity-50 ${
        destacado
          ? "bg-cyan-deep text-white hover:bg-cyan-hondo"
          : "border border-mist-deep bg-white text-ink-soft hover:border-ink hover:text-ink"
      }`}
    >
      {children}
    </button>
  );
}
