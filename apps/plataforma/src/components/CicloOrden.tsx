"use client";

import { useEffect, useState } from "react";
import { useAvisoParecidos } from "./ui/AvisoParecidos";
import { Chip } from "./ui/Chip";
import { DialogoAdjuntos } from "./ui/Adjuntos";
import { Ancho, CampoDinero, CampoFecha, CampoTexto, Campos, Confirmacion, Dialogo, Pie, ResumenIva, ivaDe, useFormulario } from "./ui/Formulario";
import { ConfirmarSegunFactura } from "./ConfirmarSegunFactura";
import { AvisoPagoPorRevisar } from "./PagosPorRevisar";
import { cargarPagosPorRevisar } from "@/lib/pagos-por-revisar";
import { anularRecepcionConPagnol, anunciarOrdenAPagnol, estadoDeOrdenEnPagnol, informarRecepcionAPagnol, listarPanolesDePagnol, type AnuncioDeOrden } from "@/lib/pagnol/navegador";
import { PanelPagnolDeOrden } from "./PanelPagnolDeOrden";
import type { PanolPagnol } from "@/lib/pagnol/tipos";
import {
  cargarCiclo,
  cerrable,
  cerrarSaldo,
  corregirFacturaOC,
  facturable,
  registrarFacturaOC,
  registrarNotaCredito,
  registrarRecepcion,
  resolverReclamoRecepcion,
  type CicloOrden as Ciclo,
  type FacturaCiclo,
  type LineaCiclo,
} from "@/lib/ciclo-oc";
import { useConsulta } from "@/lib/consulta";
import { formatearFecha, formatearNumero, formatearPesos, formatearPesosUnitario } from "@/lib/formato";
import { liquidarOrdenEstimada, type Orden } from "@/lib/ordenes";
import { supabase } from "@/lib/supabase";
import { usePuede, useUsuario } from "@/lib/sesion";

/**
 * Todo lo que le pasa a una OC después de emitirse, en una sola ventana.
 *
 *   recibir  → cada entrega con su guía. Es lo que habilita la factura.
 *   directa  → «ya lo recibí yo»: quien lo pidió lo retiró o se lo entregaron
 *              en faena, sin pasar por logística ni por el pañol. Con motivo (0130).
 *   facturar → qué parte de cada línea cubre la factura. Puede haber varias.
 *   NC       → si facturaron algo que no llegó. Libera el pago retenido.
 *   cerrar   → lo que no llegó ni se facturó y ya no va a llegar.
 *
 * Las reglas las impone la base; esta pantalla propone las cantidades que
 * corresponden en cada caso para que casi nunca haya que teclearlas.
 */

type Modo = "ver" | "recibir" | "directa" | "facturar" | "corregir" | "nc" | "cerrar" | "liquidar";

const hoy = () => new Date().toISOString().slice(0, 10);
const sumarDias = (fecha: string, dias: number) => {
  const d = new Date(`${fecha}T12:00:00`);
  d.setDate(d.getDate() + dias);
  return d.toISOString().slice(0, 10);
};
/** "30 días" → 30. Sin número, 30. */
const diasDe = (condicion: string | null) => Number(/\d+/.exec(condicion ?? "")?.[0] ?? 30);

/** Una factura que el SII ya tiene: llena el formulario de «Agregar factura» con sus datos. */
export type FacturaSugerida = { documento: string; fechaFactura: string | null; vencimiento: string | null; neto: number; iva: number };

export function CicloOrden({
  orden,
  modoInicial = "ver",
  sugerida,
  soloRecibir = false,
  motivoInicial = "",
  alRecibido,
  alCerrar,
  alCambiar,
}: {
  orden: Orden;
  modoInicial?: Modo;
  sugerida?: FacturaSugerida;
  /** Abierta desde el expediente de la solicitud: solo el formulario, sin montos,
   *  y se cierra al guardar. Quien pide no trabaja en la pantalla de Órdenes. */
  soloRecibir?: boolean;
  /** «Ya lo recibí yo»: el motivo ya escrito (p. ej. retiro en tienda). Se puede cambiar. */
  motivoInicial?: string;
  /** Con `soloRecibir`: lo que hay que avisar después de guardar. */
  alRecibido?: (aviso: AvisoPagnol) => void;
  alCerrar: () => void;
  /** Para que la lista de afuera se relea: el estado y los montos cambiaron. */
  alCambiar: () => void;
}) {
  const { estado, recargar } = useConsulta(() => cargarCiclo(orden.id));
  const [modo, setModo] = useState<Modo>(modoInicial);
  /* La factura que se está corrigiendo (modo «corregir»). */
  const [facturaCorregida, setFacturaCorregida] = useState<FacturaCiclo | null>(null);
  const [adjuntos, setAdjuntos] = useState<{ tabla: string; id: string; titulo: string } | null>(null);
  // Siempre todos, en el mismo orden: son hooks y no se pueden cortar con ||.
  const registraRecepcion = usePuede("recepcion.registrar");
  const recibeDirecto = usePuede("recepcion.directa");
  const cargaGestion = usePuede("gestion.editar");
  const emiteOrdenes = usePuede("ordenes.emitir");
  const puedeRecibir = registraRecepcion || cargaGestion;
  const puedeFacturar = cargaGestion || emiteOrdenes;

  /* Lo que dijo Pagnol al informar una recepción, para mostrarlo arriba al
     volver al resumen. La recepción en Valar queda guardada igual. */
  const [avisoPagnol, setAvisoPagnol] = useState<AvisoPagnol>(null);

  /* Fase 5 · B: si la empresa recibe en Pagnol, las líneas del catálogo de
     Pagnol de una orden anunciada las recibe el pañolero allá, no acá. */
  const [pagnolOC, setPagnolOC] = useState<{ modo: "externa" | "pagnol"; anuncio: AnuncioDeOrden } | null>(null);
  const [versionPagnol, setVersionPagnol] = useState(0);
  useEffect(() => {
    let vigente = true;
    estadoDeOrdenEnPagnol(orden.id).then((r) => {
      if (vigente && r.ok) setPagnolOC({ modo: r.modo, anuncio: r.anuncio });
    });
    return () => { vigente = false; };
  }, [orden.id, versionPagnol]);
  const seRecibeEnPagnol = pagnolOC?.modo === "pagnol" && pagnolOC.anuncio.estado === "anunciada";

  function hecho(aviso?: AvisoPagnol) {
    if (soloRecibir) {
      alCambiar();
      alRecibido?.(aviso ?? null);
      alCerrar();
      return;
    }
    setAvisoPagnol(aviso ?? null);
    setVersionPagnol((v) => v + 1);
    recargar();
    alCambiar();
    setModo("ver");
  }

  if (adjuntos) {
    return (
      <DialogoAdjuntos tabla={adjuntos.tabla} registroId={adjuntos.id} titulo={adjuntos.titulo}
        abierto alCerrar={() => setAdjuntos(null)} />
    );
  }

  const titulos: Record<Modo, string> = {
    ver: `${orden.numero} · ${orden.proveedor}`,
    recibir: `Recepción · ${orden.numero}`,
    directa: `Ya lo recibí yo · ${orden.numero}`,
    facturar: `Factura contra ${orden.numero}`,
    corregir: `Corregir factura ${facturaCorregida?.documento ?? ""} · ${orden.numero}`,
    nc: `Nota de crédito · ${orden.numero}`,
    cerrar: `Cerrar saldo · ${orden.numero}`,
    liquidar: `Liquidar con el estado de pago · ${orden.numero}`,
  };

  return (
    <Dialogo titulo={titulos[modo]} abierto alCerrar={alCerrar} ancho="max-w-5xl"
      descripcion={modo === "ver" ? "Lo pedido, lo que llegó, lo facturado y lo pagado de esta orden." : undefined}>
      {estado.estado !== "listo" ? (
        <p className="px-6 py-14 text-center text-sm text-ink-soft">
          {estado.estado === "error" ? estado.mensaje : "Cargando la orden…"}
        </p>
      ) : modo === "ver" ? (
        <Resumen orden={orden} ciclo={estado.datos} alModo={setModo} alCorregir={(f) => { setFacturaCorregida(f); setModo("corregir"); }} alAdjuntos={setAdjuntos}
          puedeRecibir={puedeRecibir} recibeDirecto={recibeDirecto} puedeFacturar={puedeFacturar} alCerrar={alCerrar}
          avisoPagnol={avisoPagnol} alCambio={hecho}
          pagnolOC={pagnolOC} puedeAnunciar={emiteOrdenes || cargaGestion} alCambioPagnol={() => { setVersionPagnol((v) => v + 1); recargar(); alCambiar(); }} />
      ) : modo === "recibir" ? (
        <FormRecepcion orden={orden}
          ciclo={seRecibeEnPagnol ? { ...estado.datos, lineas: estado.datos.lineas.filter((l) => !l.pagnolMaterialId) } : estado.datos}
          alVolver={() => setModo("ver")} alHecho={hecho} />
      ) : modo === "directa" ? (
        <FormRecepcion orden={orden} ciclo={estado.datos} directa seRecibeEnPagnol={seRecibeEnPagnol} sinMontos={soloRecibir} motivoInicial={motivoInicial}
          alVolver={soloRecibir ? alCerrar : () => setModo("ver")} alHecho={hecho} />
      ) : modo === "facturar" ? (
        <FormFactura orden={orden} ciclo={estado.datos} sugerida={sugerida} seRecibeEnPagnol={seRecibeEnPagnol} alVolver={() => setModo("ver")} alHecho={hecho} />
      ) : modo === "corregir" && facturaCorregida ? (
        <FormFactura orden={orden} ciclo={estado.datos} factura={facturaCorregida} alVolver={() => setModo("ver")} alHecho={hecho} />
      ) : modo === "nc" ? (
        <FormNotaCredito ciclo={estado.datos} alVolver={() => setModo("ver")} alHecho={hecho} />
      ) : modo === "liquidar" ? (
        <FormLiquidar orden={orden} ciclo={estado.datos} alVolver={() => setModo("ver")} alHecho={() => { hecho(); alCambiar(); }} />
      ) : (
        <FormCierre ciclo={estado.datos} alVolver={() => setModo("ver")} alHecho={hecho} />
      )}
    </Dialogo>
  );
}

