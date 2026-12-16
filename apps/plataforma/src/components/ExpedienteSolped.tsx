"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { Chip, type Tono } from "./ui/Chip";
import { CicloOrden } from "./CicloOrden";
import { cargarOrdenesPorRecibirDeSolped, type Orden } from "@/lib/ordenes";
import { EntregaSolped, quienLoRecibio } from "./EntregaSolped";
import { cargarEntrega, type Entrega } from "@/lib/abastecimiento/entrega";
import { Dialogo } from "./ui/Formulario";
import { useConsulta } from "@/lib/consulta";
import {
  cargarAprobaciones,
  cargarAvanceDeSolped,
  cargarComparativo,
  cargarExpediente,
  COTIZACIONES_SOLCOT,
  darPorTerminadaSolcot,
  darPorTerminadaSolped,
  nombreEstado,
  nombreEstadoItem,
  nombreEstadoSolped,
  type Aprobacion,
  type AvanceItem,
  type Cotizacion,
  type EstadoSolped,
  type Expediente,
  type Solped,
} from "@/lib/abastecimiento";
import { mensajeParaPersona } from "@/lib/errores";
import { usePuede } from "@/lib/sesion";
import { formatearFecha, formatearNumero, formatearPesos } from "@/lib/formato";

/**
 * El expediente de una solicitud: todo el ciclo en una pantalla.
 *
 * Responde de una mirada lo que hoy obliga a abrir cuatro planillas y un correo:
 * en qué va, qué falta, quién firmó, a quién se le compró, cuánto llegó y qué
 * queda pendiente.
 *
 * Los datos no se calculan acá: salen de `expediente_solped` y
 * `solped_items_avance`, que los deducen de las órdenes y las recepciones. Un
 * contador que alguien tenga que actualizar a mano es un contador que va a estar
 * malo.
 */

type Datos = {
  expediente: Expediente | null;
  items: AvanceItem[];
  cotizaciones: Cotizacion[];
  firmas: Aprobacion[];
};

const tonoItem: Record<string, Tono> = {
  pendiente: "neutro",
  cotizado: "info",
  "comprado-parcial": "aviso",
  comprado: "info",
  recibido: "bueno",
};

/**
 * Qué falta para que la solicitud avance, dicho en una línea. Es lo que tiene
 * que leer quien llega desde un aviso: no en qué estado está, sino qué hacer.
 */
const queFalta: Record<EstadoSolped, string> = {
  borrador: "Falta enviarla a aprobación (botón «Enviar» en la lista de solicitudes).",
  "en-aprobacion": "Falta que la aprueben. Quien puede aprobar la firma desde la lista de solicitudes.",
  aprobada: "Falta cotizar: pide la cotización a uno o más proveedores (botón «Cotizar» en la lista).",
  "en-cotizacion": "Falta la respuesta del proveedor: carga sus precios y elige a quién comprarle (botón «Cotizar»).",
  cotizada: "Falta generar la orden de compra desde la cotización elegida (botón «Cotizar»).",
  "en-compra": "Falta registrar la recepción: en Órdenes de compra, «Registrar recepción» en cada orden cuando llegue a faena o se retire del proveedor. Con todas recibidas, la solicitud se cierra sola.",
  parcial: "Llegó una parte. Falta registrar la recepción del resto en Órdenes de compra, y que quien pidió confirme lo que le entregaron.",
  "por-entregar": "Todo llegó a Valar. Falta que quien pidió confirme que se lo entregaron: con su confirmación, la solicitud se cierra.",
  cerrada: "Terminada: no queda nada por hacer.",
  rechazada: "Fue rechazada: no sigue.",
  anulada: "Fue anulada: no sigue.",
};

/** Lo mismo para una SOLCOT (0132): solo pide precios, no se compra. */
const queFaltaSolcot: Partial<Record<EstadoSolped, string>> = {
  borrador: "Falta mandarla a Abastecimiento (botón «Enviar a Abastecimiento» en la lista). No necesita aprobación.",
  aprobada: `Falta que Abastecimiento pida precios: «Cotizar» → «Pedir cotización» a uno o más proveedores. Con ${COTIZACIONES_SOLCOT} cotizaciones recibidas queda cotizada sola.`,
  "en-cotizacion": `Faltan respuestas de proveedores. Con ${COTIZACIONES_SOLCOT} cotizaciones recibidas queda cotizada sola; si no se consiguen, se da por terminada con el motivo.`,
  cotizada: "Cotizada: ya tiene sus precios. Si se decide comprar, conviértela en SOLPED y va a aprobación con las cotizaciones listas.",
  anulada: "Fue anulada: no sigue.",
};

/** Desde que está aprobada y mientras no termine, una persona puede darla por terminada. */
const SE_PUEDE_TERMINAR: EstadoSolped[] = ["aprobada", "en-cotizacion", "cotizada", "en-compra", "parcial", "por-entregar"];
const SE_PUEDE_TERMINAR_SOLCOT: EstadoSolped[] = ["aprobada", "en-cotizacion"];

