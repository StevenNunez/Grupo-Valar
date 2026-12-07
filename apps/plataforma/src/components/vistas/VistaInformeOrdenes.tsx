"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { InformeOrdenesImprimible } from "../InformeOrdenesImprimible";
import { BotonExcel, BotonImprimir, Impresion } from "../ui/Impresion";
import { Tabla, Total, type Columna } from "../ui/Tabla";
import { CampoFiltro, Cargando, Desplegable, Encabezado, Fallo, Filtro, Panel, Resumen } from "../ui/Vista";
import { Chip } from "../ui/Chip";
import { useConsulta } from "@/lib/consulta";
import { cargarContratosBreve, type ContratoBreve } from "@/lib/contratos";
import { descargarCsv, nombreDeArchivo } from "@/lib/csv";
import { formatearFecha, formatearMonto, formatearPesos } from "@/lib/formato";
import {
  agruparOrdenes,
  agruparPorCategoria,
  bajarArchivo,
  cargarInformeOrdenes,
  cargarPersonas,
  ESTADOS_EMITIDOS,
  zipDeOrdenes,
  type FiltrosInforme,
  type Grupo,
  type OrdenInforme,
  type Persona,
} from "@/lib/informe-ordenes";
import { abrirPdfDeOrden, estadosOrden, type EstadoOrden } from "@/lib/ordenes";
import { useUsuario } from "@/lib/sesion";

type Modo = "mes" | "anio" | "rango";
type FiltroEstado = "emitidas" | "todas" | "borrador" | "anulada";

const MESES = ["enero", "febrero", "marzo", "abril", "mayo", "junio", "julio", "agosto", "septiembre", "octubre", "noviembre", "diciembre"];

const estadosDe: Record<FiltroEstado, EstadoOrden[]> = {
  emitidas: ESTADOS_EMITIDOS,
  todas: ["borrador", ...ESTADOS_EMITIDOS, "anulada"],
  borrador: ["borrador"],
  anulada: ["anulada"],
};

const hoy = () => new Date().toISOString().slice(0, 10);
const ultimoDia = (anio: number, mes: number) => new Date(anio, mes, 0).getDate();
const tituloEstado = (e: EstadoOrden) => estadosOrden.find((x) => x.id === e)?.titulo ?? e;

/** El período elegido, como rango de fechas y como texto para el informe. */
function rangoDe(modo: Modo, mes: string, anio: string, desde: string, hasta: string) {
  if (modo === "mes") {
    const [a, m] = mes.split("-").map(Number);
    return { desde: `${mes}-01`, hasta: `${mes}-${String(ultimoDia(a, m)).padStart(2, "0")}`, texto: `${MESES[m - 1]} de ${a}` };
  }
  if (modo === "anio") return { desde: `${anio}-01-01`, hasta: `${anio}-12-31`, texto: `Año ${anio}` };
  const [d, h] = desde <= hasta ? [desde, hasta] : [hasta, desde];
  return { desde: d, hasta: h, texto: `Del ${formatearFecha(d)} al ${formatearFecha(h)}` };
}

/**
 * Informes de órdenes de compra: cuántas OC hizo cada persona y por cuánto,
 * por contrato y por categoría, en un mes, un año o entre dos fechas. Se baja
 * el resumen en PDF, el detalle ítem por ítem en Excel y los PDF de todas las
 * OC en un ZIP.
 */
export function VistaInformeOrdenes() {
  const usuario = useUsuario();
  const { estado } = useConsulta<{ contratos: ContratoBreve[]; personas: Persona[] }>(
    async () => {
      const [contratos, personas] = await Promise.all([cargarContratosBreve({ conOficina: true }), cargarPersonas()]);
      return { contratos, personas };
    },
    `${usuario.id}:${usuario.empresa}:informe-ordenes-maestros`,
  );

  return (
    <>
      <Encabezado
        titulo="Informes de órdenes de compra"
        descripcion="Cuántas OC se emitieron, quién las emitió y por cuánto, separado por contrato y por categoría. Elige el período y los filtros; el PDF, el Excel y el ZIP salen con lo mismo que ves."
      />
      {estado.estado === "cargando" ? (
        <Cargando />
      ) : estado.estado === "error" ? (
        <Fallo mensaje={estado.mensaje} reintentar={estado.reintentar} />
      ) : (
        <Informe contratos={estado.datos.contratos} personas={estado.datos.personas} emitidoPor={usuario.nombre} />
      )}
    </>
  );
}

