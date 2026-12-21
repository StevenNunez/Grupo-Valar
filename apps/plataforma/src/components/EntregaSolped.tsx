"use client";

import { useState } from "react";
import {
  confirmarEntrega,
  reclamarEntrega,
  resolverReclamoEntrega,
  type Entrega,
  type LlegadaEntrega,
  type MovimientoEntrega,
} from "@/lib/abastecimiento/entrega";
import { mensajeParaPersona } from "@/lib/errores";
import { formatearFecha, formatearNumero } from "@/lib/formato";
import { useUsuario } from "@/lib/sesion";

/**
 * «¿Te llegó lo que pediste?» (0166): el segundo paso de la recepción.
 *
 * Lo comprado ya llegó a Valar (lo retiró Edinson, lo dejó el proveedor o lo
 * recibió el pañol). Ahora quien lo pidió confirma que se lo entregaron, o
 * avisa que no. La solicitud se cierra recién con su confirmación.
 *
 * Quien no es el solicitante ve en qué va y, si puede, resuelve los reclamos.
 * Soporte y el administrador general pueden además abrir «Ver como lo ve…»:
 * el mismo recuadro, con los formularios para mirarlos pero sin guardar nada
 * (confirmar es solo de quien pidió, y la base lo exige igual).
 */

type Modo = "nada" | "parte" | "no";

const boton =
  "rounded-full px-4 py-2 text-sm font-semibold transition-colors disabled:cursor-not-allowed disabled:opacity-60";
const primario = `${boton} bg-cyan-deep text-white hover:bg-cyan-hondo`;
const secundario = `${boton} border border-mist-deep text-ink-soft hover:border-ink hover:text-ink`;
const campo =
  "w-full rounded-lg border border-mist-deep bg-white px-3 py-2 text-sm text-ink outline-none transition-colors focus:border-cyan focus:ring-2 focus:ring-cyan/20";

/** «lo recibió Edinson Lerma el 15-12», dicho como lo diría una persona. */
export function quienLoRecibio(l: LlegadaEntrega) {
  const cuando = `el ${formatearFecha(l.fecha)}`;
  if (l.origen === "pagnol") return `lo recibió el pañol ${cuando}`;
  if (l.origen === "factura") return `${l.porConfirmar ? "quedó recibido según la factura" : "llegó según la factura"} ${cuando}`;
  return l.recibidoPor?.trim() ? `lo recibió ${l.recibidoPor.trim()} ${cuando}` : `llegó ${cuando}`;
}