/* ── El estado de la orden ────────────────────────────────────────────────── */

type AvisoPagnol = { tono: "info" | "aviso"; texto: string } | null;

/** Cierra un reclamo «No me llegó» contando qué pasó (0164). */
function ResolverReclamo({ reclamoId, alListo }: { reclamoId: string; alListo: () => void }) {
  const [abierto, setAbierto] = useState(false);
  const [texto, setTexto] = useState("");
  const [guardando, setGuardando] = useState(false);
  const [error, setError] = useState<string | null>(null);
  if (!abierto) {
    return (
      <button type="button" onClick={() => setAbierto(true)} className="mt-1 block font-semibold text-cyan-deep hover:underline">
        Resolver reclamo
      </button>
    );
  }
  async function guardar() {
    if (texto.trim().length < 5) return setError("Cuenta cómo se resolvió (al menos 5 caracteres).");
    setGuardando(true);
    setError(null);
    try {
      await resolverReclamoRecepcion(reclamoId, texto.trim());
      alListo();
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
      setGuardando(false);
    }
  }
  return (
    <div className="mt-1.5 flex flex-col gap-1.5 text-ink">
      <label htmlFor={`resolver-${reclamoId}`} className="font-semibold">¿Cómo se resolvió?</label>
      <textarea id={`resolver-${reclamoId}`} rows={2} value={texto} onChange={(e) => setTexto(e.target.value)}
        placeholder="Ej.: llegó la nota de crédito N° 123; el proveedor entregó lo que faltaba el 18-12."
        className="w-full rounded-lg border border-mist-deep bg-white px-2 py-1.5 text-xs" />
      <p className="text-ink-soft">Si el proveedor lo entregó, regístralo también en «Registrar recepción»; si vino la nota de crédito, en «Registrar nota de crédito».</p>
      {error && <p role="alert" className="text-peligro">{error}</p>}
      <div className="flex gap-3">
        <button type="button" onClick={guardar} disabled={guardando} className="font-semibold text-cyan-deep hover:underline disabled:opacity-50">
          {guardando ? "Guardando…" : "Dar por resuelto"}
        </button>
        <button type="button" onClick={() => { setAbierto(false); setError(null); }} className="text-ink-soft hover:underline">Cancelar</button>
      </div>
    </div>
  );
}