function Informe({ contratos, personas, emitidoPor }: { contratos: ContratoBreve[]; personas: Persona[]; emitidoPor: string }) {
  const ahora = hoy();
  const [modo, setModo] = useState<Modo>("mes");
  const [mes, setMes] = useState(ahora.slice(0, 7));
  const [anio, setAnio] = useState(ahora.slice(0, 4));
  const [desde, setDesde] = useState(`${ahora.slice(0, 7)}-01`);
  const [hasta, setHasta] = useState(ahora);
  const [emisor, setEmisor] = useState("");
  const [contrato, setContrato] = useState("");
  const [proveedor, setProveedor] = useState("");
  const [filtroEstado, setFiltroEstado] = useState<FiltroEstado>("emitidas");

  const periodo = rangoDe(modo, mes, anio, desde, hasta);
  const [proveedorQuieto, setProveedorQuieto] = useState("");
  useEffect(() => {
    const t = setTimeout(() => setProveedorQuieto(proveedor), 350);
    return () => clearTimeout(t);
  }, [proveedor]);

  const filtros: FiltrosInforme = useMemo(
    () => ({ desde: periodo.desde, hasta: periodo.hasta, emisor, contrato, proveedor: proveedorQuieto, estados: estadosDe[filtroEstado] }),
    [periodo.desde, periodo.hasta, emisor, contrato, proveedorQuieto, filtroEstado],
  );

  /* El resultado recuerda para qué filtros (y qué intento) se pidió: si no
     coincide con los de ahora, se está cargando. */
  const [intento, setIntento] = useState(0);
  const clave = `${JSON.stringify(filtros)}#${intento}`;
  const [respuesta, setRespuesta] = useState<
    { clave: string; estado: "error"; mensaje: string } | { clave: string; estado: "listo"; ordenes: OrdenInforme[] } | null
  >(null);
  useEffect(() => {
    let vigente = true;
    cargarInformeOrdenes(filtros)
      .then((ordenes) => vigente && setRespuesta({ clave, estado: "listo", ordenes }))
      .catch((e: unknown) => vigente && setRespuesta({ clave, estado: "error", mensaje: e instanceof Error ? e.message : String(e) }));
    return () => {
      vigente = false;
    };
  }, [filtros, clave]);
  const resultado = respuesta && respuesta.clave === clave ? respuesta : ({ estado: "cargando" } as const);

  const nombreContrato = (id: string) => {
    const c = contratos.find((x) => x.id === id);
    return c ? `${c.id} · ${c.nombreCorto || c.nombre}` : id;
  };
  const nombrePersona = personas.find((p) => p.id === emisor)?.nombre;
  const textoFiltros =
    [
      nombrePersona ? `Emitidas por ${nombrePersona}` : "Todas las personas",
      contrato ? nombreContrato(contrato) : "todos los contratos",
      proveedorQuieto.trim() && `proveedor «${proveedorQuieto.trim()}»`,
      filtroEstado === "emitidas" ? null : filtroEstado === "todas" ? "con borradores y anuladas" : `solo ${filtroEstado === "borrador" ? "borradores" : "anuladas"}`,
    ]
      .filter(Boolean)
      .join(" · ");

  const anios = useMemo(() => {
    const actual = Number(ahora.slice(0, 4));
    return Array.from({ length: 5 }, (_, i) => String(actual - i));
  }, [ahora]);

  const entrada =
    "min-h-9 rounded-full border border-mist-deep bg-white px-4 py-1.5 text-xs font-semibold text-ink-soft transition-colors hover:border-ink focus:outline-none focus:ring-2 focus:ring-cyan";

  return (
    <>
      <Panel
        titulo="Filtros"
        filtrosAbajo
        filtros={
          <>
            <CampoFiltro etiqueta="Período">
              <div className="flex flex-wrap items-center gap-2">
                <Filtro
                  etiqueta="Tipo de período"
                  opciones={[
                    { id: "mes", titulo: "Mes" },
                    { id: "anio", titulo: "Año" },
                    { id: "rango", titulo: "Entre fechas" },
                  ]}
                  valor={modo}
                  alCambiar={setModo}
                />
                {modo === "mes" && (
                  <input type="month" aria-label="Mes" value={mes} max={ahora.slice(0, 7)} onChange={(e) => e.target.value && setMes(e.target.value)} className={entrada} />
                )}
                {modo === "anio" && (
                  <Desplegable etiqueta="Año" grupos={[{ opciones: anios.map((a) => ({ id: a, titulo: a })) }]} valor={anio} alCambiar={setAnio} />
                )}
                {modo === "rango" && (
                  <>
                    <input type="date" aria-label="Desde" value={desde} onChange={(e) => e.target.value && setDesde(e.target.value)} className={entrada} />
                    <span className="text-xs text-ink-soft">a</span>
                    <input type="date" aria-label="Hasta" value={hasta} onChange={(e) => e.target.value && setHasta(e.target.value)} className={entrada} />
                  </>
                )}
              </div>
            </CampoFiltro>
            <CampoFiltro etiqueta="Emitida por">
              <Desplegable
                etiqueta="Persona que emitió la OC"
                grupos={[{ opciones: [{ id: "", titulo: "Todas las personas" }, ...personas.map((p) => ({ id: p.id, titulo: p.nombre }))] }]}
                valor={emisor}
                alCambiar={setEmisor}
              />
            </CampoFiltro>
            <CampoFiltro etiqueta="Contrato">
              <Desplegable
                etiqueta="Contrato"
                grupos={[{ opciones: [{ id: "", titulo: "Todos los contratos" }, ...contratos.map((c) => ({ id: c.id, titulo: nombreContrato(c.id) }))] }]}
                valor={contrato}
                alCambiar={setContrato}
              />
            </CampoFiltro>
            <CampoFiltro etiqueta="Proveedor">
              <input
                type="search"
                aria-label="Proveedor (nombre o RUT)"
                placeholder="Nombre o RUT"
                value={proveedor}
                onChange={(e) => setProveedor(e.target.value)}
                className={`${entrada} w-52 font-normal text-ink`}
              />
            </CampoFiltro>
            <CampoFiltro etiqueta="Estado">
              <Desplegable
                etiqueta="Estado de la OC"
                grupos={[
                  {
                    opciones: [
                      { id: "emitidas", titulo: "Emitidas (sin borradores ni anuladas)" },
                      { id: "todas", titulo: "Todas" },
                      { id: "borrador", titulo: "Solo borradores" },
                      { id: "anulada", titulo: "Solo anuladas" },
                    ],
                  },
                ]}
                valor={filtroEstado}
                alCambiar={setFiltroEstado}
              />
            </CampoFiltro>
          </>
        }
      >
        <p className="px-6 py-4 text-sm text-ink-soft lg:px-8">
          {periodo.texto} · {textoFiltros}
        </p>
      </Panel>

      <div className="mt-6">
        {resultado.estado === "cargando" ? (
          <Cargando />
        ) : resultado.estado === "error" ? (
          <Fallo mensaje={resultado.mensaje} reintentar={() => setIntento((i) => i + 1)} />
        ) : (
          <Resultado
            ordenes={resultado.ordenes}
            periodo={periodo.texto}
            filtros={textoFiltros}
            nombreContrato={nombreContrato}
            emitidoPor={emitidoPor}
            archivo={nombreDeArchivo(`ordenes ${periodo.texto} ${nombrePersona ?? ""} ${contrato}`)}
          />
        )}
      </div>
    </>
  );
}

