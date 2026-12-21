"use client";

import { useFiltro } from "@/lib/vista-guardada";
import { useRouter, useSearchParams } from "next/navigation";
import { Suspense, useEffect, useMemo, useState } from "react";
import { DialogoAutorizacion } from "../DialogoAutorizacion";
import { FormularioOrden } from "../formularios/FormularioOrden";
import { CicloOrden } from "../CicloOrden";
import { EnvioOrden, EstadoEnvio } from "../EnvioOrden";
import { OrdenImprimible } from "../OrdenImprimible";
import { BotonAdjuntos, DialogoAdjuntos } from "../ui/Adjuntos";
import { Chip, Etiqueta, type Tono } from "../ui/Chip";
import { Impresion } from "../ui/Impresion";
import { BotonNuevo, DialogoHistorial, useEdicion } from "../ui/Historial";
import { Tabla, Total, type Columna } from "../ui/Tabla";
import { Contenido, Encabezado, Filtro, Panel, Resumen } from "../ui/Vista";
import { cargarProveedores, type Proveedor } from "@/lib/abastecimiento";
import { useConsulta } from "@/lib/consulta";
import { cargarAnexos, etiquetaAnexo, type Anexo } from "@/lib/anexos";
import { cargarContratosBreve, opcionesDeContrato, type ContratoBreve } from "@/lib/contratos";
import { diasHastaFecha, formatearFecha, formatearMonto } from "@/lib/formato";
import {
  cargarEnvios,
  cargarDescuentoDeOrden,
  cargarOrdenEnUf,
  cargarFirmasDeOrden,
  cargarItemsDeOrden,
  cargarPaginaOrdenes,
  cargarResumenOrdenes,
  pagoDeOrden,
  tituloEstadoOrden,
  type EnvioOrden as Envio,
  type EstadoOrden,
  type FiltrosOrdenes,
  type Item,
  type Orden,
  type OrdenDeLista,
  type ResumenOrdenes,
  SOLO_CONTRATO_BASE,
  detalleEstimado,
  situacionesEstimada,
} from "@/lib/ordenes";
import { useListaServidor, useRetardado } from "@/lib/lista-servidor";
import { usePuede, useUsuario } from "@/lib/sesion";
import { cargarEstadosAutorizacion, type EstadoAutorizacion } from "@/lib/abastecimiento/autorizacion";
import { supabase } from "@/lib/supabase";

// Los nombres salen de estadosOrden (una sola fuente); acá solo el color.
const tonosEstado: Record<EstadoOrden, Tono> = {
  borrador: "neutro",
  emitida: "info",
  parcial: "aviso",
  recibida: "aviso",
  cerrada: "info",
  anulada: "critico",
};

type Categoria = { id: string; nombre: string; contratoId: string };

type Datos = {
  /** Las cifras de arriba, sobre todas las órdenes (la lista trae solo las recientes). */
  resumen: ResumenOrdenes;
  contratos: ContratoBreve[];
  categorias: Categoria[];
  /** Para filtrar por anexo: las OC de Carpas van contra el Anexo N°2 de Misceláneos. */
  anexos: Anexo[];
  proveedores: Proveedor[];
  /** Por orden, del más nuevo al más viejo. */
  envios: Record<string, Envio[]>;
};

async function cargar(): Promise<Datos> {
  const [resumen, contratos, categorias, proveedores, envios, anexos] = await Promise.all([
    cargarResumenOrdenes(),
    cargarContratosBreve({ conOficina: true }),
    supabase.from("categorias_costo").select("id, nombre, contrato_id").order("orden"),
    cargarProveedores(),
    cargarEnvios(),
    // Sin anexos la lista igual sirve: el filtro simplemente no aparece.
    cargarAnexos().catch(() => [] as Anexo[]),
  ]);
  const porOrden: Record<string, Envio[]> = {};
  for (const e of envios) (porOrden[e.ordenId] ??= []).push(e);

  if (categorias.error) throw new Error(categorias.error.message);

  return {
    resumen,
    contratos,
    proveedores,
    anexos: anexos.filter((a) => a.estado !== "anulado"),
    envios: porOrden,
    categorias: ((categorias.data ?? []) as { id: string; nombre: string; contrato_id: string }[])
      .map((c) => ({ id: c.id, nombre: c.nombre, contratoId: c.contrato_id })),
  };
}

