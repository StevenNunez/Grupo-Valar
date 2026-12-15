"use client";

import { useEffect, useState } from "react";
import { Chip } from "../ui/Chip";
import { DialogoAdjuntos } from "../ui/Adjuntos";
import { Encabezado } from "../ui/Vista";
import { CicloOrden } from "../CicloOrden";
import { ConfirmarSegunFactura } from "../ConfirmarSegunFactura";
import { mensajeParaPersona } from "@/lib/errores";
import { formatearFecha, formatearNumero } from "@/lib/formato";
import { useRetardado } from "@/lib/lista-servidor";
import { usePuede } from "@/lib/sesion";
import {
  cargarOrdenesPorRecibir, cargarRecepcionesPorConfirmar, ultimaRecepcionDeOrden,
  type Orden, type RecepcionPorConfirmar,
} from "@/lib/ordenes";

/**
 * Abastecimiento → Por recibir (15-12-2026).
 *
 * El lugar de quien recibe lo comprado: quien retira en tienda (Edinson, Jean…)
 * y quien pidió. Pensado para el teléfono.
 *
 *  · «¿Te llegó?»: lo que una factura dio por recibido porque nadie lo anotó
 *    (0163). Se confirma o se avisa que no llegó.
 *  · «Por recibir»: las OC enviadas que esperan algo. «Lo recibí» lo da por
 *    recibido con su nombre y, al terminar, pide la foto de la guía o la factura.
 */

const esRetiro = (o: Orden) => /retir/i.test(o.lugarEntrega ?? "");

type Aviso = { tono: "info" | "aviso"; texto: string } | null;