function Resultado({
  ordenes,
  periodo,
  filtros,
  nombreContrato,
  emitidoPor,
  archivo,
}: {
  ordenes: OrdenInforme[];
  periodo: string;
  filtros: string;
  nombreContrato: (id: string) => string;
  emitidoPor: string;
  archivo: string;
}) {
  const [imprimiendo, setImprimiendo] = useState(false);
  const [zip, setZip] = useState<{ hechas: number; total: number } | null>(null);
  const [aviso, setAviso] = useState<string | null>(null);
  const cancelar = useRef(false);

  const neto = ordenes.reduce((t, o) => t + o.neto, 0);
  const total = ordenes.reduce((t, o) => t + o.total, 0);
  const proveedores = new Set(ordenes.map((o) => o.rutProveedor || o.proveedor)).size;
  const porPersona = agruparOrdenes(ordenes, (o) => o.emisor);
  const porContrato = agruparOrdenes(ordenes, (o) => o.contratoId);
  const porCategoria = agruparPorCategoria(ordenes);

  const excel = () =>
    descargarCsv(
      archivo,
      ["N.º OC", "Fecha", "Mes", "Estado", "Emitida por", "Contrato", "Nombre del contrato", "Proveedor", "RUT", "Condición de pago", "Categoría", "Descripción", "Cantidad", "Unidad", "Precio unitario", "Neto", "IVA", "Total"],
      ordenes.flatMap((o) =>
        o.lineas.map((l) => [
          o.numero,
          o.fecha,
          o.fecha.slice(0, 7),
          tituloEstado(o.estado),
          o.emisor,
          o.contratoId,
          nombreContrato(o.contratoId),
          o.proveedor,
          o.rutProveedor,
          o.condicionesPago,
          l.categoria,
          l.descripcion,
          l.cantidad.toLocaleString("es-CL", { maximumFractionDigits: 4 }),
          l.unidad,
          l.precioUnitario,
          l.neto,
          l.iva,
          l.neto + l.iva,
        ]),
      ),
    );

  const bajarZip = async () => {
    cancelar.current = false;
    setAviso(null);
    setZip({ hechas: 0, total: ordenes.length });
    try {
      const r = await zipDeOrdenes(ordenes, (hechas, t) => setZip({ hechas, total: t }), () => cancelar.current);
      if (r.zip) bajarArchivo(r.zip, `${archivo}.zip`);
      if (r.fallidas.length) setAviso(`No se pudo generar el PDF de: ${r.fallidas.join(", ")}. El resto quedó en el ZIP.`);
      else if (!r.zip && !cancelar.current) setAviso("No se pudo generar ningún PDF.");
    } catch (e) {
      setAviso(e instanceof Error ? e.message : "No se pudo armar el ZIP.");
    } finally {
      setZip(null);
    }
  };

  const verPdf = async (id: string) => {
    const error = await abrirPdfDeOrden(id);
    if (error) setAviso(error);
  };

  const columnas: Columna<OrdenInforme>[] = [
    {
      clave: "numero",
      titulo: "Orden",
      encabezado: true,
      celda: (o) => (
        <>
          <span className="block font-semibold text-ink">{o.numero}</span>
          <span className="mt-0.5 block text-xs text-ink-soft">{formatearFecha(o.fecha)}</span>
        </>
      ),
    },
    {
      clave: "proveedor",
      titulo: "Proveedor",
      celda: (o) => (
        <>
          <span className="block text-ink">{o.proveedor}</span>
          {o.rutProveedor && <span className="mt-0.5 block text-xs text-ink-soft">{o.rutProveedor}</span>}
        </>
      ),
    },
    { clave: "contrato", titulo: "Contrato", celda: (o) => <span className="text-sm">{nombreContrato(o.contratoId)}</span> },
    { clave: "emisor", titulo: "Emitida por", celda: (o) => <span className="text-sm">{o.emisor}</span> },
    {
      clave: "estado",
      titulo: "Estado",
      celda: (o) => <Chip tono={o.estado === "anulada" ? "critico" : o.estado === "borrador" ? "neutro" : "info"}>{tituloEstado(o.estado)}</Chip>,
    },
    { clave: "neto", titulo: "Neto", derecha: true, celda: (o) => formatearMonto(o.neto) },
    { clave: "total", titulo: "Total", derecha: true, celda: (o) => formatearMonto(o.total) },
    {
      clave: "pdf",
      titulo: "PDF",
      celda: (o) => (
        <button
          type="button"
          onClick={() => verPdf(o.id)}
          className="rounded-full border border-mist-deep px-3 py-1 text-xs font-semibold text-ink-soft transition-colors hover:border-ink hover:text-ink"
        >
          Ver
        </button>
      ),
    },
  ];

  return (
    <>
      <Resumen
        datos={[
          { etiqueta: "Órdenes de compra", valor: String(ordenes.length), nota: periodo },
          { etiqueta: "Monto neto", valor: formatearMonto(neto), nota: "Lo emitido, sin IVA" },
          { etiqueta: "Total con IVA", valor: formatearMonto(total) },
          { etiqueta: "Proveedores", valor: String(proveedores) },
        ]}
      />

      <div className="mb-6 flex flex-wrap items-center gap-2">
        <BotonImprimir onClick={() => setImprimiendo(true)}>Informe PDF</BotonImprimir>
        <BotonExcel onClick={excel} disabled={ordenes.length === 0} />
        {zip ? (
          <>
            <span className="inline-flex items-center rounded-full bg-mist px-5 py-2.5 text-sm font-semibold text-ink" role="status">
              Preparando PDF {zip.hechas} de {zip.total}…
            </span>
            <button
              type="button"
              onClick={() => (cancelar.current = true)}
              className="rounded-full border border-mist-deep bg-white px-5 py-2.5 text-sm font-semibold text-ink-soft transition-colors hover:border-ink hover:text-ink"
            >
              Cancelar
            </button>
          </>
        ) : (
          <button
            type="button"
            onClick={bajarZip}
            disabled={ordenes.length === 0}
            className="inline-flex items-center gap-2 rounded-full border border-mist-deep bg-white px-5 py-2.5 text-sm font-semibold text-ink-soft transition-colors hover:border-ink hover:text-ink disabled:opacity-50"
          >
            <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" aria-hidden="true">
              <path d="M4 7a2 2 0 0 1 2-2h4l2 2h6a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2Z" strokeLinejoin="round" />
              <path d="M12 10v6m0 0-2.5-2.5M12 16l2.5-2.5" strokeLinecap="round" strokeLinejoin="round" />
            </svg>
            PDF de las {ordenes.length} OC (ZIP)
          </button>
        )}
      </div>
      {aviso && (
        <p role="alert" className="mb-6 rounded-2xl border border-alerta/40 bg-alerta/10 px-5 py-3 text-sm text-ink">
          {aviso}
        </p>
      )}

      {ordenes.length > 0 && (
        <div className="mb-6 grid items-start gap-4 lg:grid-cols-3">
          <Agrupacion titulo="Por persona que emite" grupos={porPersona} neto={neto} />
          <Agrupacion titulo="Por contrato" grupos={porContrato} neto={neto} nombre={nombreContrato} />
          <Agrupacion
            titulo="Por categoría"
            grupos={porCategoria}
            neto={neto}
            nota="Va por ítem: una OC con materiales y fletes suma en las dos."
          />
        </div>
      )}

      <Panel titulo="Órdenes" nota={`${ordenes.length} ${ordenes.length === 1 ? "orden" : "órdenes"} · ${periodo}`}>
        <Tabla
          columnas={columnas}
          filas={ordenes}
          claveDe={(o) => o.id}
          vacio="Ninguna orden de compra con estos filtros."
          pie={
            ordenes.length > 0 ? (
              <>
                <Total colSpan={5}>Total</Total>
                <Total derecha>{formatearMonto(neto)}</Total>
                <Total derecha>{formatearMonto(total)}</Total>
                <Total />
              </>
            ) : undefined
          }
        />
      </Panel>

      {imprimiendo && (
        <Impresion titulo="Vista previa del informe de órdenes de compra" alCerrar={() => setImprimiendo(false)}>
          <InformeOrdenesImprimible ordenes={ordenes} periodo={periodo} filtros={filtros} nombreContrato={nombreContrato} emitidoPor={emitidoPor} />
        </Impresion>
      )}
    </>
  );
}