type Filtrado = "todas" | "abiertas" | "recibidas" | "borrador" | "cerradas" | "porLiquidar";

const opciones: { id: Filtrado; titulo: string }[] = [
  { id: "todas", titulo: "Todas" },
  { id: "abiertas", titulo: "Abiertas" },
  { id: "recibidas", titulo: "Por facturar" },
  { id: "borrador", titulo: "Borradores" },
  { id: "cerradas", titulo: "Facturadas y anuladas" },
  { id: "porLiquidar", titulo: "Estimadas por liquidar" },
];

type FiltradoPago = "todas" | "pagadas" | "por-pagar";

const opcionesPago: { id: FiltradoPago; titulo: string }[] = [
  { id: "todas", titulo: "Todas" },
  { id: "pagadas", titulo: "Pagadas" },
  { id: "por-pagar", titulo: "Por pagar" },
];

const opcionesOrden: { id: OrdenDeLista; titulo: string }[] = [
  { id: "fecha-desc", titulo: "Más recientes" },
  { id: "fecha-asc", titulo: "Más antiguas" },
  { id: "numero-desc", titulo: "N° mayor a menor" },
  { id: "numero-asc", titulo: "N° menor a mayor" },
  { id: "monto-desc", titulo: "Monto mayor a menor" },
  { id: "monto-asc", titulo: "Monto menor a mayor" },
  { id: "proveedor", titulo: "Proveedor A–Z" },
];

const nombreMes = (aaaamm: string) => {
  const [a, m] = aaaamm.split("-").map(Number);
  const t = new Date(a, m - 1, 1).toLocaleDateString("es-CL", { month: "long", year: "numeric" });
  return t.charAt(0).toUpperCase() + t.slice(1);
};