export function ExpedienteSolped({
  solpedId,
  solicitud,
  titulo,
  alCerrar,
  alCambiar,
  alConvertir,
}: {
  solpedId: string;
  /** La fila de la lista: dice si es SOLCOT y con qué documento está enlazada (0132). */
  solicitud?: Solped;
  titulo: string;
  alCerrar: () => void;
  /** La solicitud cambió de estado (se dio por terminada): la lista de afuera se relee. */
  alCambiar?: () => void;
  /** Solo SOLCOT: abrir «Convertir en SOLPED». */
  alConvertir?: () => void;
}) {
  const { estado, recargar } = useConsulta<Datos>(async () => {
    const [expediente, items, cotizaciones, firmas] = await Promise.all([
      cargarExpediente(solpedId),
      cargarAvanceDeSolped(solpedId),
      cargarComparativo(solpedId),
      cargarAprobaciones("solped", solpedId),
    ]);
    return { expediente, items, cotizaciones, firmas };
  });

  return (
    <Dialogo titulo="Expediente" descripcion={titulo} abierto alCerrar={alCerrar} ancho="max-w-4xl">
      {estado.estado === "cargando" && (
        <p className="px-6 py-12 text-center text-sm text-ink-soft">Armando el expediente…</p>
      )}

      {estado.estado === "error" && (
        <p role="alert" className="px-6 py-12 text-center text-sm text-peligro">
          No se pudo leer el expediente: {estado.mensaje}
        </p>
      )}

      {estado.estado === "listo" && !estado.datos.expediente && (
        <p className="px-6 py-12 text-center text-sm text-ink-soft">
          Esta solicitud ya no existe.
        </p>
      )}

      {estado.estado === "listo" && estado.datos.expediente && (
        <Cuerpo
          datos={estado.datos}
          exp={estado.datos.expediente}
          solicitud={solicitud}
          alConvertir={alConvertir}
          alTerminada={() => {
            recargar();
            alCambiar?.();
          }}
        />
      )}
    </Dialogo>
  );
}

function Cuerpo({
  datos,
  exp,
  solicitud,
  alConvertir,
  alTerminada,
}: {
  datos: Datos;
  exp: Expediente;
  solicitud?: Solped;
  alConvertir?: () => void;
  alTerminada: () => void;
}) {
  if (solicitud?.tipo === "solcot") {
    return <CuerpoSolcot datos={datos} exp={exp} solcot={solicitud} alConvertir={alConvertir} alTerminada={alTerminada} />;
  }
  return <CuerpoSolped datos={datos} exp={exp} solicitud={solicitud} alTerminada={alTerminada} />;
}

/**
 * El expediente de una SOLCOT: no hay compra ni recepción que mostrar, sino
 * cuántos precios van, cuál es el mejor y si ya pasó a SOLPED.
 */