/** Una agrupación en pantalla: cada fila con su barra del % del neto. */
function Agrupacion({ titulo, grupos, neto, nombre, nota }: { titulo: string; grupos: Grupo[]; neto: number; nombre?: (clave: string) => string; nota?: string }) {
  return (
    <section className="rounded-2xl border border-mist-deep bg-white p-5" aria-label={titulo}>
      <h2 className="text-xs font-semibold uppercase tracking-[0.16em] text-ink-soft">{titulo}</h2>
      <ul className="mt-3 space-y-3">
        {grupos.map((g) => {
          const pct = neto > 0 ? (g.neto / neto) * 100 : 0;
          return (
            <li key={g.clave}>
              <div className="flex items-baseline justify-between gap-3 text-sm">
                <span className="min-w-0 truncate text-ink" title={nombre ? nombre(g.clave) : g.clave}>
                  {nombre ? nombre(g.clave) : g.clave}
                </span>
                <span className="shrink-0 font-semibold tabular-nums text-ink">{formatearPesos(g.neto)}</span>
              </div>
              <div className="mt-1 h-1.5 overflow-hidden rounded-full bg-mist" aria-hidden="true">
                <div className="h-full rounded-full bg-cyan-deep" style={{ width: `${Math.min(100, pct)}%` }} />
              </div>
              <p className="mt-0.5 text-xs tabular-nums text-ink-soft">
                {g.ordenes} OC · {pct.toLocaleString("es-CL", { maximumFractionDigits: 1 })}% del neto
              </p>
            </li>
          );
        })}
      </ul>
      {nota && <p className="mt-3 text-xs text-ink-soft">{nota}</p>}
    </section>
  );
}