export function VistaOrdenes() {
  const usuario = useUsuario();
  // Con clave, la pantalla abre al tiro con lo último que se vio y se refresca por detrás.
  const { estado, recargar: recargarBase } = useConsulta<Datos>(cargar, `${usuario.id}:${usuario.empresa}:ordenes-v3`);
  const edicion = useEdicion<Orden>("ordenes_compra_proveedor");
  const [imprimiendo, setImprimiendo] = useState<Orden | null>(null);
  const [recepcion, setRecepcion] = useState<Orden | null>(null);
  /* «Recibir» desde la lista abre el ciclo directo en la recepción: es lo que
     más se hace con una orden emitida y estaba a dos clics, detrás de un ícono. */
  const [recibirDirecto, setRecibirDirecto] = useState(false);
  /* Quien solo tiene «Recibir fuera del ciclo» (0130) abre «Ya lo recibí yo». */
  const registraRecepcionArriba = usePuede("recepcion.registrar");
  const cargaGestionArriba = usePuede("gestion.editar");
  const modoRecibir = registraRecepcionArriba || cargaGestionArriba ? "recibir" : "directa";
  const [enviando, setEnviando] = useState<Orden | null>(null);
  /* La autorización de la compra (0127): se abre desde la lista o desde el aviso. */
  const [autorizando, setAutorizando] = useState<{ id: string; titulo?: string } | null>(null);
  const [vueltaAutorizacion, setVueltaAutorizacion] = useState(0);

  const [filtro, setFiltro] = useFiltro<Filtrado>("ordenes:estado", "todas");
  const [pago, setPago] = useFiltro<FiltradoPago>("ordenes:pago", "todas");
  const [mes, setMes] = useFiltro("ordenes:mes", "");
  const [contrato, setContrato] = useFiltro("ordenes:contrato", "");
  const [anexo, setAnexo] = useFiltro("ordenes:anexo", "");
  const [texto, setTexto] = useState("");
  const [orden, setOrden] = useState<OrdenDeLista>("fecha-desc");
  const buscado = useRetardado(texto);

  // Lo que la base resuelve: estado, mes, texto y orden. Solo viajan las más recientes.
  const filtros = useMemo<FiltrosOrdenes>(
    () => ({
      estados:
        filtro === "borrador"
          ? ["borrador"]
          : filtro === "cerradas"
            ? ["cerrada", "anulada"]
            : filtro === "abiertas"
              ? ["emitida", "parcial"]
              : filtro === "recibidas"
                ? ["recibida"]
                : null,
      contrato,
      anexo,
      mes,
      texto: buscado,
      orden,
      soloPorLiquidar: filtro === "porLiquidar",
    }),
    [filtro, contrato, anexo, mes, buscado, orden],
  );

  // El pago sale de las facturas, no de la orden: se afina sobre lo cargado, y la
  // lista sigue pidiendo páginas hasta llenar la tabla.
  const soloPago = useMemo(() => {
    if (pago === "pagadas") return (o: Orden) => pagoDeOrden(o)?.tipo === "total";
    if (pago === "por-pagar") {
      return (o: Orden) => o.estado !== "borrador" && o.estado !== "anulada" && pagoDeOrden(o)?.tipo !== "total";
    }
    return null;
  }, [pago]);

  const lista = useListaServidor<Orden, FiltrosOrdenes>({
    traer: cargarPaginaOrdenes,
    filtros,
    filtroLocal: soloPago,
  });

  const recargar = () => {
    recargarBase();
    lista.recargar();
    setVueltaAutorizacion((n) => n + 1);
  };

  return (
    <>
      <Encabezado
        titulo="Órdenes de Compra"
        descripcion="Las que Valar emite a sus proveedores. Cada una lleva sus ítems, y es en el ítem donde se marca si es reembolsable, cuándo llegó y en qué factura vino."
        acciones={<BotonNuevo permiso="ordenes.emitir" onClick={edicion.abrirNuevo}>Nueva orden</BotonNuevo>}
      />

      <Suspense fallback={null}>
        <AbrirAutorizacionDesdeAviso alAbrir={(id) => setAutorizando({ id })} />
      </Suspense>

      <Contenido consulta={estado}>
        {(datos) => (
          <>
            <Contenidos
              alAutorizar={(o) => setAutorizando({ id: o.id, titulo: `${o.numero} · ${o.proveedor}` })}
              vueltaAutorizacion={vueltaAutorizacion}
              resumen={datos.resumen}
              lista={lista}
              filtro={filtro}
              alFiltrar={setFiltro}
              pago={pago}
              alFiltrarPago={setPago}
              contratos={datos.contratos}
              contrato={contrato}
              alElegirContrato={(c) => {
                setContrato(c);
                // El anexo elegido es de otro contrato: se suelta. «Solo contrato base» sin contrato no dice nada.
                const elegido = datos.anexos.find((a) => a.id === anexo);
                if (anexo === SOLO_CONTRATO_BASE ? !c : elegido && c && elegido.contratoId !== c) setAnexo("");
              }}
              anexos={datos.anexos}
              anexo={anexo}
              alElegirAnexo={setAnexo}
              mes={mes}
              alElegirMes={setMes}
              texto={texto}
              alBuscar={setTexto}
              orden={orden}
              alOrdenar={setOrden}
              edicion={edicion}
              alImprimir={setImprimiendo}
              alRecepcionar={(o) => {
                setRecibirDirecto(false);
                setRecepcion(o);
              }}
              alRecibir={(o) => {
                setRecibirDirecto(true);
                setRecepcion(o);
              }}
              alEnviar={setEnviando}
              envios={datos.envios}
            />

            {enviando && (
              <EnvioOrden
                orden={enviando}
                correoProveedor={datos.proveedores.find((p) => p.id === enviando.proveedorId)?.correo ?? null}
                envios={datos.envios[enviando.id] ?? []}
                alCerrar={() => setEnviando(null)}
                alEnviada={recargar}
              />
            )}

            {edicion.editando && (
              <FormularioOrden
                orden={edicion.registro}
                contratos={datos.contratos}
                categorias={datos.categorias}
                proveedores={datos.proveedores}
                usuario={usuario}
                alCerrar={edicion.cerrar}
                alGuardado={recargar}
              />
            )}
          </>
        )}
      </Contenido>

      {autorizando && (
        <DialogoAutorizacion
          ordenId={autorizando.id}
          titulo={autorizando.titulo}
          alCerrar={() => setAutorizando(null)}
          alCambiar={recargar}
        />
      )}

      {imprimiendo && (
        <VistaImpresion orden={imprimiendo} alCerrar={() => setImprimiendo(null)} />
      )}

      {recepcion && (
        /* Recepción con guía, facturas parciales, NC y cierre: el ciclo
           entero de la orden (0051). Antes era solo la cantidad recibida. */
        <CicloOrden
          key={`${recepcion.id}:${recibirDirecto}`}
          orden={recepcion}
          /* Una OC de valor estimado no se recibe a mano: se liquida con el EDP (0153). */
          modoInicial={!recibirDirecto ? "ver" : recepcion.estimado && !recepcion.estimado.liquidadaEn && modoRecibir === "recibir" ? "liquidar" : modoRecibir}
          alCerrar={() => setRecepcion(null)}
          alCambiar={recargar}
        />
      )}

      {edicion.historial && (
        <DialogoHistorial
          tabla="ordenes_compra_proveedor"
          registroId={edicion.historial.id}
          titulo={edicion.historial.titulo}
          abierto
          alCerrar={edicion.cerrarHistorial}
        />
      )}

      {edicion.adjuntos && (
        <DialogoAdjuntos
          tabla="ordenes_compra_proveedor"
          registroId={edicion.adjuntos.id}
          titulo={edicion.adjuntos.titulo}
          abierto
          alCerrar={edicion.cerrarAdjuntos}
          alCambiar={edicion.recontarAdjuntos}
        />
      )}
    </>
  );
}