export function EntregaSolped({
  solpedId,
  solicitanteNombre,
  entrega,
  alCambiar,
}: {
  solpedId: string;
  solicitanteNombre: string;
  entrega: Entrega;
  alCambiar: () => void;
}) {
  const [modo, setModo] = useState<Modo>("nada");
  const [cantidades, setCantidades] = useState<Record<string, string>>({});
  const [texto, setTexto] = useState("");
  const [guardando, setGuardando] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [aviso, setAviso] = useState<string | null>(null);
  const [comoSolicitante, setComoSolicitante] = useState(false);
  const general = useUsuario().general !== null;

  if (!entrega.tieneSolicitante) return null;
  const quien = solicitanteNombre || "quien pidió";
  // Vista previa: soporte mira el recuadro de quien pidió, sin poder confirmar por él.
  const previa = !entrega.esSolicitante && comoSolicitante;

  const pendientes = entrega.items.filter((i) => i.porEntregar > 0);
  const llegadas = entrega.llegadas.slice(0, 3);
  const confirmadas = entrega.movimientos.filter((m) => m.tipo === "entrega");
  const reclamosResueltos = entrega.movimientos.filter((m) => m.tipo === "reclamo" && m.resueltoEn);

  async function ejecutar(accion: () => Promise<void>, listo: string) {
    setGuardando(true);
    setError(null);
    try {
      await accion();
      setModo("nada");
      setTexto("");
      setCantidades({});
      setAviso(listo);
      alCambiar();
    } catch (e) {
      setError(mensajeParaPersona(e, "EntregaSolped"));
    } finally {
      setGuardando(false);
    }
  }

  const lineasParte = pendientes
    .map((i) => ({ item: i.id, cantidad: Number((cantidades[i.id] ?? "").replace(",", ".")) }))
    .filter((l) => Number.isFinite(l.cantidad) && l.cantidad > 0);
  const parteValida =
    lineasParte.length > 0 &&
    lineasParte.every((l) => l.cantidad <= (pendientes.find((i) => i.id === l.item)?.porEntregar ?? 0));

  return (
    <div className="mt-5 flex flex-col gap-4">
      {aviso && (
        <p role="status" className="rounded-lg bg-cyan/10 px-3 py-2 text-sm font-medium text-cyan-deep">
          {aviso}
        </p>
      )}

      {/* Reclamos abiertos: los ve todo el que abre la solicitud */}
      {entrega.reclamosAbiertos.map((r) => (
        <ReclamoAbierto key={r.id} reclamo={r} puedeResolver={entrega.puedeResolver} alResuelto={alCambiar} />
      ))}

      {/* Quien pidió: ¿te llegó? */}
      {(entrega.esSolicitante || previa) && pendientes.length > 0 && (
        <section className="rounded-xl border-2 border-cyan/40 bg-white p-4" aria-labelledby="te-llego">
          {previa && (
            <div className="-mx-4 -mt-4 mb-3 flex flex-wrap items-center justify-between gap-2 rounded-t-[0.6rem] bg-ink px-4 py-2 text-xs text-white">
              <span>
                Vista previa: así le aparece a <strong>{quien}</strong>. Los botones se pueden abrir, pero solo {quien} puede confirmar.
              </span>
              <button type="button" onClick={() => { setComoSolicitante(false); setModo("nada"); }} className="font-semibold underline">
                Cerrar vista previa
              </button>
            </div>
          )}
          <h4 id="te-llego" className="font-display text-base font-semibold text-ink">
            ¿Te llegó lo que pediste?
          </h4>
          {llegadas.length > 0 && (
            <ul className="mt-1.5 flex flex-col gap-0.5 text-sm text-ink-soft">
              {llegadas.map((l, k) => (
                <li key={`${l.ordenId}-${k}`}>
                  <span className="font-semibold text-ink">{l.numero}</span> · {l.proveedor}
                  {l.lineas.length > 0 && ` · ${l.lineas.map((x) => `${formatearNumero(x.cantidad)} ${x.descripcion}`).join(", ")}`}:{" "}
                  {quienLoRecibio(l)}.
                </li>
              ))}
            </ul>
          )}
          <p className="mt-2 text-sm text-ink">Está para entregarte:</p>
          <ul className="mt-1 flex flex-col gap-1 text-sm">
            {pendientes.map((i) => (
              <li key={i.id} className="flex flex-wrap items-center justify-between gap-2 rounded-lg bg-mist/30 px-3 py-2">
                <span className="text-ink">
                  <span className="font-semibold tabular-nums">
                    {formatearNumero(i.porEntregar)} {i.unidad}
                  </span>{" "}
                  {i.descripcion}
                </span>
                {modo === "parte" && (
                  <label className="flex items-center gap-2 text-xs text-ink-soft">
                    Me llegó
                    <input
                      type="number"
                      inputMode="decimal"
                      min={0}
                      max={i.porEntregar}
                      step="any"
                      value={cantidades[i.id] ?? ""}
                      onChange={(e) => setCantidades((c) => ({ ...c, [i.id]: e.target.value }))}
                      aria-label={`Cuánto te llegó de ${i.descripcion}`}
                      className="w-24 rounded-lg border border-mist-deep bg-white px-2 py-1.5 text-right text-sm tabular-nums text-ink outline-none focus:border-cyan focus:ring-2 focus:ring-cyan/20"
                    />
                  </label>
                )}
              </li>
            ))}
          </ul>

          {modo === "nada" && (
            <div className="mt-3 flex flex-wrap gap-2">
              <button
                type="button"
                disabled={guardando || previa}
                title={previa ? `Solo ${quien} puede confirmar` : undefined}
                onClick={() => void ejecutar(() => confirmarEntrega(solpedId, null, ""), "Listo: quedó registrado que te llegó todo.")}
                className={primario}
              >
                {guardando ? "Guardando…" : "Me llegó todo"}
              </button>
              <button type="button" onClick={() => { setError(null); setModo("parte"); }} className={secundario}>
                Me llegó una parte
              </button>
              <button type="button" onClick={() => { setError(null); setModo("no"); }} className={secundario}>
                No me llegó
              </button>
            </div>
          )}

          {modo === "parte" && (
            <div className="mt-3">
              <label htmlFor="obs-entrega" className="block text-xs font-semibold text-ink-soft">
                Comentario (opcional)
              </label>
              <input
                id="obs-entrega"
                value={texto}
                onChange={(e) => setTexto(e.target.value)}
                placeholder="El resto llega la próxima semana"
                className={`mt-1 ${campo}`}
              />
              <div className="mt-3 flex flex-wrap gap-2">
                <button
                  type="button"
                  disabled={guardando || previa || !parteValida}
                  onClick={() => void ejecutar(() => confirmarEntrega(solpedId, lineasParte, texto), "Listo: quedó registrado lo que te llegó.")}
                  className={primario}
                >
                  {guardando ? "Guardando…" : "Confirmar lo que llegó"}
                </button>
                <button type="button" disabled={guardando} onClick={() => setModo("nada")} className={secundario}>
                  Cancelar
                </button>
              </div>
            </div>
          )}

          {modo === "no" && (
            <div className="mt-3">
              <label htmlFor="motivo-no-llego" className="block text-sm font-semibold text-ink">
                ¿Qué no te llegó?
              </label>
              <p className="mt-0.5 text-xs text-ink-soft">Se le avisa a quien lo retiró y a quien hizo la orden de compra.</p>
              <textarea
                id="motivo-no-llego"
                rows={2}
                value={texto}
                onChange={(e) => setTexto(e.target.value)}
                placeholder="No me han entregado los guantes; el resto sí"
                className={`mt-2 ${campo}`}
              />
              <div className="mt-3 flex flex-wrap gap-2">
                <button
                  type="button"
                  disabled={guardando || previa || texto.trim().length < 5}
                  onClick={() => void ejecutar(() => reclamarEntrega(solpedId, texto), "Avisamos que no te llegó. Te contamos cuando se resuelva.")}
                  className={primario}
                >
                  {guardando ? "Enviando…" : "Avisar que no llegó"}
                </button>
                <button type="button" disabled={guardando} onClick={() => setModo("nada")} className={secundario}>
                  Cancelar
                </button>
              </div>
            </div>
          )}

          {error && (
            <p role="alert" className="mt-2 text-sm font-medium text-peligro">
              {error}
            </p>
          )}
        </section>
      )}

      {/* Los demás: qué falta para cerrar */}
      {!entrega.esSolicitante && !previa && pendientes.length > 0 && (
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg bg-alerta-suave px-3 py-2 text-sm text-alerta">
          <p>
            Falta que {quien} confirme que se lo entregaron:{" "}
            {pendientes.map((i) => `${formatearNumero(i.porEntregar)} ${i.unidad} ${i.descripcion}`).join(" · ")}.
          </p>
          {general && (
            <button
              type="button"
              onClick={() => setComoSolicitante(true)}
              className="rounded-full border border-alerta-borde bg-white px-3 py-1 text-xs font-semibold text-alerta hover:border-alerta"
            >
              Ver cómo le aparece a {quien}
            </button>
          )}
        </div>
      )}

      {/* Lo ya confirmado */}
      {(confirmadas.length > 0 || reclamosResueltos.length > 0) && (
        <details className="rounded-lg border border-mist-deep bg-white px-3 py-2 text-sm">
          <summary className="cursor-pointer font-semibold text-ink">
            Entregas confirmadas{reclamosResueltos.length > 0 ? " y reclamos resueltos" : ""}
          </summary>
          <ul className="mt-2 flex flex-col gap-2">
            {[...confirmadas, ...reclamosResueltos].map((m) => (
              <Movimiento key={m.id} m={m} />
            ))}
          </ul>
        </details>
      )}
    </div>
  );
}