function Resumen({ orden, ciclo, alModo, alCorregir, alAdjuntos, puedeRecibir, recibeDirecto, puedeFacturar, alCerrar, avisoPagnol, alCambio, pagnolOC, puedeAnunciar, alCambioPagnol }: {
  orden: Orden;
  ciclo: Ciclo;
  alModo: (m: Modo) => void;
  /** Abre una factura para cambiar qué líneas cubre, su N° o su monto. */
  alCorregir: (f: FacturaCiclo) => void;
  alAdjuntos: (a: { tabla: string; id: string; titulo: string }) => void;
  puedeRecibir: boolean;
  /** Puede anotar que lo recibió él mismo, fuera del ciclo normal (recepcion.directa). */
  recibeDirecto: boolean;
  puedeFacturar: boolean;
  alCerrar: () => void;
  avisoPagnol: AvisoPagnol;
  /** Releer todo tras reintentar o anular, con lo que haya que avisar. */
  alCambio: (aviso?: AvisoPagnol) => void;
  /** Modo de recepción de la empresa y si la OC se anunció a Pagnol (Fase 5 · B). */
  pagnolOC: { modo: "externa" | "pagnol"; anuncio: AnuncioDeOrden } | null;
  puedeAnunciar: boolean;
  alCambioPagnol: () => void;
}) {
  const [trabajando, setTrabajando] = useState<string | null>(null);
  const [anulando, setAnulando] = useState<string | null>(null);
  const [errorAnular, setErrorAnular] = useState<string | null>(null);
  /* Pagada de más o sin factura (0169): lo mismo que Pagos › Por revisar, de esta orden. */
  const porRevisar = useConsulta(() => cargarPagosPorRevisar(orden.id));
  const deLaOrdenEnPagnol = new Set(ciclo.lineas.filter((l) => l.pagnolMaterialId).map((l) => l.id));

  async function reintentar(id: string) {
    setTrabajando(id);
    const r = await informarRecepcionAPagnol(id);
    setTrabajando(null);
    alCambio(avisoDeResumen(r));
  }

  async function anular() {
    if (!anulando) return;
    setTrabajando(anulando);
    setErrorAnular(null);
    const anulada = ciclo.recepciones.find((x) => x.id === anulando);
    const r = await anularRecepcionConPagnol(anulando);
    if (!r.ok) {
      setTrabajando(null);
      return setErrorAnular(r.error);
    }
    /* Una fuera del ciclo le había descontado a Pagnol lo que esperaba: se le
       vuelve a pedir. Una línea que Pagnol ya canceló no se puede reabrir. */
    let texto = "Recepción anulada. Lo que se había informado a Pagnol quedó revertido.";
    let tono: "info" | "aviso" = "info";
    if ((anulada?.fueraDeCiclo || anulada?.segunFactura) && seRecibeEnPagnol && anulada.lineas.some((x) => deLaOrdenEnPagnol.has(x.itemId))) {
      const p = await anunciarOrdenAPagnol(orden.id, null);
      if (p.ok) texto = "Recepción anulada. Pagnol vuelve a esperar esas líneas.";
      else {
        tono = "aviso";
        texto = `Recepción anulada, pero Pagnol no volvió a esperar esas líneas: ${p.error}`;
      }
    }
    setTrabajando(null);
    setAnulando(null);
    alCambio({ tono, texto });
  }
  const nombre = new Map(ciclo.lineas.map((l) => [l.id, l.descripcion]));
  const sinRecibir = ciclo.lineas.reduce((t, l) => t + l.sinRecibir * l.precioUnitario, 0);
  const porFacturar = ciclo.lineas.reduce((t, l) => t + l.recibidaSinFacturar * l.precioUnitario, 0);
  const seRecibeEnPagnol = pagnolOC?.modo === "pagnol" && pagnolOC.anuncio.estado === "anunciada";
  /* Lo que falta y no es del catálogo de Pagnol se sigue recibiendo acá. */
  const hayPorRecibir = ciclo.lineas.some((l) => l.porRecibir > 0 && !(seRecibeEnPagnol && l.pagnolMaterialId));
  /* Fuera del ciclo se puede anotar cualquier línea que falte, también las que esperaba Pagnol. */
  const hayPorRecibirDirecto = orden.estado !== "borrador" && orden.estado !== "anulada" && ciclo.lineas.some((l) => l.porRecibir > 0);
  const hayFacturable = ciclo.lineas.some((l) => facturable(l) > 0);
  const hayCerrable = ciclo.lineas.some((l) => cerrable(l) > 0);
  const hayNc = ciclo.lineas.some((l) => l.sinRecibir > 0);

  return (
    <>
      <div className="px-6 pt-5">
        <dl className="grid gap-3 sm:grid-cols-4">
          <Cifra etiqueta="Neto de la orden" valor={orden.neto} nota={orden.acreditado + orden.cerrado > 0 ? "Ya descontado lo acreditado y cerrado" : undefined} />
          <Cifra etiqueta="Recibido" valor={orden.recibido} />
          <Cifra etiqueta="Facturado" valor={orden.facturado} nota={`${orden.facturas} ${orden.facturas === 1 ? "factura" : "facturas"}`} />
          <Cifra etiqueta="Pagado" valor={orden.pagado} />
        </dl>

        {pagnolOC?.modo === "pagnol" && orden.estado !== "borrador" && orden.estado !== "anulada" && (
          <div className="mt-4">
            <PanelPagnolDeOrden ordenId={orden.id} anuncio={pagnolOC.anuncio} puedeEscribir={puedeAnunciar} alCambiar={alCambioPagnol}
              lineas={ciclo.lineas.map((l) => ({ id: l.id, descripcion: l.descripcion, unidad: l.unidad, pedida: l.pedida, recibida: l.recibida, pagnolMaterialId: l.pagnolMaterialId }))} />
          </div>
        )}

        <div className="mt-4 flex flex-col gap-2">
          {avisoPagnol && <Aviso tono={avisoPagnol.tono}>{avisoPagnol.texto}</Aviso>}
          {porRevisar.estado.estado === "listo" && porRevisar.estado.datos.map((c) => (
            <AvisoPagoPorRevisar key={c.clave} caso={c} alCambiar={() => { porRevisar.recargar(); alCambio(); }} />
          ))}
          {sinRecibir > 0 && (
            <Aviso tono={orden.solicitarNc ? "critico" : "aviso"}>
              {formatearPesos(Math.round(sinRecibir))} facturados que no han llegado. La factura queda retenida hasta que llegue o
              venga la nota de crédito.{orden.solicitarNc && " Ya pasaron 5 días: corresponde solicitar la NC al proveedor."}
            </Aviso>
          )}
          {porFacturar > 0 && (
            <Aviso tono="info">{formatearPesos(Math.round(porFacturar))} recibidos que el proveedor todavía no factura.</Aviso>
          )}
        </div>
      </div>

      <div className="mt-5 overflow-x-auto px-6">
        <table className="w-full min-w-[46rem] border-collapse text-sm">
          <thead>
            <tr className="border-b border-mist text-left text-xs font-semibold uppercase tracking-[0.1em] text-ink-soft">
              <th className="py-2 pr-3">Línea</th>
              <th className="py-2 pr-3 text-right">Pedido</th>
              <th className="py-2 pr-3 text-right">Recibido</th>
              <th className="py-2 pr-3 text-right">Facturado</th>
              <th className="py-2 pr-3 text-right">NC</th>
              <th className="py-2 pr-3 text-right">Cerrado</th>
              <th className="py-2 text-right">Neto vigente</th>
            </tr>
          </thead>
          <tbody>
            {ciclo.lineas.map((l) => (
              <tr key={l.id} className="border-b border-mist last:border-0">
                <td className="py-2 pr-3">
                  <span className="block text-ink">{l.descripcion}</span>
                  <span className="text-xs text-ink-soft">{formatearPesosUnitario(l.precioUnitario)} / {l.unidad}</span>
                </td>
                <td className="py-2 pr-3 text-right tabular-nums">{formatearNumero(l.pedida)}</td>
                <td className={`py-2 pr-3 text-right tabular-nums ${l.recibida < l.vigente ? "text-alerta" : "text-ink"}`}>{formatearNumero(l.recibida)}</td>
                <td className={`py-2 pr-3 text-right tabular-nums ${l.sinRecibir > 0 ? "font-semibold text-peligro" : "text-ink"}`}>{formatearNumero(l.facturadaNeta)}</td>
                <td className="py-2 pr-3 text-right tabular-nums text-ink-soft">{l.acreditada ? formatearNumero(l.acreditada) : "—"}</td>
                <td className="py-2 pr-3 text-right tabular-nums text-ink-soft">{l.cerrada ? formatearNumero(l.cerrada) : "—"}</td>
                <td className="py-2 text-right font-semibold tabular-nums text-ink">{formatearPesos(Math.round(l.vigente * l.precioUnitario))}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      <div className="mt-6 grid gap-6 border-t border-mist px-6 py-5 md:grid-cols-2">
        <section>
          <h3 className="text-xs font-semibold uppercase tracking-[0.16em] text-ink-soft">Recepciones</h3>
          {ciclo.recepciones.length === 0 ? (
            <p className="mt-2 text-sm text-ink-soft">Todavía no llega nada.</p>
          ) : (
            <ul className="mt-2 flex flex-col gap-2">
              {ciclo.recepciones.map((r) => (
                <li key={r.id} className="rounded-xl border border-mist-deep p-3 text-sm">
                  <div className="flex items-start justify-between gap-3">
                    <span className="font-semibold text-ink">
                      {formatearFecha(r.fecha)} · {r.guia ? `Guía ${r.guia}` : "Sin guía"}
                    </span>
                    <button type="button" onClick={() => alAdjuntos({ tabla: "recepciones", id: r.id, titulo: `Recepción ${r.guia ?? formatearFecha(r.fecha)}` })}
                      className="shrink-0 text-xs font-semibold text-cyan-deep hover:underline">Respaldo</button>
                  </div>
                  <p className="mt-1 text-xs text-ink-soft">
                    {r.lineas.map((x) => `${formatearNumero(x.cantidad)} ${nombre.get(x.itemId) ?? x.itemId}`).join(" · ")}
                    {r.recibidoPor && ` — recibió ${r.recibidoPor}`}
                  </p>
                  {r.fueraDeCiclo && (
                    <p className="mt-1.5 rounded-lg bg-alerta-suave px-2.5 py-1.5 text-xs text-alerta">
                      <span className="font-semibold">Recibida fuera del ciclo normal.</span> {r.motivoFueraDeCiclo}
                    </p>
                  )}
                  {r.segunFactura && (
                    <div className="mt-1.5 rounded-lg bg-alerta-suave px-2.5 py-1.5 text-xs text-alerta">
                      <span className="font-semibold">Recibida según la factura.</span>{" "}
                      {r.confirmadaEn
                        ? `Confirmado que llegó${r.recibidoPor && r.recibidoPor !== "Según factura" ? ` (${r.recibidoPor})` : ""}.`
                        : "Nadie había registrado la recepción. Falta que quien lo pidió confirme que llegó."}
                      {!r.confirmadaEn && (puedeRecibir || recibeDirecto) && (
                        <ConfirmarSegunFactura recepcionId={r.id} ordenId={orden.id} alListo={(a) => alCambio(a)} />
                      )}
                    </div>
                  )}
                  {r.desdePagnol ? (
                    <p className="mt-1.5 text-xs font-semibold text-exito">Recibida en Pagnol ✓ · si algo no venía, se corrige allá y el cambio llega solo</p>
                  ) : r.fueraDeCiclo || r.segunFactura ? null : (
                    <EstadoEnPagnol recepcion={r} conPagnol={r.lineas.some((x) => deLaOrdenEnPagnol.has(x.itemId))}
                      trabajando={trabajando === r.id} alReintentar={() => reintentar(r.id)} />
                  )}
                  {(puedeRecibir || (recibeDirecto && r.fueraDeCiclo)) && !r.desdePagnol && (
                    <button type="button" onClick={() => { setErrorAnular(null); setAnulando(r.id); }}
                      className="mt-2 text-xs font-semibold text-peligro hover:underline">
                      Anular recepción
                    </button>
                  )}
                </li>
              ))}
            </ul>
          )}
        </section>

        <section>
          <h3 className="text-xs font-semibold uppercase tracking-[0.16em] text-ink-soft">Facturas y notas de crédito</h3>
          {ciclo.facturas.length === 0 ? (
            <p className="mt-2 text-sm text-ink-soft">El proveedor todavía no factura.</p>
          ) : (
            <ul className="mt-2 flex flex-col gap-2">
              {ciclo.facturas.map((f) => (
                <li key={f.id} className="rounded-xl border border-mist-deep p-3 text-sm">
                  <div className="flex items-start justify-between gap-3">
                    <span className="font-semibold text-ink">
                      Factura {f.documento} · {formatearPesos(f.neto)} neto
                    </span>
                    <div className="flex shrink-0 items-center gap-2">
                      {f.estadoPago !== "pagada" && f.cuotasPagadas > 0 ? (
                        <Chip tono="aviso">Pagada en parte · {f.cuotasPagadas} de {f.cuotas} cuotas</Chip>
                      ) : (
                        <Chip tono={f.estadoPago === "pagada" ? "bueno" : "neutro"}>{f.estadoPago === "pagada" ? "Pagada" : "Por pagar"}</Chip>
                      )}
                      {puedeFacturar && f.estadoPago !== "pagada" && f.cuotas === 0 && f.notas.length === 0 && (
                        <button type="button" onClick={() => alCorregir(f)}
                          className="text-xs font-semibold text-cyan-deep hover:underline">Corregir</button>
                      )}
                      <button type="button" onClick={() => alAdjuntos({ tabla: "compras", id: f.id, titulo: `Factura ${f.documento}` })}
                        className="text-xs font-semibold text-cyan-deep hover:underline">PDF</button>
                    </div>
                  </div>
                  <p className="mt-1 text-xs text-ink-soft">
                    {f.fechaFactura && `${formatearFecha(f.fechaFactura)} · `}
                    {f.lineas.map((x) => `${formatearNumero(x.cantidad)} ${nombre.get(x.itemId) ?? x.itemId}`).join(" · ")}
                  </p>
                  {ciclo.reclamos.filter((x) => x.compraId === f.id).map((x) => (
                    <div key={x.id} className={`mt-1.5 rounded-lg px-2.5 py-1.5 text-xs ${x.resueltoEn ? "bg-mist/40 text-ink-soft" : "bg-peligro-suave text-peligro"}`}>
                      <span className="font-semibold">{x.resueltoEn ? "Reclamo resuelto." : "No llegó lo facturado."}</span>{" "}
                      {x.reclamadoPor ?? "Alguien"} ({formatearFecha(x.creadoEn.slice(0, 10))}): «{x.motivo}»
                      {x.resueltoEn ? (
                        <span className="block">Resolvió {x.resueltoPor ?? "alguien"} el {formatearFecha(x.resueltoEn.slice(0, 10))}: {x.resolucion}</span>
                      ) : (puedeFacturar || puedeRecibir) && (
                        <ResolverReclamo reclamoId={x.id} alListo={() => alCambio({ tono: "info", texto: "Reclamo resuelto. Se le avisó a quien reclamó." })} />
                      )}
                    </div>
                  ))}
                  {f.notas.map((nc) => (
                    <p key={nc.id} className="mt-1.5 flex items-center justify-between gap-3 rounded-lg bg-mist/40 px-2.5 py-1.5 text-xs text-ink-soft">
                      <span>NC {nc.numero} · −{formatearPesos(nc.neto)} · {nc.lineas.map((x) => `${formatearNumero(x.cantidad)} ${nombre.get(x.itemId) ?? ""}`).join(" · ")}</span>
                      <button type="button" onClick={() => alAdjuntos({ tabla: "notas_credito", id: nc.id, titulo: `NC ${nc.numero}` })}
                        className="shrink-0 font-semibold text-cyan-deep hover:underline">PDF</button>
                    </p>
                  ))}
                </li>
              ))}
            </ul>
          )}
        </section>
      </div>

      <div className="flex flex-wrap items-center justify-between gap-3 border-t border-mist px-6 py-5">
        <div className="flex flex-wrap gap-2">
          {puedeRecibir && hayPorRecibir && <Accion destacada onClick={() => alModo("recibir")}>Registrar recepción</Accion>}
          {recibeDirecto && hayPorRecibirDirecto && (
            <Accion destacada={!(puedeRecibir && hayPorRecibir)} onClick={() => alModo("directa")}>Ya lo recibí yo</Accion>
          )}
          {puedeFacturar && hayFacturable && <Accion onClick={() => alModo("facturar")}>Agregar factura</Accion>}
          {puedeFacturar && hayNc && <Accion onClick={() => alModo("nc")}>Registrar nota de crédito</Accion>}
          {puedeFacturar && hayCerrable && !orden.estimado && <Accion onClick={() => alModo("cerrar")}>Cerrar saldo</Accion>}
          {/* OC de valor estimado (0153): el monto real lo fija el EDP final del proveedor. */}
          {puedeRecibir && orden.estimado && orden.estado !== "borrador" && orden.estado !== "anulada" && (
            <Accion destacada={orden.estimado.situacion === "por_liquidar"} onClick={() => alModo("liquidar")}>
              {orden.estimado.liquidadaEn ? "Corregir liquidación" : "Liquidar con el EDP"}
            </Accion>
          )}
        </div>
        <button type="button" onClick={alCerrar}
          className="rounded-full border border-mist-deep px-5 py-2.5 text-sm font-semibold text-ink-soft hover:border-ink hover:text-ink">
          Cerrar
        </button>
      </div>

      <Confirmacion abierto={anulando !== null} titulo="Anular recepción"
        detalle="Lo recibido deja de contar como llegado en esta orden. Si se informó a Pagnol, primero se revierte allá (el stock que entró y los activos que se crearon). Si Pagnol ya los entregó o movió, no se anula y hay que ajustarlo en Pagnol."
        error={errorAnular} procesando={trabajando !== null} alCancelar={() => setAnulando(null)} alConfirmar={anular} />
    </>
  );
}

/* ── Liquidar una OC de valor estimado con el EDP final (0153) ───────────── */

function FormLiquidar({ orden, ciclo, alVolver, alHecho }: { orden: Orden; ciclo: Ciclo; alVolver: () => void; alHecho: () => void }) {
  /* Qué línea es «mayor uso» de cuál: se pregunta aparte para no depender de la 0153 en el ciclo. */
  const [ajusteDe, setAjusteDe] = useState<Map<string, string> | null>(null);
  useEffect(() => {
    let vigente = true;
    void supabase.from("items_compra").select("id, ajuste_de").eq("orden_id", orden.id).then(({ data, error }) => {
      if (!vigente) return;
      const m = new Map<string, string>();
      if (!error) for (const r of (data ?? []) as { id: string; ajuste_de: string | null }[]) if (r.ajuste_de) m.set(r.id, r.ajuste_de);
      setAjusteDe(m);
    });
    return () => { vigente = false; };
  }, [orden.id]);

  if (!ajusteDe) return <p className="px-6 py-10 text-center text-sm text-ink-soft">Cargando…</p>;
  return <FormLiquidarListo orden={orden} ciclo={ciclo} ajusteDe={ajusteDe} alVolver={alVolver} alHecho={alHecho} />;
}

function FormLiquidarListo({ orden, ciclo, ajusteDe, alVolver, alHecho }: {
  orden: Orden; ciclo: Ciclo; ajusteDe: Map<string, string>; alVolver: () => void; alHecho: () => void;
}) {
  const originales = ciclo.lineas.filter((l) => !ajusteDe.has(l.id));
  const ajusteDeLinea = (id: string) => ciclo.lineas.find((l) => ajusteDe.get(l.id) === id);
  /** Lo pedido de verdad (sin lo acreditado) y lo que quedó si ya se liquidó. */
  const pedido = (l: LineaCiclo) => l.pedida - l.acreditada;
  const actual = (l: LineaCiclo) => (orden.estimado?.liquidadaEn ? l.vigente + (ajusteDeLinea(l.id)?.pedida ?? 0) : pedido(l));
  const [cantidades, setCantidades] = useState<Record<string, number>>(() => Object.fromEntries(originales.map((l) => [l.id, actual(l)])));
  const f = useFormulario({ fecha: new Date().toISOString().slice(0, 10), referencia: orden.estimado?.edpReferencia ?? "" });

  const estimado = Math.round(originales.reduce((t, l) => t + pedido(l) * l.precioUnitario, 0));
  const liquidado = Math.round(originales.reduce((t, l) => t + (cantidades[l.id] ?? 0) * l.precioUnitario, 0));
  const dif = liquidado - estimado;

  return (
    <form onSubmit={(e) => {
      e.preventDefault();
      if (originales.some((l) => !(cantidades[l.id] >= 0))) return f.setError("Anota lo que cobró el proveedor en cada línea (0 si no se usó).");
      f.enviar(() => liquidarOrdenEstimada(orden.id, originales.map((l) => ({ itemId: l.id, cantidad: cantidades[l.id] ?? 0 })), f.datos.fecha, f.datos.referencia), alHecho);
    }}>
      <Campos>
        <Ancho>
          <p className="text-sm leading-relaxed text-ink-soft">
            Anota, por línea, lo que cobró el proveedor en su <strong className="text-ink">estado de pago final</strong> (días, horas o unidades usadas de verdad).
            Si es menos de lo pedido, lo que sobra se cierra y deja de ser costo; si es más, la orden suma una línea «Mayor uso según EDP» al
            mismo precio, que es costo del mismo mes de la orden y se puede facturar. Lo liquidado queda recibido.
          </p>
        </Ancho>
        <CampoTexto etiqueta="N.º del estado de pago" marcador="EDP 12 / noviembre" {...f.campo("referencia")} />
        <CampoFecha etiqueta="Fecha del estado de pago" requerido {...f.campo("fecha")} />
        <Ancho>
          <div className="overflow-x-auto">
            <table className="w-full min-w-[34rem] border-collapse text-sm">
              <thead>
                <tr className="border-b border-mist text-left text-xs font-semibold uppercase tracking-[0.1em] text-ink-soft">
                  <th className="py-2 pr-3">Línea</th>
                  <th className="py-2 pr-3 text-right">En la OC</th>
                  <th className="w-32 py-2 pr-3 text-right">Cobrado en el EDP</th>
                  <th className="w-28 py-2 text-right">Neto</th>
                </tr>
              </thead>
              <tbody>
                {originales.map((l) => {
                  const c = cantidades[l.id] ?? 0;
                  const d = c - pedido(l);
                  return (
                    <tr key={l.id} className="border-b border-mist last:border-0">
                      <td className="py-2 pr-3 text-ink">
                        {l.descripcion}
                        {d !== 0 && (
                          <span className={`block text-xs ${d > 0 ? "text-alerta" : "text-exito"}`}>
                            {d > 0 ? `Mayor uso: +${formatearNumero(d)} ${l.unidad}` : `Se cierra: ${formatearNumero(-d)} ${l.unidad}`}
                          </span>
                        )}
                      </td>
                      <td className="py-2 pr-3 text-right tabular-nums text-ink-soft">{formatearNumero(pedido(l))} {l.unidad}</td>
                      <td className="py-2 pr-3">
                        <input type="number" min={0} step="any" aria-label={`Cobrado en el EDP: ${l.descripcion}`}
                          value={c} onChange={(e) => setCantidades({ ...cantidades, [l.id]: Math.max(0, Number(e.target.value) || 0) })}
                          className="w-full rounded-lg border border-mist-deep px-2.5 py-1.5 text-right text-sm tabular-nums text-ink focus:border-cyan focus:outline-none focus:ring-2 focus:ring-cyan/20" />
                      </td>
                      <td className="py-2 text-right tabular-nums text-ink">{formatearPesos(Math.round(c * l.precioUnitario))}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
          <p className="mt-3 text-right text-sm text-ink-soft">
            Estimado en la OC {formatearPesos(estimado)} · liquidado <strong className="tabular-nums text-ink">{formatearPesos(liquidado)}</strong>
            {dif !== 0 && <span className={dif > 0 ? "text-alerta" : "text-exito"}> ({dif > 0 ? "+" : "−"}{formatearPesos(Math.abs(dif))})</span>} neto
          </p>
        </Ancho>
      </Campos>
      <Pie error={f.error} guardando={f.guardando} alCancelar={alVolver} textoGuardar={orden.estimado?.liquidadaEn ? "Guardar la corrección" : "Liquidar"} />
    </form>
  );
}

/** Lo que se le informó a Pagnol de una recepción, en una línea. */
function EstadoEnPagnol({ recepcion, conPagnol, trabajando, alReintentar }: {
  recepcion: Ciclo["recepciones"][number];
  conPagnol: boolean;
  trabajando: boolean;
  alReintentar: () => void;
}) {
  if (!conPagnol) return null;
  const p = recepcion.pagnol;
  const listo = p !== null && p.total > 0 && p.enviados === p.total && p.errores.length === 0;
  if (listo) {
    return <p className="mt-1.5 text-xs font-semibold text-exito">Informado a Pagnol ✓ ({p.total} {p.total === 1 ? "registro" : "registros"})</p>;
  }
  return (
    <div className="mt-1.5 rounded-lg bg-alerta-suave px-2.5 py-1.5 text-xs text-alerta">
      <span className="font-semibold">{p ? `Pagnol: ${p.enviados} de ${p.total} informados` : "Pagnol: sin informar"}</span>
      {p?.errores.slice(0, 2).map((e) => <span key={e} className="block">{e}</span>)}
      <button type="button" onClick={alReintentar} disabled={trabajando}
        className="mt-1 block font-semibold text-cyan-deep hover:underline disabled:opacity-50">
        {trabajando ? "Informando…" : "Reintentar"}
      </button>
    </div>
  );
}

/** El resultado de informar a Pagnol, como aviso para la pantalla. */
function avisoDeResumen(r: Awaited<ReturnType<typeof informarRecepcionAPagnol>>): AvisoPagnol {
  if (!r.ok) return { tono: "aviso", texto: `La recepción quedó guardada, pero no se pudo informar a Pagnol: ${r.error}` };
  const { total, enviados, errores } = r.resumen;
  if (total === 0 && errores.length === 0) return null;
  if (errores.length === 0 && enviados === total) return { tono: "info", texto: `Informado a Pagnol: ${total} ${total === 1 ? "registro" : "registros"}.` };
  return { tono: "aviso", texto: `Pagnol: ${enviados} de ${total} informados. ${errores.slice(0, 2).join(" · ")} Puedes reintentar desde la recepción.` };
}

function Cifra({ etiqueta, valor, nota }: { etiqueta: string; valor: number; nota?: string }) {
  return (
    <div className="rounded-xl border border-mist-deep p-3">
      <dt className="text-xs font-semibold uppercase tracking-[0.12em] text-ink-soft">{etiqueta}</dt>
      <dd className="mt-1 font-display text-lg font-semibold tabular-nums text-ink">{formatearPesos(valor)}</dd>
      {nota && <dd className="mt-0.5 text-xs text-ink-soft">{nota}</dd>}
    </div>
  );
}

function Aviso({ tono, children }: { tono: "critico" | "aviso" | "info"; children: React.ReactNode }) {
  const clases = {
    critico: "bg-peligro-suave text-peligro",
    aviso: "bg-alerta-suave text-alerta",
    info: "bg-cyan/10 text-cyan-deep",
  }[tono];
  return <p className={`rounded-xl px-4 py-2.5 text-sm font-medium ${clases}`}>{children}</p>;
}

function Accion({ onClick, destacada = false, children }: { onClick: () => void; destacada?: boolean; children: React.ReactNode }) {
  return (
    <button type="button" onClick={onClick}
      className={destacada
        ? "rounded-full bg-cyan-deep px-5 py-2.5 text-sm font-semibold text-white hover:bg-cyan-hondo"
        : "rounded-full border border-cyan px-5 py-2.5 text-sm font-semibold text-cyan-deep hover:bg-cyan/5"}>
      {children}
    </button>
  );
}

/* ── Cantidades por línea, para los cuatro formularios ────────────────────── */

/**
 * La tabla de "cuánto de cada línea". Arranca con lo que corresponde en cada
 * caso —lo que falta por llegar, lo recibido sin facturar…— y deja corregirlo
 * hasta un máximo, que es la misma regla que después revisa la base.
 */
function CantidadesPorLinea({ lineas, cantidades, alCambiar, maximo, columna, sinMontos = false }: {
  lineas: LineaCiclo[];
  cantidades: Record<string, number>;
  alCambiar: (c: Record<string, number>) => void;
  maximo: (l: LineaCiclo) => number;
  /** El nombre de la columna que se llena: "Llegó", "Factura", "Acredita", "Cierra". */
  columna: string;
  /** Sin la columna Neto ni el total: para quien recibe desde su solicitud. */
  sinMontos?: boolean;
}) {
  const visibles = lineas.filter((l) => maximo(l) > 0);
  const neto = visibles.reduce((t, l) => t + (cantidades[l.id] ?? 0) * l.precioUnitario, 0);
  const marcadas = visibles.filter((l) => (cantidades[l.id] ?? 0) > 0).length;
  // Marcar una línea la toma entera (hasta su máximo); la cantidad se puede bajar a mano para una parcial.
  const marcar = (l: LineaCiclo, si: boolean) => alCambiar({ ...cantidades, [l.id]: si ? maximo(l) : 0 });
  const todas = (si: boolean) => alCambiar({ ...cantidades, ...Object.fromEntries(visibles.map((l) => [l.id, si ? maximo(l) : 0])) });
  return (
    <Ancho>
      <div className="mb-2 flex flex-wrap items-center gap-3 text-sm text-ink-soft">
        <span>{marcadas} de {visibles.length} {visibles.length === 1 ? "línea" : "líneas"} en esta {columna === "Factura" ? "factura" : "operación"}</span>
        <button type="button" onClick={() => todas(true)} className="font-semibold text-cyan-deep hover:underline">Marcar todas</button>
        <button type="button" onClick={() => todas(false)} className="font-semibold text-cyan-deep hover:underline">Quitar todas</button>
      </div>
      <div className="overflow-x-auto">
        <table className="w-full min-w-[34rem] border-collapse text-sm">
          <thead>
            <tr className="border-b border-mist text-left text-xs font-semibold uppercase tracking-[0.1em] text-ink-soft">
              <th className="w-8 py-2 pr-2"><span className="sr-only">Incluir</span></th>
              <th className="py-2 pr-3">Línea</th>
              <th className="py-2 pr-3 text-right">Hasta</th>
              <th className="w-28 py-2 pr-3 text-right">{columna}</th>
              {!sinMontos && <th className="w-28 py-2 text-right">Neto</th>}
            </tr>
          </thead>
          <tbody>
            {visibles.map((l) => (
              <tr key={l.id} className="border-b border-mist last:border-0">
                <td className="py-2 pr-2">
                  <input type="checkbox" aria-label={`Incluir: ${l.descripcion}`} checked={(cantidades[l.id] ?? 0) > 0}
                    onChange={(e) => marcar(l, e.target.checked)} className="h-4 w-4 accent-cyan" />
                </td>
                <td className="py-2 pr-3 text-ink">{l.descripcion}</td>
                <td className="py-2 pr-3 text-right tabular-nums text-ink-soft">{formatearNumero(maximo(l))} {l.unidad}</td>
                <td className="py-2 pr-3">
                  <input type="number" min={0} max={maximo(l)} step="any"
                    aria-label={`${columna}: ${l.descripcion}`}
                    value={cantidades[l.id] ?? 0}
                    onChange={(e) => alCambiar({ ...cantidades, [l.id]: Math.max(0, Number(e.target.value) || 0) })}
                    className="w-full rounded-lg border border-mist-deep px-2.5 py-1.5 text-right text-sm tabular-nums text-ink focus:border-cyan focus:outline-none focus:ring-2 focus:ring-cyan/20" />
                </td>
                {!sinMontos && <td className="py-2 text-right tabular-nums text-ink">{formatearPesos(Math.round((cantidades[l.id] ?? 0) * l.precioUnitario))}</td>}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {!sinMontos && (
        <p className="mt-2 text-right text-sm text-ink-soft">
          Neto según la orden: <strong className="tabular-nums text-ink">{formatearPesos(Math.round(neto))}</strong>
        </p>
      )}
    </Ancho>
  );
}

function inicialDe(lineas: LineaCiclo[], cuanto: (l: LineaCiclo) => number) {
  return Object.fromEntries(lineas.map((l) => [l.id, cuanto(l)]));
}

/** Lo que se manda a la base, o el error si algo se pasa del máximo. */
function lineasAEnviar(lineas: LineaCiclo[], cantidades: Record<string, number>, maximo: (l: LineaCiclo) => number) {
  const exceso = lineas.find((l) => (cantidades[l.id] ?? 0) > maximo(l) + 1e-9);
  if (exceso) return { error: `«${exceso.descripcion}» admite hasta ${formatearNumero(maximo(exceso))} ${exceso.unidad}.` };
  const filas = lineas
    .filter((l) => (cantidades[l.id] ?? 0) > 0)
    .map((l) => ({ item_id: l.id, cantidad: cantidades[l.id] }));
  if (filas.length === 0) return { error: "Anota la cantidad de al menos una línea." };
  return { filas };
}

const netoDe = (lineas: LineaCiclo[], cantidades: Record<string, number>) =>
  Math.round(lineas.reduce((t, l) => t + (cantidades[l.id] ?? 0) * l.precioUnitario, 0));

/* ── Recepción ────────────────────────────────────────────────────────────── */

const LARGO_MINIMO_MOTIVO = 10;

function FormRecepcion({ orden, ciclo, directa = false, seRecibeEnPagnol = false, sinMontos = false, motivoInicial = "", alVolver, alHecho }: {
  orden: Orden;
  ciclo: Ciclo;
  /** «Ya lo recibí yo»: fuera del ciclo normal, con motivo; no entra a un pañol de Pagnol. */
  directa?: boolean;
  /** La OC está anunciada a Pagnol: lo recibido directo se le descuenta de lo que espera. */
  seRecibeEnPagnol?: boolean;
  /** Sin precios ni netos: lo abre quien pidió, desde su solicitud. */
  sinMontos?: boolean;
  motivoInicial?: string;
  alVolver: () => void;
  alHecho: (aviso?: AvisoPagnol) => void;
}) {
  const usuario = useUsuario();
  const f = useFormulario({ fecha: hoy(), guia: "", recibidoPor: usuario.nombre, observaciones: "" });
  const [motivo, setMotivo] = useState(motivoInicial);
  const [cantidades, setCantidades] = useState(() => inicialDe(ciclo.lineas, (l) => l.porRecibir));
  const maximo = (l: LineaCiclo) => l.porRecibir;

  /* Si alguna línea por recibir es del catálogo de Pagnol, se elige a qué
     pañol entra. Es opcional: sin pañol, entra sin pañol asignado. */
  const conPagnol = !directa && ciclo.lineas.some((l) => l.pagnolMaterialId && l.porRecibir > 0);
  const [panoles, setPanoles] = useState<PanolPagnol[] | null>(null);
  const [errorPanoles, setErrorPanoles] = useState<string | null>(null);
  const [panolId, setPanolId] = useState("");
  useEffect(() => {
    if (!conPagnol) return;
    let vigente = true;
    listarPanolesDePagnol().then((r) => {
      if (!vigente) return;
      if (r.ok) setPanoles(r.datos);
      else setErrorPanoles(r.error);
    });
    return () => {
      vigente = false;
    };
  }, [conPagnol]);

  return (
    <form onSubmit={(e) => {
      e.preventDefault();
      const r = lineasAEnviar(ciclo.lineas, cantidades, maximo);
      if (r.error) return f.setError(r.error);
      if (directa && motivo.trim().length < LARGO_MINIMO_MOTIVO) {
        return f.setError("Cuenta por qué lo recibiste por fuera del ciclo normal (al menos 10 caracteres).");
      }
      let aviso: AvisoPagnol = null;
      f.enviar(async () => {
        if (directa) {
          await registrarRecepcion({ ordenId: orden.id, ...f.datos, lineas: r.filas!, fueraDeCiclo: { motivo: motivo.trim() } });
          /* No entra stock a Pagnol (no pasó por un pañol): solo se le avisa que deje de esperarlo. */
          const esperabaPagnol = seRecibeEnPagnol && r.filas!.some((x) => ciclo.lineas.find((l) => l.id === x.item_id)?.pagnolMaterialId);
          if (esperabaPagnol) {
            const p = await anunciarOrdenAPagnol(orden.id, null);
            aviso = p.ok
              ? { tono: "info", texto: "Recepción guardada. Pagnol ya no espera lo que recibiste: se descontó de la compra anunciada al pañol." }
              : { tono: "aviso", texto: `La recepción quedó guardada, pero Pagnol sigue esperando esas líneas: ${p.error} Avísale al pañolero para que no las reciba de nuevo.` };
          }
          return;
        }
        const id = await registrarRecepcion({ ordenId: orden.id, ...f.datos, lineas: r.filas!, panolId: panolId || null });
        // Pagnol va después: si falla, la recepción en Valar ya quedó y se reintenta.
        const llevaPagnol = r.filas!.some((x) => ciclo.lineas.find((l) => l.id === x.item_id)?.pagnolMaterialId);
        if (llevaPagnol) aviso = avisoDeResumen(await informarRecepcionAPagnol(id));
      }, () => alHecho(aviso));
    }}>
      <Campos>
        {directa && (
          <Ancho>
            <p className="rounded-xl bg-mist/50 px-4 py-3 text-sm leading-relaxed text-ink-soft">
              Para lo que pediste y te llegó a ti sin pasar por logística ni por el pañol: lo retiraste en el proveedor, te lo
              entregaron en faena… Queda anotado con tu nombre y el motivo, la orden lo da por recibido
              {seRecibeEnPagnol ? " y Pagnol deja de esperarlo. No entra al stock de ningún pañol." : "."}
            </p>
          </Ancho>
        )}
        <CampoFecha etiqueta={directa ? "Fecha en que lo recibiste" : "Fecha de llegada"} requerido {...f.campo("fecha")} />
        <CampoTexto etiqueta="N° de guía de despacho" ayuda="El respaldo de que llegó. La guía escaneada se adjunta después." {...f.campo("guia")} />
        <CampoTexto etiqueta="Recibió" {...f.campo("recibidoPor")} />
        {directa ? (
          <Ancho>
            <label className="block text-sm font-semibold text-ink" htmlFor="motivo-fuera-de-ciclo">
              ¿Por qué se recibe por aquí y no por el ciclo normal? <span className="text-peligro">*</span>
            </label>
            <textarea id="motivo-fuera-de-ciclo" rows={2} required value={motivo} onChange={(e) => setMotivo(e.target.value)}
              placeholder="Ej.: lo retiré yo en el proveedor y lo llevé directo a faena."
              className="mt-2 w-full rounded-xl border border-mist-deep bg-white px-4 py-3 text-sm text-ink outline-none focus:border-cyan focus:ring-2 focus:ring-cyan/20" />
            <span className="mt-1.5 block text-xs text-ink-soft">Obligatorio. Queda a la vista en la recepción de esta orden.</span>
          </Ancho>
        ) : (
          <CampoTexto etiqueta="Observaciones" {...f.campo("observaciones")} />
        )}
        {conPagnol && (
          <Ancho>
            <label className="block text-sm font-semibold text-ink" htmlFor="panol-destino">Pañol de destino en Pagnol</label>
            <select id="panol-destino" value={panolId} onChange={(e) => setPanolId(e.target.value)}
              className="mt-2 w-full rounded-xl border border-mist-deep bg-white px-4 py-3 text-sm text-ink">
              <option value="">{panoles === null && !errorPanoles ? "Cargando pañoles…" : "Sin pañol asignado"}</option>
              {(panoles ?? []).map((p) => <option key={p.id} value={p.id}>{p.nombre}{p.ubicacion ? ` · ${p.ubicacion}` : ""}</option>)}
            </select>
            <span className="mt-1.5 block text-xs text-ink-soft">
              {errorPanoles ?? "Las herramientas y equipos se crean en Pagnol como activos, uno por unidad; los consumibles suman a su stock."}
            </span>
          </Ancho>
        )}
        <CantidadesPorLinea lineas={ciclo.lineas} cantidades={cantidades} alCambiar={setCantidades} maximo={maximo} columna="Llegó" sinMontos={sinMontos} />
      </Campos>
      <Pie error={f.error} guardando={f.guardando} alCancelar={alVolver} textoGuardar={directa ? "Dar por recibido" : "Registrar recepción"} />
    </form>
  );
}

/* ── Factura ──────────────────────────────────────────────────────────────── */

function FormFactura({ orden, ciclo, factura, sugerida, seRecibeEnPagnol = false, alVolver, alHecho }: {
  orden: Orden; ciclo: Ciclo; factura?: FacturaCiclo; sugerida?: FacturaSugerida;
  /** La OC está anunciada a Pagnol: lo que la factura da por recibido se le descuenta de lo que espera (0163). */
  seRecibeEnPagnol?: boolean;
  alVolver: () => void; alHecho: (aviso?: AvisoPagnol) => void;
}) {
  const plazo = diasDe(orden.condicionesPago);
  // Parte sin nada marcado: la factura trae solo algunas líneas, y se marcan las que trae.
  // Si todas partieran marcadas, la primera factura se llevaría la orden entera y no quedaría cómo agregar las demás.
  // Al corregir, parte con lo que la factura ya cubre; y cada línea puede subir hasta lo que cubre + lo que aún no se factura.
  const propias = new Map((factura?.lineas ?? []).map((x) => [x.itemId, x.cantidad]));
  const maximo = (l: LineaCiclo) => facturable(l) + (propias.get(l.id) ?? 0);
  /* Con una factura del SII a la vista: si su neto es justo lo que falta facturar de la orden, parten marcadas
     todas las líneas; si no (factura parcial), se marcan las que cubre. */
  const todasLasFacturables = inicialDe(ciclo.lineas, (l) => facturable(l));
  const sugeridaCalza = !!sugerida && !factura && Math.abs(netoDe(ciclo.lineas, todasLasFacturables) - sugerida.neto) <= 2;
  const [cantidades, setCantidades] = useState(() => (sugeridaCalza ? todasLasFacturables : inicialDe(ciclo.lineas, (l) => propias.get(l.id) ?? 0)));
  const sugerido = netoDe(ciclo.lineas, cantidades);
  const fechaSugerida = sugerida?.fechaFactura ?? hoy();
  const f = useFormulario(factura
    ? { documento: factura.documento, fechaFactura: factura.fechaFactura ?? hoy(), vencimiento: factura.vencimiento ?? "", neto: factura.neto, iva: factura.iva }
    : sugerida
      ? { documento: sugerida.documento, fechaFactura: fechaSugerida, vencimiento: sugerida.vencimiento ?? sumarDias(fechaSugerida, plazo), neto: sugerida.neto, iva: sugerida.iva }
      : { documento: "", fechaFactura: hoy(), vencimiento: sumarDias(hoy(), plazo), neto: sugerido, iva: ivaDe(sugerido) });
  // Una factura que se corrige conserva su monto hasta que se toque una línea: ahí sigue a las líneas, salvo que se escriba otro.
  // La que viene del SII también: su monto es el que dice el documento.
  const [netoTocado, setNetoTocado] = useState(!!sugerida);
  // El IVA no se escribe: el 19% del neto, o nada si la factura es exenta.
  // Una orden sin IVA (exámenes médicos, capacitación) llega facturada exenta.
  const [exento, setExento] = useState(factura ? factura.neto > 0 && factura.iva === 0 : sugerida ? sugerida.neto > 0 && sugerida.iva === 0 : orden.neto > 0 && orden.total === orden.neto);
  const netoLineas = netoDe(ciclo.lineas, cantidades);
  /* Antes de guardar, si esta factura ya está cargada en otro lado (0151): solo avisa. */
  const parecidos = useAvisoParecidos();
  const noLlegado = ciclo.lineas.reduce((t, l) => t + Math.max(0, (cantidades[l.id] ?? 0) - l.recibidaSinFacturar) * l.precioUnitario, 0);

  function cambiarCantidades(c: Record<string, number>) {
    setCantidades(c);
    // Mientras no se escriba el neto a mano, sigue a las líneas.
    if (!netoTocado) {
      const neto = netoDe(ciclo.lineas, c);
      f.setDatos((d) => ({ ...d, neto, iva: ivaDe(neto) }));
    }
  }

  return (
    <>
    <form onSubmit={(e) => {
      e.preventDefault();
      const r = lineasAEnviar(ciclo.lineas, cantidades, maximo);
      if (r.error) return f.setError(r.error);
      const documento = [{
        clave: "factura", proveedorId: orden.proveedorId, nombre: orden.proveedor, documento: f.datos.documento,
        total: f.datos.neto + ivaDe(f.datos.neto, !exento), fecha: f.datos.fechaFactura,
      }];
      if (factura) {
        return void parecidos.revisarYGuardar(documento, factura.id, () => f.enviar(() => corregirFacturaOC({
          compraId: factura.id, documento: f.datos.documento,
          fechaFactura: f.datos.fechaFactura, vencimiento: f.datos.vencimiento || null,
          neto: f.datos.neto, iva: ivaDe(f.datos.neto, !exento), lineas: r.filas!,
        }).then(() => undefined), alHecho));
      }
      /* Lo que cobra y no había llegado queda recibido «según factura» (0163, lo hace la base).
         Si eran líneas que Pagnol esperaba, se le pide que deje de esperarlas. */
      const esperabaPagnol = seRecibeEnPagnol && r.filas!.some((x) => {
        const l = ciclo.lineas.find((y) => y.id === x.item_id);
        return !!l?.pagnolMaterialId && x.cantidad > l.recibidaSinFacturar;
      });
      let aviso: AvisoPagnol = null;
      void parecidos.revisarYGuardar(documento, null, () => f.enviar(async () => {
        await registrarFacturaOC({
          ordenId: orden.id, contratoId: orden.contratoId, documento: f.datos.documento,
          fechaFactura: f.datos.fechaFactura, vencimiento: f.datos.vencimiento || null,
          neto: f.datos.neto, iva: ivaDe(f.datos.neto, !exento), lineas: r.filas!,
        });
        if (esperabaPagnol) {
          const p = await anunciarOrdenAPagnol(orden.id, null);
          if (!p.ok) aviso = { tono: "aviso", texto: `La factura quedó registrada, pero Pagnol sigue esperando esas líneas: ${p.error} Avísale al pañolero para que no las reciba de nuevo.` };
        }
      }, () => alHecho(aviso)));
    }}>
      <Campos>
        <CampoTexto etiqueta="N° de factura" requerido {...f.campo("documento")} />
        <CampoFecha etiqueta="Fecha de la factura" requerido valor={f.datos.fechaFactura}
          alCambiar={(v) => f.setDatos((d) => ({ ...d, fechaFactura: v, vencimiento: v ? sumarDias(v, plazo) : d.vencimiento }))} />
        <CampoFecha etiqueta="Vence" ayuda={`${plazo} días desde la factura, según la forma de pago de la orden.`} {...f.campo("vencimiento")} />
        <div />
        <CantidadesPorLinea lineas={ciclo.lineas} cantidades={cantidades} alCambiar={cambiarCantidades} maximo={maximo} columna="Factura" />
        {noLlegado > 0 && (
          <Ancho>
            <Aviso tono="aviso">
              Esta factura cobra {formatearPesos(Math.round(noLlegado))} que nadie ha registrado como recibido. Como el proveedor ya
              lo factura, queda recibido «según factura» y se le pregunta a quien lo pidió si de verdad llegó. Si dice que no, la
              factura vuelve a quedar retenida hasta la nota de crédito.
            </Aviso>
          </Ancho>
        )}
        <CampoDinero etiqueta="Neto de la factura" requerido
          ayuda={f.datos.neto !== netoLineas ? `Según la orden serían ${formatearPesos(netoLineas)}. Se guarda lo que dice la factura.` : "Como dice la factura."}
          valor={f.datos.neto} alCambiar={(v) => { setNetoTocado(true); f.setDatos((d) => ({ ...d, neto: v, iva: ivaDe(v) })); }} />
        <ResumenIva neto={f.datos.neto} afecto={!exento} alCambiarAfecto={(v) => setExento(!v)} />
      </Campos>
      <Pie error={f.error} guardando={f.guardando || parecidos.revisando} alCancelar={alVolver} textoGuardar={factura ? "Guardar cambios" : "Registrar factura"} />
    </form>
    {parecidos.aviso}
    </>
  );
}

/* ── Nota de crédito ──────────────────────────────────────────────────────── */

function FormNotaCredito({ ciclo, alVolver, alHecho }: { ciclo: Ciclo; alVolver: () => void; alHecho: () => void }) {
  const porId = new Map(ciclo.lineas.map((l) => [l.id, l]));
  // Las facturas que cobran algo que no llegó: son las que piden NC.
  const candidatas = ciclo.facturas.filter((fa) => fa.lineas.some((x) => (porId.get(x.itemId)?.sinRecibir ?? 0) > 0));
  const opciones = candidatas.length > 0 ? candidatas : ciclo.facturas;
  const [facturaId, setFacturaId] = useState(opciones[0]?.id ?? "");
  const factura = ciclo.facturas.find((x) => x.id === facturaId) ?? null;

  /* Lo que se puede acreditar de cada línea con ESTA factura: lo que cobró,
     menos lo que sus NC anteriores ya acreditaron. */
  const maximo = (l: LineaCiclo) => maximoNc(factura, l);
  const [cantidades, setCantidades] = useState(() => inicialDe(ciclo.lineas, (l) => Math.min(l.sinRecibir, maximoNc(factura, l))));
  const neto = netoDe(ciclo.lineas, cantidades);
  const f = useFormulario({ numero: "", fecha: hoy(), observaciones: "" });

  function elegir(id: string) {
    setFacturaId(id);
    const fa = ciclo.facturas.find((x) => x.id === id) ?? null;
    setCantidades(inicialDe(ciclo.lineas, (l) => Math.min(l.sinRecibir, maximoNc(fa, l))));
  }

  return (
    <form onSubmit={(e) => {
      e.preventDefault();
      if (!factura) return f.setError("Elige la factura que corrige.");
      const r = lineasAEnviar(ciclo.lineas, cantidades, maximo);
      if (r.error) return f.setError(r.error);
      f.enviar(() => registrarNotaCredito({
        compraId: factura.id, numero: f.datos.numero, fecha: f.datos.fecha,
        neto, iva: ivaDe(neto), observaciones: f.datos.observaciones, lineas: r.filas!,
      }).then(() => undefined), alHecho);
    }}>
      <Campos>
        <Ancho>
          <label className="block text-sm font-semibold text-ink" htmlFor="nc-factura">Factura que corrige</label>
          <select id="nc-factura" value={facturaId} onChange={(e) => elegir(e.target.value)}
            className="mt-2 w-full rounded-xl border border-mist-deep bg-white px-4 py-3 text-sm text-ink">
            {opciones.map((fa) => <option key={fa.id} value={fa.id}>Factura {fa.documento} · {formatearPesos(fa.neto)} neto</option>)}
          </select>
        </Ancho>
        <CampoTexto etiqueta="N° de nota de crédito" requerido {...f.campo("numero")} />
        <CampoFecha etiqueta="Fecha" requerido {...f.campo("fecha")} />
        <CantidadesPorLinea lineas={ciclo.lineas} cantidades={cantidades} alCambiar={setCantidades} maximo={maximo} columna="Acredita" />
        <Ancho>
          <p className="rounded-xl bg-mist/50 px-4 py-3 text-sm text-ink-soft">
            La NC acredita <strong className="text-ink">{formatearPesos(neto)}</strong> netos más IVA. Se descuenta de lo que se le
            paga al proveedor y deja de ser costo del contrato.
          </p>
        </Ancho>
        <Ancho><CampoTexto etiqueta="Observaciones" {...f.campo("observaciones")} /></Ancho>
      </Campos>
      <Pie error={f.error} guardando={f.guardando} alCancelar={alVolver} textoGuardar="Registrar nota de crédito" />
    </form>
  );
}

function maximoNc(factura: FacturaCiclo | null, l: LineaCiclo) {
  if (!factura) return 0;
  const cobrado = factura.lineas.find((x) => x.itemId === l.id)?.cantidad ?? 0;
  const acreditado = factura.notas.reduce((t, nc) => t + (nc.lineas.find((x) => x.itemId === l.id)?.cantidad ?? 0), 0);
  return Math.max(0, cobrado - acreditado);
}

/* ── Cerrar saldo ─────────────────────────────────────────────────────────── */

function FormCierre({ ciclo, alVolver, alHecho }: { ciclo: Ciclo; alVolver: () => void; alHecho: () => void }) {
  const [cantidades, setCantidades] = useState(() => inicialDe(ciclo.lineas, cerrable));
  const f = useFormulario({});
  const neto = netoDe(ciclo.lineas, cantidades);

  return (
    <form onSubmit={(e) => {
      e.preventDefault();
      const r = lineasAEnviar(ciclo.lineas, cantidades, cerrable);
      if (r.error) return f.setError(r.error);
      f.enviar(() => cerrarSaldo(ciclo.lineas.map((linea) => ({ linea, cantidad: cantidades[linea.id] ?? 0 }))), alHecho);
    }}>
      <Campos>
        <Ancho>
          <p className="text-sm leading-relaxed text-ink-soft">
            Lo que no llegó ni se facturó y ya no va a llegar. Al cerrarlo, la orden deja de esperarlo y{" "}
            <strong className="text-ink">{formatearPesos(neto)}</strong> dejan de ser costo del contrato.
          </p>
        </Ancho>
        <CantidadesPorLinea lineas={ciclo.lineas} cantidades={cantidades} alCambiar={setCantidades} maximo={cerrable} columna="Cierra" />
      </Campos>
      <Pie error={f.error} guardando={f.guardando} alCancelar={alVolver} textoGuardar="Cerrar saldo" />
    </form>
  );
}