export function VistaPorRecibir() {
  const registraRecepcion = usePuede("recepcion.registrar");
  const recibeDirecto = usePuede("recepcion.directa");
  const cargaGestion = usePuede("gestion.editar");
  const puedeRecibir = registraRecepcion || cargaGestion;

  const [version, setVersion] = useState(0);
  const [aviso, setAviso] = useState<Aviso>(null);

  const [porConfirmar, setPorConfirmar] = useState<RecepcionPorConfirmar[] | null>(null);
  const [errorConfirmar, setErrorConfirmar] = useState<string | null>(null);
  useEffect(() => {
    let vigente = true;
    cargarRecepcionesPorConfirmar()
      .then((r) => vigente && setPorConfirmar(r))
      .catch((e) => vigente && setErrorConfirmar(mensajeParaPersona(e, "VistaPorRecibir")));
    return () => { vigente = false; };
  }, [version]);

  const [texto, setTexto] = useState("");
  const buscado = useRetardado(texto);
  const [ordenes, setOrdenes] = useState<{ ordenes: Orden[]; hayMas: boolean } | null>(null);
  const [errorOrdenes, setErrorOrdenes] = useState<string | null>(null);
  const [soloRetiro, setSoloRetiro] = useState(false);
  useEffect(() => {
    let vigente = true;
    cargarOrdenesPorRecibir(buscado)
      .then((r) => { if (vigente) { setOrdenes(r); setErrorOrdenes(null); } })
      .catch((e) => vigente && setErrorOrdenes(mensajeParaPersona(e, "VistaPorRecibir")));
    return () => { vigente = false; };
  }, [buscado, version]);

  const [recibiendo, setRecibiendo] = useState<Orden | null>(null);
  const [foto, setFoto] = useState<{ id: string; numero: string } | null>(null);

  const refrescar = () => setVersion((v) => v + 1);
  const lista = (ordenes?.ordenes ?? []).filter((o) => !soloRetiro || esRetiro(o));
  const puedeRecibirAlgo = puedeRecibir || recibeDirecto;

  async function recibido(o: Orden, a: Aviso) {
    setAviso(a ?? { tono: "info", texto: `Listo: ${o.numero} quedó como recibida por ti.` });
    refrescar();
    const id = await ultimaRecepcionDeOrden(o.id);
    if (id) setFoto({ id, numero: o.numero });
  }

  return (
    <>
      <Encabezado
        titulo="Por recibir"
        descripcion="Lo comprado que alguien tiene que dar por recibido. Si lo retiraste o te llegó, márcalo aquí y sube la foto de la guía o la factura."
      />

      {aviso && (
        <p className={`mb-4 rounded-xl px-4 py-3 text-sm font-medium ${aviso.tono === "aviso" ? "bg-alerta-suave text-alerta" : "bg-cyan/10 text-cyan-deep"}`}>
          {aviso.texto}
        </p>
      )}

      {/* ¿Te llegó? — lo que dio por recibido una factura */}
      {(errorConfirmar || (porConfirmar && porConfirmar.length > 0)) && (
        <section className="mb-6 rounded-2xl border border-alerta/40 bg-white">
          <div className="border-b border-mist px-5 py-4">
            <h2 className="font-display text-lg font-semibold text-ink">¿Te llegó?</h2>
            <p className="mt-1 text-sm text-ink-soft">
              El proveedor ya lo facturó y nadie había anotado que llegó, así que quedó recibido «según factura». Confirma que
              llegó, o avisa si algo faltó: la factura se retiene y se pide la nota de crédito.
            </p>
          </div>
          {errorConfirmar ? (
            <p role="alert" className="px-5 py-4 text-sm text-peligro">{errorConfirmar}</p>
          ) : (
            <ul className="divide-y divide-mist">
              {porConfirmar!.map((r) => (
                <li key={r.id} className="px-5 py-4 text-sm">
                  <p className="text-ink">
                    <span className="font-semibold">{r.numero}</span> · {r.proveedor}
                    <span className="text-ink-soft"> · {r.contratoId}</span>
                  </p>
                  <p className="mt-0.5 text-xs text-ink-soft">
                    Facturado el {formatearFecha(r.fecha)}
                    {r.retira ? ` · retira ${r.retira}` : ""}
                    {r.solicitadoPor ? ` · pidió ${r.solicitadoPor}` : ""}
                  </p>
                  <p className="mt-1.5 text-xs text-ink">
                    {r.lineas.map((l) => `${formatearNumero(l.cantidad)} ${l.unidad} ${l.descripcion}`).join(" · ")}
                  </p>
                  <ConfirmarSegunFactura recepcionId={r.id} ordenId={r.ordenId} alListo={(a) => { setAviso(a); refrescar(); }} />
                </li>
              ))}
            </ul>
          )}
        </section>
      )}

      {/* Por recibir — las OC que esperan algo */}
      <section className="rounded-2xl border border-mist-deep bg-white">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-mist px-5 py-4">
          <div>
            <h2 className="font-display text-lg font-semibold text-ink">Órdenes que esperan algo</h2>
            <p className="mt-1 text-sm text-ink-soft">Las más nuevas primero. Busca por N° de OC, proveedor o quién retira.</p>
          </div>
          <label className="inline-flex items-center gap-2 text-sm text-ink-soft">
            <input type="checkbox" checked={soloRetiro} onChange={() => setSoloRetiro((v) => !v)} className="h-4 w-4 accent-cyan" />
            Solo retiro en tienda
          </label>
        </div>
        <div className="px-5 pt-4">
          <input type="search" value={texto} onChange={(e) => setTexto(e.target.value)} aria-label="Buscar orden"
            placeholder="OC22-001240, Sodimac, Edinson…"
            className="w-full rounded-xl border border-mist-deep bg-white px-4 py-2.5 text-sm text-ink outline-none focus:border-cyan focus:ring-2 focus:ring-cyan/20" />
        </div>

        {errorOrdenes ? (
          <p role="alert" className="px-5 py-6 text-sm text-peligro">{errorOrdenes}</p>
        ) : ordenes === null ? (
          <p className="px-5 py-10 text-center text-sm text-ink-soft">Buscando lo que falta por llegar…</p>
        ) : lista.length === 0 ? (
          <p className="px-5 py-10 text-center text-sm text-ink-soft">
            {buscado ? "Nada por recibir con esa búsqueda." : "No queda nada por recibir."}
          </p>
        ) : (
          <ul className="mt-3 divide-y divide-mist">
            {lista.map((o) => (
              <li key={o.id} className="flex flex-wrap items-center justify-between gap-3 px-5 py-3.5 text-sm">
                <div className="min-w-0">
                  <p className="text-ink">
                    <span className="font-semibold">{o.numero}</span> · {o.proveedor}
                    {esRetiro(o) && <span className="ml-2 align-middle"><Chip tono="info">Retiro en tienda</Chip></span>}
                  </p>
                  <p className="mt-0.5 text-xs text-ink-soft">
                    {o.contratoId} · {formatearFecha(o.fechaEmision)} · {o.itemsRecibidos} de {o.items} líneas recibidas
                    {o.retira ? ` · retira ${o.retira}` : ""}
                    {o.solicitadoPor ? ` · pidió ${o.solicitadoPor}` : ""}
                  </p>
                </div>
                {puedeRecibirAlgo && (
                  <button type="button" onClick={() => { setAviso(null); setRecibiendo(o); }}
                    className="shrink-0 rounded-full bg-cyan-deep px-4 py-1.5 text-sm font-semibold text-white transition-colors hover:bg-cyan-hondo">
                    Lo recibí
                  </button>
                )}
              </li>
            ))}
          </ul>
        )}
        {ordenes?.hayMas && !buscado && (
          <p className="border-t border-mist px-5 py-3 text-xs text-ink-soft">Se muestran las más nuevas. Para una más antigua, búscala.</p>
        )}
      </section>

      {recibiendo && (
        <CicloOrden orden={recibiendo} soloRecibir
          modoInicial={recibeDirecto || !puedeRecibir ? "directa" : "recibir"}
          motivoInicial={esRetiro(recibiendo) ? "Retiro en tienda: lo retiré en el proveedor y lo llevé a faena." : ""}
          alRecibido={(a) => void recibido(recibiendo, a)}
          alCerrar={() => setRecibiendo(null)}
          alCambiar={refrescar} />
      )}

      {foto && (
        <DialogoAdjuntos tabla="recepciones" registroId={foto.id} abierto
          titulo={`Foto de la guía o factura · ${foto.numero}`}
          alCerrar={() => setFoto(null)} />
      )}
    </>
  );
}