function Movimiento({ m }: { m: MovimientoEntrega }) {
  if (m.tipo === "reclamo") {
    return (
      <li className="text-ink-soft">
        <span className="font-semibold text-ink">Reclamo del {formatearFecha(m.fecha)}</span>
        {m.persona ? ` · ${m.persona}` : ""}: {m.observacion}
        <span className="block text-xs">
          Resuelto{m.resueltoPor ? ` por ${m.resueltoPor}` : ""}: {m.resolucion}
        </span>
      </li>
    );
  }
  return (
    <li className="text-ink-soft">
      <span className="font-semibold text-ink">
        {m.origen === "inicial" ? "Recibido antes del 16-12-2026" : `${formatearFecha(m.fecha)} · ${m.persona ?? "Quien pidió"}`}
      </span>
      {m.origen === "inicial" ? " (se dio por entregado)" : " confirmó que le llegó"}:{" "}
      {m.lineas.map((l) => `${formatearNumero(l.cantidad)} ${l.unidad} ${l.descripcion}`).join(" · ")}
      {m.observacion && m.origen !== "inicial" && <span className="block text-xs">«{m.observacion}»</span>}
    </li>
  );
}

function ReclamoAbierto({
  reclamo,
  puedeResolver,
  alResuelto,
}: {
  reclamo: MovimientoEntrega;
  puedeResolver: boolean;
  alResuelto: () => void;
}) {
  const [abierto, setAbierto] = useState(false);
  const [texto, setTexto] = useState("");
  const [guardando, setGuardando] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function resolver() {
    setGuardando(true);
    setError(null);
    try {
      await resolverReclamoEntrega(reclamo.id, texto);
      setAbierto(false);
      alResuelto();
    } catch (e) {
      setError(mensajeParaPersona(e, "EntregaSolped"));
    } finally {
      setGuardando(false);
    }
  }

  return (
    <section className="rounded-xl border border-alerta/40 bg-alerta-suave p-4 text-sm">
      <p className="font-semibold text-alerta">No le llegó lo pedido</p>
      <p className="mt-1 text-ink">
        «{reclamo.observacion}»
        <span className="text-ink-soft">
          {" "}
          · {reclamo.persona ?? "Quien pidió"}, {formatearFecha(reclamo.fecha)}
        </span>
      </p>
      {puedeResolver && !abierto && (
        <button type="button" onClick={() => setAbierto(true)} className={`mt-3 bg-white ${secundario}`}>
          Contar cómo se resolvió
        </button>
      )}
      {abierto && (
        <div className="mt-3">
          <label htmlFor={`resolver-${reclamo.id}`} className="block text-xs font-semibold text-ink-soft">
            ¿Qué pasó? Se le avisa a quien reclamó.
          </label>
          <textarea
            id={`resolver-${reclamo.id}`}
            rows={2}
            value={texto}
            onChange={(e) => setTexto(e.target.value)}
            placeholder="Edinson se los entregó hoy en faena"
            className={`mt-1 ${campo}`}
          />
          {error && (
            <p role="alert" className="mt-2 text-sm font-medium text-peligro">
              {error}
            </p>
          )}
          <div className="mt-2 flex flex-wrap gap-2">
            <button type="button" disabled={guardando || texto.trim().length < 5} onClick={() => void resolver()} className={primario}>
              {guardando ? "Guardando…" : "Marcar resuelto"}
            </button>
            <button type="button" disabled={guardando} onClick={() => setAbierto(false)} className={`bg-white ${secundario}`}>
              Cancelar
            </button>
          </div>
        </div>
      )}
    </section>
  );
}