function CuerpoSolcot({
  datos,
  exp,
  solcot,
  alConvertir,
  alTerminada,
}: {
  datos: Datos;
  exp: Expediente;
  solcot: Solped;
  alConvertir?: () => void;
  alTerminada: () => void;
}) {
  const gestionaCotizacion = usePuede("cotizacion.gestionar");
  const creaSolicitudes = usePuede("solped.crear");
  const [terminando, setTerminando] = useState(false);
  const [motivo, setMotivo] = useState("");
  const [guardando, setGuardando] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const recibidas = datos.cotizaciones.filter((c) => c.recibidaEn !== null && c.estado !== "descartada");
  const mejor = recibidas.length > 0 ? recibidas.reduce((a, b) => (b.costoPuesto < a.costoPuesto ? b : a)) : null;
  const puedeTerminar = gestionaCotizacion && SE_PUEDE_TERMINAR_SOLCOT.includes(exp.estado);
  const puedeConvertir =
    !!alConvertir && creaSolicitudes && recibidas.length > 0 && !solcot.solpedGeneradaId && exp.estado !== "anulada";

  async function terminar() {
    setGuardando(true);
    setError(null);
    try {
      await darPorTerminadaSolcot(exp.id, motivo, recibidas.length);
      setTerminando(false);
      alTerminada();
    } catch (e) {
      setError(mensajeParaPersona(e, "ExpedienteSolped"));
    } finally {
      setGuardando(false);
    }
  }

  return (
    <div className="px-6 py-6">
      <div className="flex flex-wrap items-start justify-between gap-4 border-b border-mist pb-5">
        <div>
          <p className="font-display text-xl font-semibold text-ink">{exp.numero}</p>
          <p className="mt-1 text-sm text-ink-soft">
            {exp.contrato} · {exp.contratoId}
          </p>
          <p className="mt-0.5 text-sm text-ink-soft">
            {exp.solicitanteNombre}
            {exp.solicitanteCargo ? ` · ${exp.solicitanteCargo}` : ""}
            {exp.area ? ` · ${exp.area}` : ""}
          </p>
        </div>
        <div className="text-right">
          <Chip tono={exp.estado === "cotizada" ? "bueno" : "aviso"}>{nombreEstado({ tipo: "solcot", estado: exp.estado })}</Chip>
          <p className="mt-2 text-xs text-ink-soft">Solicitud de cotización · no se compra</p>
          <p className="mt-0.5 text-xs text-ink-soft">
            Abierta hace {exp.diasAbierta} d
            {exp.fechaRequerida ? ` · para ${formatearFecha(exp.fechaRequerida)}` : ""}
          </p>
        </div>
      </div>

      <div className="mt-5 rounded-xl border border-mist-deep bg-mist/30 p-4">
        <p className="text-xs font-semibold uppercase tracking-[0.12em] text-ink-soft">Qué falta</p>
        <p className="mt-1 text-sm text-ink">
          {solcot.solpedGeneradaNumero
            ? `Ya se convirtió en ${solcot.solpedGeneradaNumero}: la compra sigue en Solicitudes de pedido.`
            : queFaltaSolcot[exp.estado] ?? nombreEstado({ tipo: "solcot", estado: exp.estado })}
        </p>
        {solcot.motivoCierre && (
          <p className="mt-1 text-xs text-ink-soft">Terminada a mano: {solcot.motivoCierre}</p>
        )}

        <div className="mt-3 flex flex-wrap items-center gap-3">
          {puedeConvertir && (
            <button
              type="button"
              onClick={alConvertir}
              className="rounded-full bg-cyan-deep px-4 py-2 text-sm font-semibold text-white transition-colors hover:bg-cyan-hondo"
            >
              Convertir en SOLPED
            </button>
          )}
          {solcot.solpedGeneradaId && (
            <Link
              href={`/abastecimiento/solped/?solped=${encodeURIComponent(solcot.solpedGeneradaId)}`}
              className="rounded-full border border-mist-deep px-4 py-2 text-sm font-semibold text-ink-soft transition-colors hover:border-ink hover:text-ink"
            >
              Ver {solcot.solpedGeneradaNumero}
            </Link>
          )}
          {puedeTerminar && !terminando && (
            <button
              type="button"
              onClick={() => setTerminando(true)}
              className="rounded-full border border-mist-deep px-4 py-2 text-sm font-semibold text-ink-soft transition-colors hover:border-ink hover:text-ink"
            >
              Dar por terminada
            </button>
          )}
        </div>

        {terminando && (
          <div className="mt-4 border-t border-mist pt-4">
            <label htmlFor="motivo-termino-solcot" className="block text-sm font-semibold text-ink">
              ¿Por qué se termina con {recibidas.length} de {COTIZACIONES_SOLCOT} cotizaciones?
            </label>
            <p className="mt-1 text-xs text-ink-soft">
              {recibidas.length > 0
                ? "Queda «Cotizada» con los precios que hay. El motivo queda en su historial."
                : "Sin ningún precio queda «Anulada». El motivo queda en su historial."}
            </p>
            <textarea
              id="motivo-termino-solcot"
              rows={2}
              value={motivo}
              onChange={(e) => setMotivo(e.target.value)}
              placeholder="Solo dos proveedores de la zona trabajan este repuesto"
              className="mt-2 w-full rounded-lg border border-mist-deep bg-white px-3 py-2 text-sm text-ink outline-none transition-colors focus:border-cyan focus:ring-2 focus:ring-cyan/20"
            />
            {error && (
              <p role="alert" className="mt-2 text-sm font-medium text-peligro">
                {error}
              </p>
            )}
            <div className="mt-3 flex gap-3">
              <button
                type="button"
                disabled={guardando || !motivo.trim()}
                onClick={() => void terminar()}
                className="rounded-full bg-cyan-deep px-4 py-2 text-sm font-semibold text-white transition-colors hover:bg-cyan-hondo disabled:cursor-not-allowed disabled:opacity-60"
              >
                {guardando ? "Guardando…" : "Terminar la SOLCOT"}
              </button>
              <button
                type="button"
                disabled={guardando}
                onClick={() => setTerminando(false)}
                className="rounded-full border border-mist-deep px-4 py-2 text-sm font-semibold text-ink-soft transition-colors hover:border-ink hover:text-ink"
              >
                Cancelar
              </button>
            </div>
          </div>
        )}
      </div>

      <ol className="mt-6 grid gap-3 sm:grid-cols-3">
        <Etapa
          titulo="Pedido"
          hecho={exp.estado !== "borrador"}
          lineas={[
            `${exp.items} ${exp.items === 1 ? "ítem" : "ítems"} · ${formatearNumero(exp.cantidadPedida)} un`,
            exp.estado === "borrador" ? "Sin enviar" : "Enviada a Abastecimiento",
          ]}
        />
        <Etapa
          titulo="Cotizaciones"
          hecho={exp.estado === "cotizada"}
          lineas={[
            `${recibidas.length} de ${COTIZACIONES_SOLCOT} recibidas`,
            mejor ? `Mejor: ${formatearPesos(mejor.costoPuesto)} · ${mejor.proveedor}` : "Sin precios todavía",
          ]}
        />
        <Etapa
          titulo="Compra"
          hecho={!!solcot.solpedGeneradaId}
          lineas={[
            solcot.solpedGeneradaNumero ? `Pasó a ${solcot.solpedGeneradaNumero}` : "No se ha convertido",
            "Se compra solo vía SOLPED",
          ]}
        />
      </ol>

      <section className="mt-8">
        <h3 className="font-display text-base font-semibold text-ink">Lo que se pidió cotizar</h3>
        <div className="mt-4 overflow-x-auto">
          <table className="w-full min-w-[32rem] border-collapse text-sm">
            <thead>
              <tr className="border-b border-mist text-left text-xs font-semibold uppercase tracking-[0.1em] text-ink-soft">
                <th className="w-8 py-2 pr-3">N°</th>
                <th className="py-2 pr-3">Descripción</th>
                <th className="w-28 py-2 pr-3 text-right">Cantidad</th>
              </tr>
            </thead>
            <tbody>
              {datos.items.map((i) => (
                <tr key={i.id} className="border-b border-mist last:border-0">
                  <td className="py-2.5 pr-3 tabular-nums text-ink-soft">{i.linea}</td>
                  <td className="py-2.5 pr-3 text-ink">{i.descripcion}</td>
                  <td className="py-2.5 pr-3 text-right tabular-nums text-ink-soft">
                    {formatearNumero(i.cantidadPedida)} {i.unidad}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>

      {datos.cotizaciones.length > 0 && (
        <section className="mt-8">
          <h3 className="font-display text-base font-semibold text-ink">Cotizaciones</h3>
          <p className="mt-1 text-sm text-ink-soft">Comparadas por costo puesto en obra: ítems menos descuento más flete.</p>
          <div className="mt-4 overflow-x-auto">
            <table className="w-full min-w-[36rem] border-collapse text-sm">
              <thead>
                <tr className="border-b border-mist text-left text-xs font-semibold uppercase tracking-[0.1em] text-ink-soft">
                  <th className="py-2 pr-3">Proveedor</th>
                  <th className="w-32 py-2 pr-3 text-right">Puesto en obra</th>
                  <th className="w-24 py-2 pr-3 text-right">Plazo</th>
                  <th className="w-24 py-2">Respuesta</th>
                </tr>
              </thead>
              <tbody>
                {datos.cotizaciones.map((c) => (
                  <tr key={c.id} className={`border-b border-mist last:border-0 ${mejor?.id === c.id ? "bg-exito-suave/40" : ""}`}>
                    <td className="py-2.5 pr-3">
                      <span className="block font-semibold text-ink">{c.proveedor}</span>
                      {mejor?.id === c.id && <span className="mt-0.5 block text-xs text-exito">el más bajo</span>}
                      {c.itemsSinStock > 0 && (
                        <span className="mt-0.5 block text-xs text-alerta">{c.itemsSinStock} sin stock</span>
                      )}
                    </td>
                    <td className="py-2.5 pr-3 text-right font-semibold tabular-nums text-ink">
                      {c.recibidaEn === null ? "—" : formatearPesos(c.costoPuesto)}
                    </td>
                    <td className="py-2.5 pr-3 text-right tabular-nums text-ink-soft">
                      {c.plazoEntregaDias === null ? "—" : `${c.plazoEntregaDias} d`}
                    </td>
                    <td className="py-2.5 text-ink-soft">
                      {c.recibidaEn === null ? "Esperando" : `${c.diasRespuesta ?? 0} d`}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      )}
    </div>
  );
}

function CuerpoSolped({
  datos,
  exp,
  solicitud,
  alTerminada,
}: {
  datos: Datos;
  exp: Expediente;
  solicitud?: Solped;
  alTerminada: () => void;
}) {
  const elegida = datos.cotizaciones.find((c) => c.seleccionada);

  // Los dos siempre, en el mismo orden: son hooks y no se pueden cortar con ||.
  const gestionaCotizacion = usePuede("cotizacion.gestionar");
  const emiteOrdenes = usePuede("ordenes.emitir");
  const recibeDirecto = usePuede("recepcion.directa");
  const veOrdenes = usePuede("ordenes.ver");
  const puedeTerminar = (gestionaCotizacion || emiteOrdenes) && SE_PUEDE_TERMINAR.includes(exp.estado);
  const [terminando, setTerminando] = useState(false);
  const [motivo, setMotivo] = useState("");
  const [guardando, setGuardando] = useState(false);
  const [error, setError] = useState<string | null>(null);

  /* «Ya lo recibí yo» (0130): las órdenes de esta solicitud que esperan algo.
     Quien pide no trabaja en Órdenes de compra; lo hace desde acá. */
  const enCompra = exp.estado === "en-compra" || exp.estado === "parcial";
  const [porRecibir, setPorRecibir] = useState<Orden[] | null>(null);
  const [errorOrdenes, setErrorOrdenes] = useState<string | null>(null);
  const [recibiendo, setRecibiendo] = useState<Orden | null>(null);
  const [avisoRecibido, setAvisoRecibido] = useState<{ tono: "info" | "aviso"; texto: string } | null>(null);
  const [vuelta, setVuelta] = useState(0);
  const itemIds = datos.items.map((i) => i.id).join(",");
  useEffect(() => {
    if (!recibeDirecto || !enCompra) return;
    let vigente = true;
    cargarOrdenesPorRecibirDeSolped(exp.id, itemIds ? itemIds.split(",") : [])
      .then((o) => vigente && setPorRecibir(o))
      .catch((e) => vigente && setErrorOrdenes(mensajeParaPersona(e, "ExpedienteSolped")));
    return () => {
      vigente = false;
    };
  }, [recibeDirecto, enCompra, exp.id, itemIds, vuelta]);

  /* La entrega a quien pidió (0166): qué llegó a Valar, quién lo recibió y qué
     falta que el solicitante confirme. Sin la 0166 aplicada, viene nula. */
  const [entrega, setEntrega] = useState<Entrega | null>(null);
  const [vueltaEntrega, setVueltaEntrega] = useState(0);
  useEffect(() => {
    let vigente = true;
    cargarEntrega(exp.id)
      .then((e) => vigente && setEntrega(e))
      .catch(() => vigente && setEntrega(null));
    return () => {
      vigente = false;
    };
  }, [exp.id, exp.estado, vueltaEntrega]);

  async function terminar() {
    setGuardando(true);
    setError(null);
    try {
      await darPorTerminadaSolped(exp.id, motivo);
      setTerminando(false);
      alTerminada();
    } catch (e) {
      setError(mensajeParaPersona(e, "ExpedienteSolped"));
    } finally {
      setGuardando(false);
    }
  }

  return (
    <div className="px-6 py-6">
      {/* Encabezado: de qué contrato es y en qué estado está */}
      <div className="flex flex-wrap items-start justify-between gap-4 border-b border-mist pb-5">
        <div>
          <p className="font-display text-xl font-semibold text-ink">{exp.numero}</p>
          <p className="mt-1 text-sm text-ink-soft">
            {exp.contrato} · {exp.contratoId}
          </p>
          <p className="mt-0.5 text-sm text-ink-soft">
            {exp.solicitanteNombre}
            {exp.solicitanteCargo ? ` · ${exp.solicitanteCargo}` : ""}
            {exp.area ? ` · ${exp.area}` : ""}
          </p>
          {solicitud?.origenSolcotId && (
            <p className="mt-0.5 text-sm text-cyan-deep">
              Nació de{" "}
              <Link
                href={`/abastecimiento/solcot/?solped=${encodeURIComponent(solicitud.origenSolcotId)}`}
                className="font-semibold underline underline-offset-4"
              >
                {solicitud.origenSolcotNumero ?? solicitud.origenSolcotId}
              </Link>
            </p>
          )}
        </div>
        <div className="text-right">
          <Chip tono={exp.estado === "cerrada" ? "bueno" : "aviso"}>
            {nombreEstadoSolped[exp.estado]}
          </Chip>
          <p className="mt-2 text-xs text-ink-soft">
            {exp.tipoGasto === "reembolsable" ? "Reembolsable" : "No reembolsable"}
            {exp.version > 1 ? ` · versión ${exp.version}` : ""}
          </p>
          <p className="mt-0.5 text-xs text-ink-soft">
            Abierta hace {exp.diasAbierta} d
            {exp.fechaRequerida ? ` · para ${formatearFecha(exp.fechaRequerida)}` : ""}
          </p>
        </div>
      </div>

      {/* Qué falta: lo primero que necesita leer quien llega desde un aviso */}
      <div className="mt-5 rounded-xl border border-mist-deep bg-mist/30 p-4">
        <p className="text-xs font-semibold uppercase tracking-[0.12em] text-ink-soft">Qué falta</p>
        <p className="mt-1 text-sm text-ink">
          {entrega?.esSolicitante && entrega.porEntregar > 0
            ? "Lo que pediste ya llegó a Valar. Cuando te lo entreguen, confírmalo aquí abajo."
            : queFalta[exp.estado]}
        </p>

        {entrega && (
          <EntregaSolped
            solpedId={exp.id}
            solicitanteNombre={exp.solicitanteNombre}
            entrega={entrega}
            alCambiar={() => {
              setVueltaEntrega((v) => v + 1);
              alTerminada();
            }}
          />
        )}

        {recibeDirecto && enCompra && (
          <div className="mt-4 rounded-lg border border-mist-deep bg-white p-3">
            <p className="text-sm font-semibold text-ink">¿Lo retiraste tú?</p>
            <p className="mt-0.5 text-xs text-ink-soft">
              Si lo retiraste tú en el proveedor o te lo entregaron directo en faena, dalo por recibido aquí y cuenta por qué
              no pasó por logística.
            </p>
            {errorOrdenes ? (
              <p role="alert" className="mt-2 text-sm text-peligro">{errorOrdenes}</p>
            ) : porRecibir === null ? (
              <p className="mt-2 text-sm text-ink-soft">Buscando lo que falta por llegar…</p>
            ) : porRecibir.length === 0 ? (
              <p className="mt-2 text-sm text-ink-soft">No queda nada por recibir en las órdenes de esta solicitud.</p>
            ) : (
              <ul className="mt-2 flex flex-col gap-2">
                {porRecibir.map((o) => (
                  <li key={o.id} className="flex flex-wrap items-center justify-between gap-2 rounded-lg bg-mist/30 px-3 py-2 text-sm">
                    <span className="text-ink">
                      <span className="font-semibold">{o.numero}</span> · {o.proveedor}
                      <span className="text-ink-soft"> · {o.itemsRecibidos} de {o.items} líneas recibidas</span>
                    </span>
                    <button type="button" onClick={() => { setAvisoRecibido(null); setRecibiendo(o); }}
                      className="rounded-full bg-cyan-deep px-4 py-1.5 text-sm font-semibold text-white transition-colors hover:bg-cyan-hondo">
                      Ya lo recibí yo
                    </button>
                  </li>
                ))}
              </ul>
            )}
            {avisoRecibido && (
              <p className={`mt-2 rounded-lg px-3 py-2 text-sm font-medium ${avisoRecibido.tono === "aviso" ? "bg-alerta-suave text-alerta" : "bg-cyan/10 text-cyan-deep"}`}>
                {avisoRecibido.texto}
              </p>
            )}
          </div>
        )}

        {recibiendo && (
          <CicloOrden orden={recibiendo} modoInicial="directa" soloRecibir
            alRecibido={(a) => setAvisoRecibido(a ?? { tono: "info", texto: `Listo: ${recibiendo.numero} quedó como recibida por ti.` })}
            alCerrar={() => setRecibiendo(null)}
            alCambiar={() => { setVuelta((v) => v + 1); setVueltaEntrega((v) => v + 1); alTerminada(); }} />
        )}

        <div className="mt-3 flex flex-wrap items-center gap-3">
          {enCompra && veOrdenes && (
            <Link
              href="/abastecimiento/ordenes/"
              className="rounded-full bg-cyan-deep px-4 py-2 text-sm font-semibold text-white transition-colors hover:bg-cyan-hondo"
            >
              Ir a Órdenes de compra
            </Link>
          )}
          {puedeTerminar && !terminando && (
            <button
              type="button"
              onClick={() => setTerminando(true)}
              className="rounded-full border border-mist-deep px-4 py-2 text-sm font-semibold text-ink-soft transition-colors hover:border-ink hover:text-ink"
            >
              Dar por terminada
            </button>
          )}
        </div>

        {terminando && (
          <div className="mt-4 border-t border-mist pt-4">
            <label htmlFor="motivo-termino" className="block text-sm font-semibold text-ink">
              ¿Por qué se da por terminada?
            </label>
            <p className="mt-1 text-xs text-ink-soft">
              Para cuando ya se compró y se entregó por fuera de este flujo, ya no se necesita, o lo que falta no se va a
              comprar. Queda cerrada, deja de generar avisos y el motivo queda en su historial.
            </p>
            <textarea
              id="motivo-termino"
              rows={2}
              value={motivo}
              onChange={(e) => setMotivo(e.target.value)}
              placeholder="Se compró con la OC22-001140 y ya se entregó en faena"
              className="mt-2 w-full rounded-lg border border-mist-deep bg-white px-3 py-2 text-sm text-ink outline-none transition-colors focus:border-cyan focus:ring-2 focus:ring-cyan/20"
            />
            {error && (
              <p role="alert" className="mt-2 text-sm font-medium text-peligro">
                {error}
              </p>
            )}
            <div className="mt-3 flex gap-3">
              <button
                type="button"
                disabled={guardando || !motivo.trim()}
                onClick={() => void terminar()}
                className="rounded-full bg-cyan-deep px-4 py-2 text-sm font-semibold text-white transition-colors hover:bg-cyan-hondo disabled:cursor-not-allowed disabled:opacity-60"
              >
                {guardando ? "Guardando…" : "Terminar la solicitud"}
              </button>
              <button
                type="button"
                disabled={guardando}
                onClick={() => setTerminando(false)}
                className="rounded-full border border-mist-deep px-4 py-2 text-sm font-semibold text-ink-soft transition-colors hover:border-ink hover:text-ink"
              >
                Cancelar
              </button>
            </div>
          </div>
        )}
      </div>

      {/* Las cinco etapas del ciclo, hasta que le llega a quien pidió */}
      <ol className="mt-6 grid gap-3 sm:grid-cols-2 lg:grid-cols-5">
        <Etapa
          titulo="Aprobación"
          hecho={exp.aprobaciones > 0}
          alerta={exp.estado === "en-aprobacion"}
          lineas={[
            `${exp.items} ${exp.items === 1 ? "ítem" : "ítems"} · ${formatearNumero(exp.cantidadPedida)} un`,
            exp.aprobaciones > 0
              ? `${exp.aprobaciones} ${exp.aprobaciones === 1 ? "firma" : "firmas"}`
              : exp.estado === "en-aprobacion"
                ? "Por aprobar"
                : "Sin firmar",
          ]}
        />
        <Etapa
          titulo="Cotización"
          hecho={exp.cotizacionesRecibidas > 0 || exp.ordenes > 0}
          lineas={[
            exp.cotizaciones === 0
              ? exp.estado === "aprobada" ? "Por cotizar" : "Sin cotizaciones"
              : `${exp.cotizacionesRecibidas} de ${exp.cotizaciones} recibidas`,
            elegida ? `Elegido: ${elegida.proveedor}` : "Sin proveedor elegido",
          ]}
        />
        <Etapa
          titulo="Compra"
          hecho={exp.ordenes > 0}
          lineas={[
            exp.ordenes === 0
              ? "Sin órdenes"
              : `${exp.ordenes} ${exp.ordenes === 1 ? "orden" : "órdenes"}`,
            ...(entrega && entrega.ordenes.length > 0
              ? [entrega.ordenes.slice(0, 2).map((o) => `${o.numero} · ${o.proveedor}`).join(" · ")]
              : []),
            formatearPesos(exp.compradoNeto),
          ]}
        />
        <Etapa
          titulo="Llegó a Valar"
          hecho={exp.cantidadComprada > 0 && exp.cantidadRecibida >= exp.cantidadComprada}
          alerta={exp.cantidadComprada > 0 && exp.cantidadRecibida < exp.cantidadComprada}
          lineas={[
            `${formatearNumero(exp.cantidadRecibida)} de ${formatearNumero(exp.cantidadComprada)} compradas`,
            entrega && entrega.llegadas.length > 0
              ? `${entrega.llegadas[0].numero}: ${quienLoRecibio(entrega.llegadas[0])}`
              : entrega?.ordenes.find((o) => o.retira?.trim())
                ? `Retira: ${entrega.ordenes.find((o) => o.retira?.trim())!.retira}`
                : exp.cantidadComprada > 0 ? "Aún no llega" : "—",
          ]}
        />
        <Etapa
          titulo={entrega?.esSolicitante ? "Entregado a ti" : "Entregado a quien pidió"}
          hecho={!!entrega && entrega.tieneSolicitante && entrega.porEntregar === 0 && exp.cantidadRecibida > 0 && exp.cantidadRecibida >= exp.cantidadComprada}
          alerta={!!entrega && entrega.porEntregar > 0}
          lineas={
            !entrega || !entrega.tieneSolicitante
              ? ["—", "Sin solicitante con cuenta"]
              : entrega.porEntregar > 0
                ? [
                    entrega.esSolicitante ? "Pendiente de tu recepción" : `Falta que confirme ${exp.solicitanteNombre}`,
                    ((n) => `${n} ${n === 1 ? "ítem" : "ítems"} por confirmar`)(entrega.items.filter((i) => i.porEntregar > 0).length),
                  ]
                : exp.cantidadRecibida > 0
                  ? [entrega.esSolicitante ? "Recibido por ti" : "Confirmado", entrega.reclamosAbiertos.length > 0 ? "Con un reclamo abierto" : "Sin pendientes"]
                  : ["Aún no llega", entrega.esSolicitante ? "Te avisamos cuando llegue" : "—"]
          }
        />
      </ol>

      {/* Ítem por ítem: el corazón del expediente */}
      <section className="mt-8">
        <h3 className="font-display text-base font-semibold text-ink">Ítem por ítem</h3>
        <p className="mt-1 text-sm text-ink-soft">
          Cada ítem lleva su propio estado: uno puede estar recibido y otro todavía
          esperando cotización.
        </p>

        <div className="mt-4 overflow-x-auto">
          <table className="w-full min-w-[40rem] border-collapse text-sm">
            <thead>
              <tr className="border-b border-mist text-left text-xs font-semibold uppercase tracking-[0.1em] text-ink-soft">
                <th className="w-8 py-2 pr-3">N°</th>
                <th className="py-2 pr-3">Descripción</th>
                <th className="w-24 py-2 pr-3 text-right">Pedido</th>
                <th className="w-24 py-2 pr-3 text-right">Comprado</th>
                <th className="w-24 py-2 pr-3 text-right">Recibido</th>
                <th className="w-24 py-2 pr-3 text-right">Falta</th>
                {entrega?.tieneSolicitante && <th className="w-24 py-2 pr-3 text-right">Entregado</th>}
                <th className="w-40 py-2">Estado</th>
              </tr>
            </thead>
            <tbody>
              {datos.items.map((i) => (
                <tr key={i.id} className="border-b border-mist last:border-0">
                  <td className="py-2.5 pr-3 tabular-nums text-ink-soft">{i.linea}</td>
                  <td className="py-2.5 pr-3 text-ink">{i.descripcion}</td>
                  <td className="py-2.5 pr-3 text-right tabular-nums text-ink-soft">
                    {formatearNumero(i.cantidadPedida)} {i.unidad}
                  </td>
                  <td className="py-2.5 pr-3 text-right tabular-nums text-ink-soft">
                    {formatearNumero(i.cantidadComprada)}
                  </td>
                  <td className="py-2.5 pr-3 text-right tabular-nums text-ink-soft">
                    {formatearNumero(i.cantidadRecibida)}
                  </td>
                  <td className="py-2.5 pr-3 text-right tabular-nums">
                    {i.cantidadPendiente > 0 ? (
                      <span className="font-semibold text-alerta">
                        {formatearNumero(i.cantidadPendiente)}
                      </span>
                    ) : (
                      <span className="text-ink-soft">—</span>
                    )}
                  </td>
                  {entrega?.tieneSolicitante && (
                    <td className="py-2.5 pr-3 text-right tabular-nums">
                      {(() => {
                        const e = entrega.items.find((x) => x.id === i.id);
                        const dado = e ? e.entregado + e.recibidoPorTi : 0;
                        if (e && e.porEntregar > 0) return <span className="font-semibold text-alerta">{formatearNumero(dado)}</span>;
                        return <span className="text-ink-soft">{dado > 0 ? formatearNumero(dado) : "—"}</span>;
                      })()}
                    </td>
                  )}
                  <td className="py-2.5">
                    <Chip tono={tonoItem[i.estado] ?? "neutro"}>
                      {nombreEstadoItem[i.estado]}
                    </Chip>
                  </td>
                </tr>
              ))}
              {datos.items.length === 0 && (
                <tr>
                  <td colSpan={entrega?.tieneSolicitante ? 8 : 7} className="py-8 text-center text-ink-soft">
                    Esta solicitud todavía no tiene ítems.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </section>

      {/* Comparativo, si hay cotizaciones */}
      {datos.cotizaciones.length > 0 && (
        <section className="mt-8">
          <h3 className="font-display text-base font-semibold text-ink">Cotizaciones</h3>
          <p className="mt-1 text-sm text-ink-soft">
            Ordenadas por costo puesto en obra —ítems menos descuento más flete—, que es
            lo único que se puede comparar de verdad.
          </p>

          <div className="mt-4 overflow-x-auto">
            <table className="w-full min-w-[40rem] border-collapse text-sm">
              <thead>
                <tr className="border-b border-mist text-left text-xs font-semibold uppercase tracking-[0.1em] text-ink-soft">
                  <th className="py-2 pr-3">Proveedor</th>
                  <th className="w-28 py-2 pr-3 text-right">Ítems</th>
                  <th className="w-24 py-2 pr-3 text-right">Flete</th>
                  <th className="w-32 py-2 pr-3 text-right">Puesto en obra</th>
                  <th className="w-24 py-2 pr-3 text-right">Plazo</th>
                  <th className="w-24 py-2">Respuesta</th>
                </tr>
              </thead>
              <tbody>
                {datos.cotizaciones.map((c) => (
                  <tr
                    key={c.id}
                    className={`border-b border-mist last:border-0 ${
                      c.seleccionada ? "bg-cyan/5" : ""
                    }`}
                  >
                    <td className="py-2.5 pr-3">
                      <span className="block font-semibold text-ink">{c.proveedor}</span>
                      {c.seleccionada && c.motivoSeleccion && (
                        <span className="mt-0.5 block text-xs text-cyan-deep">
                          Elegido · {c.motivoSeleccion}
                        </span>
                      )}
                      {c.itemsSinStock > 0 && (
                        <span className="mt-0.5 block text-xs text-alerta">
                          {c.itemsSinStock} sin stock
                        </span>
                      )}
                    </td>
                    <td className="py-2.5 pr-3 text-right tabular-nums text-ink-soft">
                      {formatearPesos(c.itemsNeto)}
                    </td>
                    <td className="py-2.5 pr-3 text-right tabular-nums text-ink-soft">
                      {c.flete > 0 ? formatearPesos(c.flete) : "—"}
                    </td>
                    <td className="py-2.5 pr-3 text-right font-semibold tabular-nums text-ink">
                      {formatearPesos(c.costoPuesto)}
                    </td>
                    <td className="py-2.5 pr-3 text-right tabular-nums text-ink-soft">
                      {c.plazoEntregaDias === null ? "—" : `${c.plazoEntregaDias} d`}
                    </td>
                    <td className="py-2.5 text-ink-soft">
                      {c.recibidaEn === null
                        ? "Esperando"
                        : `${c.diasRespuesta ?? 0} d`}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          {exp.diferenciaVsMejor !== null && exp.diferenciaVsMejor !== 0 && (
            <p className="mt-3 text-sm text-ink-soft">
              {exp.diferenciaVsMejor > 0
                ? `Se compró ${formatearPesos(exp.diferenciaVsMejor)} por sobre la alternativa más barata.`
                : `Se compró ${formatearPesos(Math.abs(exp.diferenciaVsMejor))} bajo la alternativa más barata.`}{" "}
              La comparación es contra la mejor alternativa comparable, no contra la más
              cara: comparar contra la más cara infla el ahorro.
            </p>
          )}
        </section>
      )}

      {/* Firmas */}
      {datos.firmas.length > 0 && (
        <section className="mt-8 border-t border-mist pt-6">
          <h3 className="font-display text-base font-semibold text-ink">Firmas</h3>
          <ul className="mt-3 flex flex-col gap-2.5">
            {datos.firmas.map((a) => (
              <li key={a.id} className="text-sm">
                <span className="font-semibold text-ink">
                  {a.accion === "aprobado"
                    ? "Aprobó"
                    : a.accion === "rechazado"
                      ? "Rechazó"
                      : "Devolvió"}
                </span>{" "}
                <span className="text-ink-soft">
                  {a.usuarioNombre}
                  {a.usuarioCargo ? ` · ${a.usuarioCargo}` : ""} ·{" "}
                  {new Date(a.ocurridoEn).toLocaleString("es-CL", {
                    day: "2-digit",
                    month: "short",
                    year: "numeric",
                    hour: "2-digit",
                    minute: "2-digit",
                  })}
                </span>
                {a.comentario && (
                  <span className="mt-0.5 block text-ink-soft">“{a.comentario}”</span>
                )}
              </li>
            ))}
          </ul>
        </section>
      )}
    </div>
  );
}

/** Una etapa del ciclo, con su marca de hecho o pendiente. */
function Etapa({
  titulo,
  hecho,
  alerta,
  lineas,
}: {
  titulo: string;
  hecho: boolean;
  alerta?: boolean;
  lineas: string[];
}) {
  const color = alerta ? "#8a5a09" : hecho ? "#0e7a4f" : "#767d84";

  return (
    <li className="rounded-xl border border-mist-deep bg-white p-4">
      <div className="flex items-center gap-2">
        <span
          aria-hidden="true"
          className="grid h-4 w-4 shrink-0 place-items-center rounded-full"
          style={{ background: color }}
        >
          {hecho && !alerta && (
            <svg width="10" height="10" viewBox="0 0 24 24" fill="none" stroke="#fff" strokeWidth="4">
              <path d="m5 13 5 5L20 7" strokeLinecap="round" strokeLinejoin="round" />
            </svg>
          )}
        </span>
        <h4 className="text-xs font-semibold uppercase tracking-[0.12em] text-ink-soft">
          {titulo}
        </h4>
      </div>
      {lineas.map((l, i) => (
        <p
          key={`${i}-${l}`}
          className={i === 0 ? "mt-2 text-sm font-semibold text-ink" : "mt-0.5 text-xs text-ink-soft"}
        >
          {l}
        </p>
      ))}
    </li>
  );
}