/** El aviso de la campana trae `?autorizar=<orden>`: abre su autorización y limpia la dirección. */
function AbrirAutorizacionDesdeAviso({ alAbrir }: { alAbrir: (id: string) => void }) {
  const router = useRouter();
  const id = useSearchParams().get("autorizar");
  useEffect(() => {
    if (!id) return;
    alAbrir(id);
    router.replace("/abastecimiento/ordenes/");
    // `alAbrir` es un setState: no cambia entre renders.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [id]);
  return null;
}

function Contenidos({
  alAutorizar,
  vueltaAutorizacion,
  resumen,
  lista,
  filtro,
  alFiltrar,
  pago,
  alFiltrarPago,
  contratos,
  contrato,
  alElegirContrato,
  anexos,
  anexo,
  alElegirAnexo,
  mes,
  alElegirMes,
  texto,
  alBuscar,
  orden,
  alOrdenar,
  edicion,
  alImprimir,
  alRecepcionar,
  alRecibir,
  alEnviar,
  envios,
}: {
  resumen: ResumenOrdenes;
  lista: ReturnType<typeof useListaServidor<Orden, FiltrosOrdenes>>;
  filtro: Filtrado;
  alFiltrar: (f: Filtrado) => void;
  pago: FiltradoPago;
  alFiltrarPago: (p: FiltradoPago) => void;
  contratos: ContratoBreve[];
  contrato: string;
  alElegirContrato: (c: string) => void;
  anexos: Anexo[];
  anexo: string;
  alElegirAnexo: (a: string) => void;
  mes: string;
  alElegirMes: (m: string) => void;
  texto: string;
  alBuscar: (t: string) => void;
  orden: OrdenDeLista;
  alOrdenar: (o: OrdenDeLista) => void;
  edicion: ReturnType<typeof useEdicion<Orden>>;
  alImprimir: (o: Orden) => void;
  alRecepcionar: (o: Orden) => void;
  alRecibir: (o: Orden) => void;
  alEnviar: (o: Orden) => void;
  envios: Record<string, Envio[]>;
  alAutorizar: (o: Orden) => void;
  /** Cambia cuando algo pudo mover las firmas: vuelve a preguntar. */
  vueltaAutorizacion: number;
}) {
  const puedeEmitir = usePuede("ordenes.emitir");

  // Cómo va la autorización de los borradores que se están mirando.
  const borradores = lista.filas.filter((o) => o.estado === "borrador").map((o) => o.id).join(",");
  const [autorizaciones, setAutorizaciones] = useState<Record<string, EstadoAutorizacion>>({});
  useEffect(() => {
    let vigente = true;
    cargarEstadosAutorizacion(borradores ? borradores.split(",") : []).then((r) => vigente && setAutorizaciones(r));
    return () => {
      vigente = false;
    };
  }, [borradores, vueltaAutorizacion]);
  // Los mismos permisos con que el ciclo de la orden deja registrar una recepción.
  const registraRecepcion = usePuede("recepcion.registrar");
  const cargaGestion = usePuede("gestion.editar");
  const recibeDirecto = usePuede("recepcion.directa");
  const puedeRecibir = registraRecepcion || cargaGestion || recibeDirecto;

  // Con contrato elegido, sus anexos; sin él, todos, con el contrato delante para distinguirlos.
  const anexosVisibles = contrato ? anexos.filter((a) => a.contratoId === contrato) : anexos;
  const nombreContrato = new Map(opcionesDeContrato(contratos).map((c) => [c.id, c.titulo]));

  // Los totales de abajo son de lo que se está mostrando.
  const neto = lista.filas.reduce((t, o) => t + o.neto, 0);
  const total = lista.filas.reduce((t, o) => t + o.total, 0);

  return (
    <>
      <Resumen
        datos={[
          {
            etiqueta: "Emitido en órdenes",
            valor: formatearMonto(resumen.neto),
            nota: `${resumen.cantidad} ${resumen.cantidad === 1 ? "orden" : "órdenes"}`,
          },
          {
            etiqueta: "Órdenes abiertas",
            valor: String(resumen.abiertas),
            nota: "Emitidas o con recepción parcial",
            acento: resumen.abiertas > 0 ? "aviso" : undefined,
          },
          {
            etiqueta: "Pendiente de facturar",
            valor: formatearMonto(resumen.porFacturar),
            nota: "Comprometido que el proveedor no ha facturado",
          },
          {
            etiqueta: "Reembolsables",
            valor: formatearMonto(resumen.reembolsable),
            nota: "Se le cobran al mandante",
          },
        ]}
      />

      <Panel
        titulo="Detalle"
        nota={`${lista.filas.length}${lista.hayMas ? "+" : ""} mostradas · ${resumen.cantidad} en total${resumen.ultimoNumero ? ` · último N°: ${resumen.ultimoNumero}` : ""}`}
        filtrosAbajo
        filtros={
          <>
            <Filtro etiqueta="Estado" opciones={opciones} valor={filtro} alCambiar={alFiltrar} />
            <Filtro etiqueta="Pago" opciones={opcionesPago} valor={pago} alCambiar={alFiltrarPago} />
          </>
        }
      >
        <div className="flex flex-wrap items-center gap-3 border-b border-mist px-6 py-4 lg:px-8">
          <input
            type="search"
            value={texto}
            onChange={(e) => alBuscar(e.target.value)}
            placeholder="Buscar por N°, proveedor, RUT, contrato o cotización…"
            aria-label="Buscar órdenes"
            className="min-w-[16rem] flex-1 rounded-full border border-mist-deep bg-white px-4 py-2 text-sm text-ink outline-none transition-colors placeholder:text-ink-soft/60 focus:border-cyan focus:ring-2 focus:ring-cyan/20"
          />
          <select
            value={contrato}
            onChange={(e) => alElegirContrato(e.target.value)}
            aria-label="Contrato"
            className="max-w-[16rem] rounded-full border border-mist-deep bg-white px-4 py-2 text-sm font-semibold text-ink-soft"
          >
            <option value="">Todos los contratos</option>
            {opcionesDeContrato(contratos).map((c) => (
              <option key={c.id} value={c.id}>
                {c.titulo}
              </option>
            ))}
          </select>
          {anexosVisibles.length > 0 && (
            <select
              value={anexo}
              onChange={(e) => alElegirAnexo(e.target.value)}
              aria-label="Anexo"
              className="max-w-[16rem] rounded-full border border-mist-deep bg-white px-4 py-2 text-sm font-semibold text-ink-soft"
            >
              <option value="">{contrato ? "Todo el contrato" : "Todos los anexos"}</option>
              {contrato && <option value={SOLO_CONTRATO_BASE}>Solo contrato base (sin anexo)</option>}
              {anexosVisibles.map((a) => (
                <option key={a.id} value={a.id}>
                  {contrato ? etiquetaAnexo(a) : `${nombreContrato.get(a.contratoId) ?? a.contratoId} · ${etiquetaAnexo(a)}`}
                </option>
              ))}
            </select>
          )}
          <select
            value={mes}
            onChange={(e) => alElegirMes(e.target.value)}
            aria-label="Mes de emisión"
            className="rounded-full border border-mist-deep bg-white px-4 py-2 text-sm font-semibold text-ink-soft"
          >
            <option value="">Todos los meses</option>
            {resumen.meses.map((m) => (
              <option key={m} value={m}>
                {nombreMes(m)}
              </option>
            ))}
          </select>
          <select
            value={orden}
            onChange={(e) => alOrdenar(e.target.value as OrdenDeLista)}
            aria-label="Ordenar por"
            className="rounded-full border border-mist-deep bg-white px-4 py-2 text-sm font-semibold text-ink-soft"
          >
            {opcionesOrden.map((o) => (
              <option key={o.id} value={o.id}>
                {o.titulo}
              </option>
            ))}
          </select>
        </div>

        {lista.error ? (
          <p role="alert" className="px-6 py-10 text-center text-sm text-peligro lg:px-8">
            No se pudo cargar la lista: {lista.error}{" "}
            <button type="button" onClick={lista.recargar} className="font-semibold underline">
              Reintentar
            </button>
          </p>
        ) : lista.cargando && lista.filas.length === 0 ? (
          <p className="px-6 py-14 text-center text-sm text-ink-soft lg:px-8">Cargando órdenes…</p>
        ) : (
          <Tabla
            columnas={columnas(edicion, alImprimir, alRecepcionar, puedeEmitir, alEnviar, envios, puedeRecibir ? alRecibir : null, autorizaciones, alAutorizar)}
            filas={lista.filas}
            claveDe={(o) => o.id}
            vacio="Ninguna orden con este filtro."
            pie={
              <>
                <Total colSpan={4}>Total de lo mostrado</Total>
                <Total derecha>{formatearMonto(neto)}</Total>
                <Total derecha>{formatearMonto(total)}</Total>
                <Total />
              </>
            }
          />
        )}

        {lista.hayMas && !lista.error && (
          <div className="flex justify-center border-t border-mist px-6 py-4">
            <button
              type="button"
              onClick={lista.cargarMas}
              disabled={lista.cargandoMas}
              className="rounded-full border border-mist-deep px-5 py-2 text-sm font-semibold text-ink-soft transition-colors hover:border-ink hover:text-ink disabled:opacity-60"
            >
              {lista.cargandoMas ? "Cargando…" : "Cargar más"}
            </button>
          </div>
        )}
      </Panel>
    </>
  );
}

const columnas = (
  edicion: ReturnType<typeof useEdicion<Orden>>,
  alImprimir: (o: Orden) => void,
  alRecepcionar: (o: Orden) => void,
  puedeEmitir: boolean,
  alEnviar: (o: Orden) => void,
  envios: Record<string, Envio[]>,
  /** Abre la recepción de la orden; nulo si la persona no puede registrarla. */
  alRecibir: ((o: Orden) => void) | null,
  autorizaciones: Record<string, EstadoAutorizacion>,
  alAutorizar: (o: Orden) => void,
): Columna<Orden>[] => [
  {
    clave: "numero",
    titulo: "N° de orden",
    encabezado: true,
    celda: (o) => (
      <>
        <span className="block font-semibold text-ink">{o.numero}</span>
        <span className="mt-0.5 block text-xs text-ink-soft">
          {formatearFecha(o.fechaEmision)}
        </span>
      </>
    ),
  },
  {
    clave: "proveedor",
    titulo: "Proveedor",
    celda: (o) => (
      <>
        <span className="block text-ink">{o.proveedor}</span>
        <span className="mt-0.5 block text-xs text-ink-soft">
          {o.proyecto ?? o.contratoId}
        </span>
        {o.numeroCotizacion && (
          <span className="mt-0.5 block text-xs text-ink-soft">Cotización {o.numeroCotizacion}</span>
        )}
      </>
    ),
  },
  {
    clave: "avance",
    titulo: "Recepción",
    ancho: "w-36",
    celda: (o) => {
      const pct = o.items > 0 ? (o.itemsRecibidos / o.items) * 100 : 0;
      // Lo que llegó a faena o se retiró del proveedor se anota acá: es lo que termina la orden.
      const faltaRecibir = o.estado === "emitida" || o.estado === "parcial";
      return (
        <>
        <div className="flex items-center gap-2.5">
          <span aria-hidden="true" className="h-1.5 flex-1 overflow-hidden rounded-full bg-mist">
            <span
              style={{ width: `${pct}%` }}
              className="block h-full rounded-full bg-cyan-deep"
            />
          </span>
          <span className="shrink-0 text-xs tabular-nums text-ink-soft">
            {o.itemsRecibidos}/{o.items}
          </span>
        </div>
        {alRecibir && faltaRecibir && (
          <button
            type="button"
            onClick={() => alRecibir(o)}
            title={o.estimado && !o.estimado.liquidadaEn ? "Anotar lo que cobró el proveedor en su estado de pago final" : "Anotar lo que ya llegó a faena o se retiró del proveedor"}
            className="mt-1.5 rounded-full border border-cyan px-3 py-1 text-xs font-semibold text-cyan-deep transition-colors hover:bg-cyan/5"
          >
            {o.estimado && !o.estimado.liquidadaEn ? "Liquidar con el EDP" : o.estado === "parcial" ? "Recibir el resto" : "Registrar recepción"}
          </button>
        )}
        </>
      );
    },
  },
  {
    clave: "estado",
    titulo: "Estado",
    celda: (o) => {
      const pago = pagoDeOrden(o);
      return (
      <div className="flex flex-col items-start gap-1">
        {/* Recibida, facturada y pagada: no queda nada pendiente, una sola marca. */}
        {o.estado === "cerrada" && pago?.tipo === "total" ? (
          <Chip tono="bueno">Terminada · pagada</Chip>
        ) : (
          <Chip tono={tonosEstado[o.estado]}>{tituloEstadoOrden(o.estado)}</Chip>
        )}
        <ChipAutorizacion estado={autorizaciones[o.id]} alAbrir={() => alAutorizar(o)} />
        {/* OC de valor estimado (0153): su período y si ya se liquidó con el EDP. */}
        {o.estimado && (
          <span className="flex max-w-56 flex-col items-start gap-0.5">
            <Chip tono={situacionesEstimada[o.estimado.situacion].tono}>{situacionesEstimada[o.estimado.situacion].titulo}</Chip>
            <span className="text-xs text-ink-soft">{detalleEstimado(o.estimado, formatearFecha, formatearMonto)}</span>
          </span>
        )}
        {pago?.tipo === "total" && o.estado !== "cerrada" && <Chip tono="bueno">Pagada</Chip>}
        {/* Facturada y no pagada: el estado habla de recepción y factura, no del pago. */}
        {(pago?.tipo === "pendiente" || pago?.tipo === "parcial") && <MarcaPorPagar pago={pago} />}
        {/* Lo último que pasó con el envío al proveedor. */}
        {envios[o.id]?.[0] && <EstadoEnvio envio={envios[o.id][0]} />}
        {o.reembolsable > 0 && <Etiqueta destacada>Con reembolsables</Etiqueta>}
      </div>
      );
    },
  },
  {
    clave: "neto",
    titulo: "Neto",
    derecha: true,
    celda: (o) => <span className="font-semibold text-ink">{formatearMonto(o.neto)}</span>,
  },
  {
    clave: "total",
    titulo: "Total",
    derecha: true,
    celda: (o) => <span className="text-ink-soft">{formatearMonto(o.total)}</span>,
  },
  {
    clave: "acciones",
    titulo: "",
    derecha: true,
    fija: true,
    celda: (o) => (
      <div className="flex items-center justify-end gap-0">
        {puedeEmitir && (
          <BotonIcono titulo="Enviar al proveedor" onClick={() => alEnviar(o)}>
            <path d="M21 3 10 14M21 3l-7 18-4-7-7-4 18-7Z" strokeLinecap="round" strokeLinejoin="round" />
          </BotonIcono>
        )}
        <BotonIcono titulo="Imprimir" onClick={() => alImprimir(o)}>
          <path d="M7 8V3h10v5M7 18H5a2 2 0 0 1-2-2v-4a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2v4a2 2 0 0 1-2 2h-2M7 15h10v6H7Z" strokeLinejoin="round" />
        </BotonIcono>
        <BotonIcono titulo="Recepción y facturas" onClick={() => alRecepcionar(o)}>
          <path d="M4 7h16M4 12h16M4 17h10" strokeLinecap="round" />
        </BotonIcono>
        <BotonAdjuntos
          cuantos={edicion.cuantosAdjuntos(o.id)}
          onClick={() => edicion.verAdjuntos(o.id, `${o.numero} · ${o.proveedor}`)}
          alVer={() => edicion.abrirRespaldo(o.id, `${o.numero} · ${o.proveedor}`)}
        />
        <BotonIcono titulo="Ver historial" onClick={() => edicion.verHistorial(o.id, `${o.numero} · ${o.proveedor}`)}>
          <circle cx="12" cy="12" r="8.5" />
          <path d="M12 7.5V12l3 2" strokeLinecap="round" strokeLinejoin="round" />
        </BotonIcono>
        {puedeEmitir && (
          <BotonIcono titulo="Editar" onClick={() => edicion.abrirEdicion(o)}>
            <path d="M4 20h4L19 9a2.5 2.5 0 0 0-3.5-3.5L4.5 16.5 4 20Z" strokeLinejoin="round" />
          </BotonIcono>
        )}
      </div>
    ),
  },
];

/** En un borrador que necesita firmas: cómo va, y el botón para abrirla. */
/** Lo que se debe de una OC facturada y cuándo vence, con el plazo que calcula Pagos. */
function MarcaPorPagar({ pago }: { pago: { tipo: "pendiente" | "parcial"; saldo: number; vence: string | null; pct?: number } }) {
  const dias = pago.vence ? diasHastaFecha(pago.vence) : null;
  const tono: Tono = dias === null ? "aviso" : dias < 0 ? "critico" : dias <= 7 ? "aviso" : "neutro";
  const titulo = pago.tipo === "parcial" ? `Pagada ${pago.pct} % · saldo por pagar` : "Por pagar";
  const cuando =
    dias === null
      ? null
      : dias < 0
        ? `vencida hace ${-dias} ${-dias === 1 ? "día" : "días"}`
        : dias === 0
          ? "vence hoy"
          : `vence el ${formatearFecha(pago.vence)} (en ${dias} ${dias === 1 ? "día" : "días"})`;
  return (
    <span className="flex max-w-56 flex-col items-start gap-0.5">
      <Chip tono={tono}>{titulo}</Chip>
      <span className="text-xs text-ink-soft">
        {formatearMonto(pago.saldo)}
        {cuando ? ` · ${cuando}` : ""}
      </span>
    </span>
  );
}

function ChipAutorizacion({ estado, alAbrir }: { estado: EstadoAutorizacion | undefined; alAbrir: () => void }) {
  if (!estado?.requiere) return null;
  const [texto, clase] = estado.completa
    ? ["Autorizada · emitir", "border-exito text-exito hover:bg-exito-suave"]
    : estado.rechazada
      ? ["Rechazada", "border-peligro text-peligro hover:bg-peligro-suave"]
      : estado.meToca
        ? ["Te toca autorizar", "border-cyan bg-cyan/10 text-cyan-deep hover:bg-cyan/20"]
        : estado.pedida
          ? ["Esperando firmas", "border-alerta text-alerta hover:bg-alerta-suave"]
          : ["Pedir autorización", "border-cyan text-cyan-deep hover:bg-cyan/5"];
  return (
    <button
      type="button"
      onClick={alAbrir}
      title="Autorización de la compra"
      className={`rounded-full border px-3 py-1 text-xs font-semibold transition-colors ${clase}`}
    >
      {texto}
    </button>
  );
}

function BotonIcono({
  titulo,
  onClick,
  children,
}: {
  titulo: string;
  onClick: () => void;
  children: React.ReactNode;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-label={titulo}
      title={titulo}
      className="rounded-lg p-2 text-ink-soft transition-colors hover:bg-mist hover:text-ink"
    >
      <svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8">
        {children}
      </svg>
    </button>
  );
}

/* ── Impresión ────────────────────────────────────────────────────────────── */

function VistaImpresion({ orden, alCerrar }: { orden: Orden; alCerrar: () => void }) {
  const { estado } = useConsulta<Item[]>(() => cargarItemsDeOrden(orden.id));
  const descuento = useConsulta(() => cargarDescuentoDeOrden(orden.id));
  const enUf = useConsulta(() => cargarOrdenEnUf(orden.id));
  const firmas = useConsulta(() => cargarFirmasDeOrden(orden.id));

  return (
    <Impresion titulo={`Vista previa · ${orden.numero}`} alCerrar={alCerrar}>
      {estado.estado === "listo" ? (
        <OrdenImprimible orden={orden} items={estado.datos} descuento={descuento.estado.estado === "listo" ? descuento.estado.datos : undefined}
          enUf={enUf.estado.estado === "listo" ? enUf.estado.datos : undefined}
          firmas={firmas.estado.estado === "listo" ? firmas.estado.datos : null} />
      ) : (
        <p className="mx-auto max-w-[210mm] rounded-2xl bg-white p-10 text-center text-sm text-ink-soft">
          {estado.estado === "error" ? estado.mensaje : "Preparando la orden…"}
        </p>
      )}
    </Impresion>
  );
}
