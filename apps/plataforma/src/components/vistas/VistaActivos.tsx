"use client";

import { useEffect, useMemo, useRef, useState, type FormEvent } from "react";
import { Chip } from "../ui/Chip";
import { Buscador } from "../ui/Buscador";
import { Campos, CampoDinero, CampoFecha, CampoNumero, CampoSeleccion, CampoTexto, Dialogo, Pie, useFormulario, Ancho } from "../ui/Formulario";
import { Tabla, Total, type Columna } from "../ui/Tabla";
import { CampoFiltro, Contenido, Desplegable, Encabezado, Filtro, Panel, Resumen } from "../ui/Vista";
import {
  actualizarDesdePagnol, buscarLineasDeCompra, cargarPaginaActivos, cargarResumenActivos, cargarTodosLosActivos, crearActivoManual,
  clasesActivo, estadosActivo, estadosOperacion, guardarActivos, guardarTramos, marcarLineaActivo, origenesRegistro, tituloClase,
  filtrosEstado, gruposActivo, propiedades, SIN_IDENTIFICAR, sumaAlPatrimonio,
  type ActivoFila, type CambiosDeActivo, type ClaseActivo, type EstadoOperacion, type FiltrosActivos, type GrupoActivo, type LineaDeCompra, type OrigenRegistro, type Propiedad, type Ubicacion,
} from "@/lib/activos";
import { hoyLocal, porcentajeDepreciado, valorDepreciado, type Tramo } from "@/lib/depreciacion";

import { cargarContratosBreve, type ContratoBreve } from "@/lib/contratos";
import { useConsulta } from "@/lib/consulta";
import { formatearFecha, formatearMonto, formatearPesos } from "@/lib/formato";
import { useListaServidor, useRetardado } from "@/lib/lista-servidor";
import { usePuede } from "@/lib/sesion";
import { useFiltro } from "@/lib/vista-guardada";
import Link from "next/link";
import { useUsuario } from "@/lib/sesion";
import { BotonExcel, BotonImprimir, Impresion } from "../ui/Impresion";
import { descargarCsv, nombreDeArchivo } from "@/lib/csv";
import { filasInformeActivos, residualDe, type FilaInformeActivo } from "@/lib/informe-activos";
import { InformeActivosImprimible } from "../InformeActivosImprimible";

/**
 * Los activos de la empresa: qué hay, para qué contrato se compró cada uno,
 * dónde está hoy y cuánto vale (0096, 0109). Lo que se marcó como activo al comprarlo
 * ya está identificado (0171); lo que llegó de Pagnol sin una compra se identifica acá,
 * uno a uno o por tandas. Los montos son netos de IVA.
 *
 * La lista es de Valar: abre al instante y trae de a 50, con búsqueda y totales en la
 * base. Pagnol no se consulta al abrir; sus cambios llegan por aviso, o a pedido con
 * «Actualizar desde Pagnol».
 *
 * Caso típico: un activo comprado para Salar de Atacama que hoy está en Oficina
 * Central. Origen y ubicación son datos distintos, y el resumen los cruza.
 */

type FiltroPropiedad = "todos" | Propiedad;
const OFICINA = "oficina_central";

const etiquetaContrato = (c: ContratoBreve) => c.nombreCorto || `${c.id} · ${c.nombre}`;

/** «hace 5 minutos», «hace 2 horas», «hace 3 días». */
function haceCuanto(iso: string | null): string {
  if (!iso) return "nunca";
  const minutos = Math.max(0, Math.round((Date.now() - new Date(iso).getTime()) / 60000));
  if (minutos < 1) return "hace un momento";
  if (minutos < 60) return `hace ${minutos} min`;
  const horas = Math.round(minutos / 60);
  if (horas < 24) return `hace ${horas} ${horas === 1 ? "hora" : "horas"}`;
  const dias = Math.round(horas / 24);
  return `hace ${dias} ${dias === 1 ? "día" : "días"}`;
}

export function VistaActivos() {
  const resumen = useConsulta(cargarResumenActivos);
  const contratos = useConsulta(cargarContratosBreve);
  const [propiedad, setPropiedad] = useFiltro<FiltroPropiedad>("activos:propiedad", "todos");
  const [donde, setDonde] = useFiltro<string>("activos:donde", "todos");
  const [origen, setOrigen] = useFiltro<string>("activos:origen", "todos");
  const [registro, setRegistro] = useFiltro<string>("activos:registro", "todos");
  /* Tipo de activo y fecha de compra (0155). */
  const [clase, setClase] = useFiltro<string>("activos:clase", "todos");
  /* Grupo y estado (0173): lo de baja queda como registro y se puede ver aparte. */
  const [grupo, setGrupo] = useFiltro<string>("activos:grupo", "todos");
  const [estado, setEstado] = useFiltro<string>("activos:estado", "todos");
  const [compradoDesde, setCompradoDesde] = useState("");
  const [compradoHasta, setCompradoHasta] = useState("");
  const [informe, setInforme] = useState(false);
  const [nuevo, setNuevo] = useState(false);
  const [marcando, setMarcando] = useState(false);
  const [depreciando, setDepreciando] = useState(false);
  const [texto, setTexto] = useState("");
  const textoBuscado = useRetardado(texto);
  const [elegidos, setElegidos] = useState<Map<string, ActivoFila>>(new Map());
  const [edicion, setEdicion] = useState<ActivoFila | null>(null);
  const [masivo, setMasivo] = useState(false);
  const [eligiendoTodos, setEligiendoTodos] = useState(false);
  const [sincronizando, setSincronizando] = useState<string | null>(null);
  const [aviso, setAviso] = useState<{ tono: "ok" | "error"; texto: string } | null>(null);
  const puedeEditar = usePuede("gestion.editar");

  const filtros = useMemo<FiltrosActivos>(
    () => ({ texto: textoBuscado, propiedad, donde, origen, registro, clase, grupo, estado, compradoDesde, compradoHasta }),
    [textoBuscado, propiedad, donde, origen, registro, clase, grupo, estado, compradoDesde, compradoHasta],
  );
  const lista = useListaServidor<ActivoFila, FiltrosActivos>({ traer: cargarPaginaActivos, filtros });

  const listaContratos = useMemo(() => (contratos.estado.estado === "listo" ? contratos.estado.datos : []), [contratos.estado]);
  const nombreContrato = useMemo(() => new Map(listaContratos.map((c) => [c.id, etiquetaContrato(c)])), [listaContratos]);
  const nombre = (id: string | null) => (id ? nombreContrato.get(id) ?? id : "—");

  const recargarTodo = () => {
    resumen.recargar();
    lista.recargar();
  };
  const alGuardar = () => { setElegidos(new Map()); recargarTodo(); };

  /** Pone la lista al día con Pagnol: lo que cambió, todo, o un solo activo. */
  async function actualizar(modo: "uno" | "cambios" | "todo", id?: string) {
    setSincronizando(id ?? modo);
    setAviso(null);
    const r = await actualizarDesdePagnol(modo, id);
    setSincronizando(null);
    if (!r.ok) {
      setAviso({ tono: "error", texto: r.error });
      return;
    }
    setAviso({
      tono: "ok",
      texto: r.cambiados === 0
        ? `Todo al día: se revisaron ${r.revisados} ${r.revisados === 1 ? "activo" : "activos"} y no cambió nada.`
        : `Listo: se actualizaron ${r.cambiados} de ${r.revisados} ${r.revisados === 1 ? "activo revisado" : "activos revisados"}.`,
    });
    recargarTodo();
  }

  /* La primera vez, la lista de Valar está vacía: se trae todo de Pagnol sola, una vez. */
  const primeraVez = useRef(false);
  const sinSincronizar = resumen.estado.estado === "listo" && resumen.estado.datos.completaSync === null;
  useEffect(() => {
    if (!sinSincronizar || primeraVez.current) return;
    primeraVez.current = true;
    void actualizar("todo");
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sinSincronizar]);

  const alternar = (f: ActivoFila) => setElegidos((m) => { const n = new Map(m); if (n.has(f.clave)) n.delete(f.clave); else n.set(f.clave, f); return n; });
  const cargadosElegidos = lista.filas.length > 0 && lista.filas.every((f) => elegidos.has(f.clave));

  async function elegirTodosLosQueCoinciden() {
    setEligiendoTodos(true);
    try {
      const todos = await cargarTodosLosActivos(filtros);
      setElegidos(new Map(todos.map((f) => [f.clave, f])));
    } catch (e) {
      setAviso({ tono: "error", texto: e instanceof Error ? e.message : "No se pudieron elegir los activos." });
    } finally {
      setEligiendoTodos(false);
    }
  }

  const ultima = resumen.estado.estado === "listo" ? resumen.estado.datos.ultimaSync : null;
  const tramos = resumen.estado.estado === "listo" ? resumen.estado.datos.tramos : null;

  return (
    <>
      <Encabezado
        titulo="Activos"
        descripcion="Lo que la empresa tiene: para qué contrato se compró cada activo, en qué centro de costo está y cuánto vale hoy. Pagnol dice qué activos existen y dónde están físicamente; acá se identifican y se valorizan. Los montos son netos de IVA."
        acciones={
          <div className="flex flex-col items-end gap-2">
            {puedeEditar && (
              <div className="flex flex-wrap justify-end gap-2">
                <button type="button" onClick={() => setNuevo(true)} className="rounded-full bg-cyan-deep px-4 py-2 text-sm font-semibold text-white hover:bg-cyan-hondo">Agregar activo</button>
                <button type="button" onClick={() => setMarcando(true)} className="rounded-full border border-mist-deep px-4 py-2 text-sm font-semibold text-ink hover:border-ink">Marcar compras como activo</button>
                <button type="button" onClick={() => setDepreciando(true)} className="rounded-full border border-mist-deep px-4 py-2 text-sm font-semibold text-ink hover:border-ink">Depreciación</button>
              </div>
            )}
            <div className="flex flex-wrap justify-end gap-2">
              <Link href="/control-de-gestion/activos/vehiculos/" className="rounded-full border border-mist-deep px-4 py-2 text-sm font-semibold text-ink hover:border-ink">Vehículos</Link>
              <button type="button" onClick={() => setInforme(true)} className="rounded-full border border-mist-deep px-4 py-2 text-sm font-semibold text-ink hover:border-ink">Informe a una fecha</button>
            </div>
            <button
              type="button"
              disabled={sincronizando !== null}
              onClick={() => void actualizar("cambios")}
              className="rounded-full border border-mist-deep px-4 py-2 text-sm font-semibold text-ink transition-colors hover:border-ink disabled:opacity-60"
            >
              {sincronizando === "cambios" || sincronizando === "todo" ? "Actualizando…" : "Actualizar desde Pagnol"}
            </button>
            <span className="text-xs text-ink-soft">Última vez: {haceCuanto(ultima)}</span>
          </div>
        }
      />
      {aviso && (
        <p role={aviso.tono === "error" ? "alert" : "status"}
          className={`mb-4 rounded-xl px-4 py-3 text-sm font-medium ${aviso.tono === "error" ? "bg-peligro-suave text-peligro" : "bg-exito-suave text-exito"}`}>
          {aviso.texto}
        </p>
      )}
      <Contenido consulta={resumen.estado}>
        {(r) => {
          const tituloLugar = (id: string) => (id === OFICINA ? "Oficina Central" : id === SIN_IDENTIFICAR ? "Por identificar" : nombre(id));
          const lugares = [...r.lugares.map((l) => l.id)].sort((a, b) => (a === OFICINA ? -1 : b === OFICINA ? 1 : a === SIN_IDENTIFICAR ? 1 : b === SIN_IDENTIFICAR ? -1 : nombre(a).localeCompare(nombre(b))));
          const resumenLugar = (id: string) => r.lugares.find((l) => l.id === id) ?? { id, cantidad: 0, valor: 0, valorActual: 0, previo: 0 };
          const origenes = r.origenes.map((o) => o.id).sort((a, b) => nombre(a).localeCompare(nombre(b)));
          const filaOrigen = (id: string) => r.origenes.find((o) => o.id === id)!;

          const dondeDe = (f: ActivoFila) => (f.ubicacion === null ? SIN_IDENTIFICAR : f.ubicacion === "oficina_central" ? OFICINA : f.contratoUbicacion ?? SIN_IDENTIFICAR);

          const columnas: Columna<ActivoFila>[] = [
            ...(puedeEditar ? [{
              clave: "sel", titulo: "", ancho: "w-10",
              celda: (f: ActivoFila) => <input type="checkbox" aria-label={`Elegir ${f.codigo}`} checked={elegidos.has(f.clave)} onChange={() => alternar(f)} className="h-4 w-4 accent-cyan" />,
            }] : []),
            { clave: "codigo", titulo: "Activo", encabezado: true, celda: (f) => <div className="min-w-[17rem]"><span className={`text-xs text-ink-soft ${f.pagnolId ? "font-mono" : ""}`}>{f.codigo}</span><span className="block text-ink">{f.nombre}{f.cantidad > 1 && <strong className="ml-1.5 whitespace-nowrap font-semibold">× {f.cantidad.toLocaleString("es-CL")}</strong>}</span><span className="block text-xs text-ink-soft">{f.clase ? `${tituloClase(f.clase)}${f.patente ? ` · ${f.patente}` : ""} · ` : ""}{origenesRegistro[f.origenRegistro]}{f.ordenNumero ? ` · ${f.ordenNumero}` : f.documento ? ` · doc. ${f.documento}` : ""}</span>{f.observaciones && <span className="block max-w-md text-xs text-ink-soft">{f.observaciones}</span>}</div> },
            { clave: "propiedad", titulo: "Propiedad", celda: (f) => <Chip tono={f.propiedad === "propio" ? "bueno" : "neutro"}>{propiedades.find((p) => p.id === f.propiedad)?.titulo}</Chip> },
            { clave: "origen", titulo: "Comprado para", celda: (f) => f.origen ? <span>{nombre(f.origen)}{f.origenDeLaOrden && <span className="block text-xs text-ink-soft">{f.pagnolId ? "de su orden de compra" : "de la compra"}</span>}</span> : <span className="text-ink-soft">—</span> },
            { clave: "donde", titulo: "Centro de costo", celda: (f) => <span>{f.ubicacion === null ? <Chip tono="aviso">Por identificar</Chip> : tituloLugar(dondeDe(f))}{(f.ubicacionPagnol || f.responsablePagnol) && <span className="block text-xs text-ink-soft">{[f.ubicacionPagnol, f.responsablePagnol && `lo tiene ${f.responsablePagnol}`].filter(Boolean).join(" · ")}</span>}</span> },
            { clave: "valor", titulo: "Valor de compra", derecha: true, celda: (f) => f.valor && f.previo ? <span className="text-ink-soft">{formatearPesos(f.valor)}<span className="block text-xs">solo dato, no suma</span></span> : f.valor ? <span>{formatearPesos(f.valor)}{f.valorDe !== "valar" && <span className="block text-xs text-ink-soft">{f.valorDe === "pagnol" ? "de Pagnol" : "de la compra"}</span>}</span> : <span className="text-ink-soft">Sin valor</span> },
            { clave: "actual", titulo: "Valor hoy", derecha: true, celda: (f) => f.valorActual != null ? <span>{formatearPesos(f.valorActual)}<span className="block text-xs text-ink-soft">−{f.porcentajeDepreciado ?? 0} %</span></span> : <span className="text-ink-soft">—</span> },
            { clave: "fecha", titulo: "Compra", celda: (f) => f.fecha ? formatearFecha(f.fecha) : <span className="text-ink-soft">—</span> },
            { clave: "estado", titulo: "Estado", celda: (f) => f.estado === "operativo" ? "Operativo" : <Chip tono={f.estado === "en_mantencion" ? "aviso" : "critico"}>{f.estado === "en_mantencion" && f.estadoOperacion === "fuera_servicio" ? "Fuera de servicio" : estadosActivo[f.estado] ?? f.estado}</Chip> },
            {
              clave: "acciones", titulo: "Acciones",
              celda: (f: ActivoFila) => (
                <span className="inline-flex flex-wrap gap-x-3 gap-y-1">
                  {puedeEditar && <button type="button" onClick={() => setEdicion(f)} className="font-semibold text-cyan-deep hover:underline">{f.identificado ? "Editar" : "Identificar"}</button>}
                  {f.pagnolId && (
                    <button type="button" disabled={sincronizando !== null} onClick={() => void actualizar("uno", f.pagnolId as string)} className="font-semibold text-ink-soft hover:text-ink hover:underline disabled:opacity-50">
                      {sincronizando === f.pagnolId ? "Actualizando…" : "Actualizar"}
                    </button>
                  )}
                </span>
              ),
            },
          ];

          return (
            <>
              <Resumen datos={[
                { etiqueta: "Valor de compra de los propios", valor: formatearMonto(r.patrimonio), nota: `${r.conValor} de ${r.propios} propios con valor · neto` },
                { etiqueta: "Valor hoy", valor: formatearMonto(r.valorActual), nota: `Con la depreciación interna: ${r.tramos.map((t) => `${t.porcentaje} % a los ${t.meses} meses`).join(", ")}${residualDe(r.tramos) ? ` · valor residual ${residualDe(r.tramos)!.porcentaje} % desde los ${residualDe(r.tramos)!.desdeMeses} meses` : ""}` },
                ...(r.previos ? [{ etiqueta: "Ya estaban antes de junio 2026", valor: formatearMonto(r.previosValor), nota: `${r.previos} ${r.previos === 1 ? "ficha" : "fichas"} · solo como dato, no suma en ninguna cifra` }] : []),
                { etiqueta: "Activos", valor: String(r.total), nota: `${r.unidades.toLocaleString("es-CL")} unidades · ${r.propios} propios · ${r.arrendados} arrendados · ${r.delCliente} del cliente${r.deBaja ? ` · ${r.deBaja} de baja o extraviados, solo como registro` : ""}` },
                { etiqueta: "Arriendos", valor: formatearMonto(r.costoArriendos), nota: `${r.arrendados} ${r.arrendados === 1 ? "activo arrendado" : "activos arrendados"} · costo neto, no suma al valor` },
                { etiqueta: "Por identificar", valor: String(r.porIdentificar), nota: r.porIdentificar ? "Vienen de Pagnol, sin contrato ni ubicación. Lo comprado en Valar no se cuenta" : "Todos identificados", acento: r.porIdentificar ? "aviso" : "bueno" },
                { etiqueta: "Propios sin valor", valor: String(r.sinValor), nota: r.sinValor ? "No suman al valor total hasta cargarles el costo" : "Todos con valor", acento: r.sinValor ? "aviso" : "bueno" },
              ]} />

              <div className="mb-6 grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
                {lugares.map((id) => {
                  const l = resumenLugar(id);
                  const activo = donde === id;
                  return (
                    <button key={id} type="button" onClick={() => setDonde(activo ? "todos" : id)} aria-pressed={activo}
                      className={`rounded-2xl border p-5 text-left transition-colors ${activo ? "border-cyan bg-cyan/5" : "border-mist-deep bg-white hover:border-cyan"}`}>
                      <span className="block text-sm font-semibold text-ink">{tituloLugar(id)}</span>
                      <span className="mt-2 block font-display text-xl font-semibold text-ink">{formatearMonto(l.valor)}</span>
                      <span className="block text-xs text-ink-soft">Hoy vale {formatearMonto(l.valorActual)}</span>
                      {l.previo > 0 && <span className="block text-xs text-ink-soft">Ya estaba: {formatearMonto(l.previo)}, solo dato</span>}
                      <span className="mt-2 block text-xs text-ink-soft">{l.cantidad} {l.cantidad === 1 ? "activo" : "activos"} · {activo ? "ver todos" : "ver solo estos"}</span>
                    </button>
                  );
                })}
              </div>

              {origenes.length > 0 && (
                <section className="mb-6 rounded-2xl border border-mist-deep bg-white">
                  <div className="border-b border-mist px-6 py-4">
                    <h2 className="font-display text-lg font-semibold text-ink">Para qué contrato se compraron</h2>
                    <p className="mt-1 text-sm text-ink-soft">Cada contrato con lo que se compró para él y dónde está hoy. Lo comprado está en su contrato y pasa solo a Oficina Central cuando el contrato se cierra.</p>
                  </div>
                  <Tabla filas={origenes} claveDe={(id) => id} columnas={[
                    { clave: "c", titulo: "Contrato de origen", encabezado: true, celda: (id) => <button type="button" onClick={() => setOrigen(origen === id ? "todos" : id)} className="text-left font-semibold text-cyan-deep hover:underline">{nombre(id)}</button> },
                    { clave: "n", titulo: "Activos", derecha: true, celda: (id) => filaOrigen(id).cantidad },
                    { clave: "v", titulo: "Invertido (neto)", derecha: true, celda: (id) => formatearPesos(filaOrigen(id).valor) },
                    { clave: "va", titulo: "Vale hoy", derecha: true, celda: (id) => formatearPesos(filaOrigen(id).valorActual) },
                    { clave: "o", titulo: "Hoy en Oficina Central", derecha: true, celda: (id) => filaOrigen(id).enOficina },
                    { clave: "s", titulo: "En su contrato", derecha: true, celda: (id) => filaOrigen(id).enSuContrato },
                    { clave: "x", titulo: "En otro contrato", derecha: true, celda: (id) => filaOrigen(id).enOtro },
                    { clave: "u", titulo: "Sin ubicar", derecha: true, celda: (id) => filaOrigen(id).sinUbicar },
                  ]} />
                </section>
              )}

              <Panel titulo="Activos" nota={`${lista.filas.length}${lista.hayMas ? "+" : ""} mostrados · ${r.total} en total · propios, arrendados y del cliente`} filtrosAbajo
                filtros={<>
                  <CampoFiltro etiqueta="Grupo">
                    <Filtro etiqueta="Grupo" opciones={[{ id: "todos", titulo: "Todo" }, ...gruposActivo]} valor={grupo} alCambiar={setGrupo} />
                  </CampoFiltro>
                  <CampoFiltro etiqueta="Estado">
                    <Desplegable etiqueta="Estado" valor={estado} alCambiar={setEstado} grupos={[{ opciones: [{ id: "todos", titulo: "Todos los estados" }, ...filtrosEstado] }]} />
                  </CampoFiltro>
                  <CampoFiltro etiqueta="Propiedad">
                    <Filtro etiqueta="Propiedad" opciones={[{ id: "todos" as FiltroPropiedad, titulo: "Todos" }, ...propiedades]} valor={propiedad} alCambiar={setPropiedad} />
                  </CampoFiltro>
                  <CampoFiltro etiqueta="Está en">
                    <Desplegable etiqueta="Está en" valor={donde} alCambiar={setDonde} grupos={[{ opciones: [{ id: "todos", titulo: "Todos los lugares" }, ...lugares.map((id) => ({ id, titulo: tituloLugar(id) }))] }]} />
                  </CampoFiltro>
                  <CampoFiltro etiqueta="Comprado para">
                    <Desplegable etiqueta="Comprado para" valor={origen} alCambiar={setOrigen} grupos={[{ opciones: [{ id: "todos", titulo: "Todos los contratos" }, ...origenes.map((id) => ({ id, titulo: nombre(id) })), { id: SIN_IDENTIFICAR, titulo: "Sin contrato de origen" }] }]} />
                  </CampoFiltro>
                  <CampoFiltro etiqueta="Tipo">
                    <Desplegable etiqueta="Tipo" valor={clase} alCambiar={setClase} grupos={[{ opciones: [{ id: "todos", titulo: "Todos los tipos" }, ...clasesActivo, { id: "sin_tipo", titulo: "Sin tipo" }] }]} />
                  </CampoFiltro>
                  <CampoFiltro etiqueta="Comprado">
                    <span className="flex items-center gap-1.5 text-xs text-ink-soft">
                      <input type="date" aria-label="Comprado desde" value={compradoDesde} onChange={(e) => setCompradoDesde(e.target.value)}
                        className="rounded-lg border border-mist-deep px-2 py-1.5 text-sm text-ink" />
                      a
                      <input type="date" aria-label="Comprado hasta" value={compradoHasta} onChange={(e) => setCompradoHasta(e.target.value)}
                        className="rounded-lg border border-mist-deep px-2 py-1.5 text-sm text-ink" />
                    </span>
                  </CampoFiltro>
                  <CampoFiltro etiqueta="Cómo llegó">
                    <Desplegable etiqueta="Cómo llegó" valor={registro} alCambiar={setRegistro} grupos={[{ opciones: [{ id: "todos", titulo: "De cualquier forma" }, ...(Object.keys(origenesRegistro) as OrigenRegistro[]).filter((k) => r.porRegistro[k]).map((k) => ({ id: k, titulo: `${origenesRegistro[k]} (${r.porRegistro[k]})` }))] }]} />
                  </CampoFiltro>
                </>}>
                <Buscador valor={texto} alCambiar={setTexto} etiqueta="Buscar activos" placeholder="Buscar por código, nombre, contrato, pañol, OC o documento…" />
                {puedeEditar && (
                  <div className="mb-3 flex flex-wrap items-center gap-3 text-sm">
                    <label className="inline-flex items-center gap-2 text-ink-soft">
                      <input type="checkbox" checked={cargadosElegidos}
                        onChange={() => setElegidos((m) => { const n = new Map(m); for (const f of lista.filas) { if (cargadosElegidos) n.delete(f.clave); else n.set(f.clave, f); } return n; })}
                        className="h-4 w-4 accent-cyan" />
                      Elegir los {lista.filas.length} que se ven
                    </label>
                    {lista.hayMas && (
                      <button type="button" disabled={eligiendoTodos} onClick={() => void elegirTodosLosQueCoinciden()} className="font-semibold text-cyan-deep hover:underline disabled:opacity-50">
                        {eligiendoTodos ? "Eligiendo…" : "Elegir todos los que coinciden con el filtro"}
                      </button>
                    )}
                    {elegidos.size > 0 && (
                      <>
                        <button type="button" onClick={() => setMasivo(true)} className="rounded-full bg-cyan-deep px-4 py-1.5 text-xs font-semibold text-white hover:bg-cyan-hondo">
                          Editar {elegidos.size} {elegidos.size === 1 ? "activo" : "activos"}…
                        </button>
                        <button type="button" onClick={() => setElegidos(new Map())} className="text-xs font-semibold text-ink-soft hover:text-ink hover:underline">Quitar la selección</button>
                      </>
                    )}
                  </div>
                )}
                {lista.error ? (
                  <p role="alert" className="px-6 py-10 text-center text-sm text-peligro lg:px-8">
                    No se pudo cargar la lista: {lista.error}{" "}
                    <button type="button" onClick={lista.recargar} className="font-semibold underline">Reintentar</button>
                  </p>
                ) : lista.cargando && lista.filas.length === 0 ? (
                  <p className="px-6 py-14 text-center text-sm text-ink-soft lg:px-8">{sinSincronizar ? "Trayendo los activos desde Pagnol por primera vez…" : "Cargando activos…"}</p>
                ) : (
                  <Tabla filas={lista.filas} claveDe={(f) => f.clave} columnas={columnas}
                    vacio={texto.trim() ? "Ningún activo coincide con la búsqueda." : "No hay activos para este filtro."}
                    pie={<><Total colSpan={puedeEditar ? 5 : 4}>Valor neto de los propios que se ven</Total><Total derecha>{formatearPesos(lista.filas.filter(sumaAlPatrimonio).reduce((t, f) => t + (f.valor ?? 0), 0))}</Total><Total derecha>{formatearPesos(lista.filas.filter(sumaAlPatrimonio).reduce((t, f) => t + (f.valorActual ?? 0), 0))}</Total><Total colSpan={3} /></>} />
                )}
                {lista.hayMas && !lista.error && (
                  <div className="flex justify-center border-t border-mist px-6 py-4">
                    <button type="button" onClick={lista.cargarMas} disabled={lista.cargandoMas}
                      className="rounded-full border border-mist-deep px-5 py-2 text-sm font-semibold text-ink-soft transition-colors hover:border-ink hover:text-ink disabled:opacity-60">
                      {lista.cargandoMas ? "Cargando…" : "Cargar más"}
                    </button>
                  </div>
                )}
              </Panel>
            </>
          );
        }}
      </Contenido>

      {edicion && <FormularioActivos key={edicion.clave} filas={[edicion]} contratos={listaContratos} tramos={tramos} alCerrar={() => setEdicion(null)} alGuardado={alGuardar} />}
      {nuevo && <FormularioNuevoActivo contratos={listaContratos} alCerrar={() => setNuevo(false)} alGuardado={(codigo) => { setAviso({ tono: "ok", texto: `Listo: ${codigo} quedó creado en Pagnol y valorizado en Valar.` }); recargarTodo(); }} />}
      {marcando && <MarcarLineas contratos={listaContratos} alCerrar={() => { setMarcando(false); recargarTodo(); }} />}
      {depreciando && tramos && <FormularioDepreciacion tramos={tramos} puedeEditar={puedeEditar} alCerrar={() => setDepreciando(false)} alGuardado={recargarTodo} />}
      {informe && tramos && <DialogoInforme filtros={filtros} tramos={tramos} alCerrar={() => setInforme(false)}
        descripcionFiltros={[
          propiedad !== "todos" ? propiedades.find((x) => x.id === propiedad)?.titulo : null,
          clase !== "todos" ? (clase === "sin_tipo" ? "Sin tipo" : tituloClase(clase as ClaseActivo)) : null,
          grupo !== "todos" ? gruposActivo.find((x) => x.id === grupo)?.titulo : null,
          estado !== "todos" ? filtrosEstado.find((x) => x.id === estado)?.titulo : null,
          donde !== "todos" ? `en ${donde === OFICINA ? "Oficina Central" : nombre(donde)}` : null,
          origen !== "todos" ? `comprado para ${nombre(origen)}` : null,
          compradoDesde || compradoHasta ? `comprados ${compradoDesde ? `desde ${formatearFecha(compradoDesde)}` : ""} ${compradoHasta ? `hasta ${formatearFecha(compradoHasta)}` : ""}`.trim() : null,
          texto.trim() ? `«${texto.trim()}»` : null,
        ].filter(Boolean).join(" · ") || "Todos los activos"} />}
      {masivo && <FormularioActivos key="masivo" filas={[...elegidos.values()]} contratos={listaContratos} tramos={tramos} alCerrar={() => setMasivo(false)} alGuardado={alGuardar} />}
    </>
  );
}

/* ── Identificar: uno o varios a la vez ───────────────────────────────────── */

const SIN_CAMBIO = "__igual__";

/**
 * Con un solo activo se muestran sus valores y se cambia lo que haga falta.
 * Con varios, cada campo parte en «Sin cambios» y solo se aplica lo que se toque:
 * así se identifican decenas de golpe (todos al mismo contrato, todos en Oficina
 * Central…) sin pisar lo que ya tenían.
 */
function FormularioActivos({ filas, contratos, tramos, alCerrar, alGuardado }: {
  filas: ActivoFila[];
  contratos: ContratoBreve[];
  tramos: Tramo[] | null;
  alCerrar: () => void;
  alGuardado: () => void;
}) {
  const uno = filas.length === 1 ? filas[0] : null;
  const f = useFormulario({
    propiedad: uno ? uno.propiedad : SIN_CAMBIO,
    origen: uno ? uno.origen ?? "" : SIN_CAMBIO,
    ubicacion: uno ? uno.ubicacion ?? "" : SIN_CAMBIO,
    contratoUbicacion: uno ? uno.contratoUbicacion ?? "" : "",
    valor: uno?.valorDe === "valar" ? uno.valor ?? 0 : 0,
    fecha: uno?.fecha ?? "",
    observaciones: uno?.observaciones ?? "",
    clase: uno ? uno.clase ?? "" : SIN_CAMBIO,
    patente: uno?.patente ?? "",
    estadoOperacion: uno?.estadoOperacion ?? "operativo",
    grupo: uno ? uno.grupo as string : SIN_CAMBIO,
    estado: uno?.estado ?? "operativo",
    previo: uno ? (uno.previo ? "si" : "no") : SIN_CAMBIO,
  });
  const d = f.datos;
  const contratosOpc = contratos.map((c) => ({ id: c.id as string, titulo: etiquetaContrato(c) }));
  // Un contrato cerrado ya no tiene activos: los suyos están en Oficina Central (0172).
  const abiertosOpc = contratos.filter((c) => !c.cerrado).map((c) => ({ id: c.id as string, titulo: etiquetaContrato(c) }));
  const noCambia = (v: string) => v === SIN_CAMBIO;
  // Un arriendo no se compra ni suma patrimonio: el formulario habla de arrendar, no de comprar.
  const arriendo = d.propiedad === "arrendado";

  function guardar(evento: FormEvent<HTMLFormElement>) {
    evento.preventDefault();
    const c: CambiosDeActivo = {};
    if (!noCambia(d.propiedad)) c.propiedad = d.propiedad as Propiedad;
    if (!noCambia(d.origen)) c.origen = d.origen || null;
    if (!noCambia(d.ubicacion)) {
      if (!d.ubicacion) return f.setError("Elige dónde están los activos.");
      c.ubicacion = d.ubicacion as Ubicacion;
      if (d.ubicacion === "contrato") {
        if (!d.contratoUbicacion) return f.setError("Elige en qué contrato están.");
        c.contratoUbicacion = d.contratoUbicacion;
      }
    } else if (d.contratoUbicacion) {
      c.contratoUbicacion = d.contratoUbicacion;
    }
    if (!noCambia(d.grupo) && d.grupo !== uno?.grupo) c.grupo = d.grupo as GrupoActivo;
    if (!noCambia(d.previo) && (d.previo === "si") !== uno?.previo) c.previo = d.previo === "si";
    if (uno?.lineaId && d.estado !== uno.estado) c.estado = d.estado;
    if (!noCambia(d.clase)) c.clase = (d.clase || null) as ClaseActivo | null;
    if (uno && d.clase === "vehiculo") {
      c.patente = d.patente;
      c.estadoOperacion = d.estadoOperacion as EstadoOperacion;
    }
    if (uno) {
      c.valor = d.valor > 0 ? d.valor : null;
      c.fecha = d.fecha || null;
      c.observaciones = d.observaciones;
      if (!uno.identificado && c.ubicacion === undefined) return f.setError("Elige dónde está el activo.");
    }
    void f.enviar(() => guardarActivos(filas, c), () => { alGuardado(); alCerrar(); });
  }

  const sinCambio = !uno ? [{ id: SIN_CAMBIO, titulo: "— Sin cambios —" }] : [];
  return (
    <Dialogo abierto alCerrar={alCerrar}
      titulo={uno ? `${uno.codigo} · ${uno.nombre}` : `Editar ${filas.length} activos`}
      descripcion={uno
        ? (arriendo
          ? "Es un arriendo: no suma al valor de la empresa. Indica para qué contrato se arrienda, dónde se usa hoy y cuánto cuesta."
          : "Para qué contrato se compró, dónde está hoy, de quién es y cuánto costó. El valor de Pagnol se usa mientras no pongas uno.")
        : "Solo se cambia lo que elijas; lo demás queda como estaba en cada activo."}>
      <form onSubmit={guardar}>
        {uno && <FichaDelActivo activo={uno} tramos={tramos} />}
        <Campos>
          <CampoSeleccion etiqueta="Propiedad" opciones={[...sinCambio, ...propiedades]} {...f.campo("propiedad")}
            ayuda="Solo los propios suman al valor. Un arriendo o un equipo del cliente se rastrea pero no es patrimonio." />
          <CampoSeleccion etiqueta="Grupo" opciones={[...sinCambio, { id: "activo", titulo: "Activo" }, { id: "herramienta_menor", titulo: "Herramienta menor" }]} {...f.campo("grupo")}
            ayuda="Activo: máquinas, equipos, muebles, vehículos. Herramienta menor: llaves, alicates, conos." />
          <CampoSeleccion etiqueta="¿Suma en Control de Gestión?" opciones={[...sinCambio, { id: "no", titulo: "Sí" }, { id: "si", titulo: "No, ya estaba de antes" }]} {...f.campo("previo")}
            ayuda="Los activos se cuentan desde junio de 2026. De lo anterior se ve el valor como dato, sin sumar." />
          {uno?.lineaId && <CampoSeleccion etiqueta="Estado" opciones={Object.entries(estadosActivo).map(([id, titulo]) => ({ id, titulo }))} {...f.campo("estado")}
            ayuda="De baja o extraviado: queda en la lista como registro y deja de sumar valor." />}
          <CampoSeleccion etiqueta="Tipo de activo" opciones={[...sinCambio, { id: "", titulo: "— Sin tipo —" }, ...clasesActivo]} {...f.campo("clase")}
            ayuda="Para filtrar la lista. Los vehículos aparecen además en «Vehículos», con su patente y estado." />
          {uno && d.clase === "vehiculo" && <>
            <CampoTexto etiqueta="Patente" marcador="ABCD-12" {...f.campo("patente")} />
            <CampoSeleccion etiqueta="Estado de operación" opciones={estadosOperacion.map((e) => ({ id: e.id, titulo: e.titulo }))} {...f.campo("estadoOperacion")} />
          </>}
          <CampoSeleccion etiqueta={arriendo ? "Arrendado para el contrato" : "Comprado para el contrato"} opciones={[...sinCambio, { id: "", titulo: "— Ninguno —" }, ...contratosOpc]} {...f.campo("origen")}
            ayuda={arriendo ? "Para qué contrato se arrienda." : "Para qué contrato se compró. No cambia aunque el activo se mueva."} />
          <CampoSeleccion etiqueta={arriendo ? "Se usa hoy en" : "Está hoy en"} opciones={[...sinCambio, ...(uno && !uno.identificado ? [{ id: "", titulo: "— Elige —" }] : []), { id: "oficina_central", titulo: "Oficina Central" }, { id: "contrato", titulo: "Un contrato" }]} {...f.campo("ubicacion")} />
          {(d.ubicacion === "contrato" || (noCambia(d.ubicacion) && uno === null)) && (
            <CampoSeleccion etiqueta="En el contrato" opciones={[{ id: "", titulo: "— Elige —" }, ...abiertosOpc]} {...f.campo("contratoUbicacion")}
              ayuda={noCambia(d.ubicacion) ? "Solo se usa si cambias «Está hoy en» a «Un contrato»." : "Al cerrar el contrato pasa solo a Oficina Central."} />
          )}
          {uno && <>
            <CampoDinero etiqueta={arriendo ? "Costo del arriendo (neto)" : "Valor de compra (neto)"} {...f.campo("valor")}
              ayuda={uno.cantidad > 1 ? `Total de las ${uno.cantidad} unidades.` : uno.valorDe !== "valar" && d.valor === 0 && uno.valor ? `${uno.valorDe === "compra" ? "La compra tiene" : "Pagnol tiene"} ${formatearPesos(uno.valor)}. Déjalo en 0 para usar ese.` : "En 0 se usa el de Pagnol o el de la compra, si tiene."} />
            <CampoFecha etiqueta={arriendo ? "Arrendado desde" : "Fecha de compra"} {...f.campo("fecha")} />
            <Ancho><CampoTexto etiqueta="Observaciones" {...f.campo("observaciones")} /></Ancho>
          </>}
        </Campos>
        <Pie error={f.error} guardando={f.guardando} alCancelar={alCerrar} textoGuardar={uno ? "Guardar" : `Aplicar a ${filas.length} activos`} />
      </form>
    </Dialogo>
  );
}

/* ── Informe a una fecha de corte (PDF y Excel) ──────────────────────────── */

function DialogoInforme({ filtros, tramos, descripcionFiltros, alCerrar }: {
  filtros: FiltrosActivos; tramos: Tramo[]; descripcionFiltros: string; alCerrar: () => void;
}) {
  const usuario = useUsuario();
  const hoy = hoyLocal();
  const [corte, setCorte] = useState(hoy);
  const [desde, setDesde] = useState(`${hoy.slice(0, 4)}-01-01`);
  const [filas, setFilas] = useState<FilaInformeActivo[] | null>(null);
  const [cargando, setCargando] = useState<"pdf" | "excel" | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [imprimiendo, setImprimiendo] = useState(false);

  async function armar(): Promise<FilaInformeActivo[] | null> {
    if (!corte || !desde || desde > corte) { setError("La fecha «desde» tiene que ser anterior al corte."); return null; }
    setError(null);
    try {
      const todos = await cargarTodosLosActivos(filtros);
      const r = filasInformeActivos(todos, tramos, desde, corte);
      setFilas(r);
      return r;
    } catch (e) {
      setError(e instanceof Error ? e.message : "No se pudieron leer los activos.");
      return null;
    }
  }

  async function pdf() { setCargando("pdf"); const r = await armar(); setCargando(null); if (r) setImprimiendo(true); }
  async function excel() {
    setCargando("excel");
    const r = await armar();
    setCargando(null);
    if (!r) return;
    descargarCsv(nombreDeArchivo(`activos al ${corte}`),
      ["Código", "Activo", "Tipo", "Propiedad", "Fecha de compra", "Valor de compra", "% depreciado al inicio", "Valor al inicio", "% depreciado al corte", "Valor al corte", "Depreciación del período", "¿Suma?"],
      r.map((f) => [f.codigo, f.nombre, f.tipo, f.propiedad, f.fecha, f.valorCompra, f.pctDesde == null ? null : String(f.pctDesde).replace(".", ","), f.valorDesde,
        f.pctCorte == null ? null : String(f.pctCorte).replace(".", ","), f.valorCorte, f.depreciacionPeriodo, f.previo ? "No, ya estaba" : f.valorCorte == null ? "No" : "Sí"]));
  }

  if (imprimiendo && filas) {
    return (
      <Impresion titulo="Vista previa del informe de activos" alCerrar={() => setImprimiendo(false)}>
        <InformeActivosImprimible filas={filas} desde={desde} corte={corte} filtros={descripcionFiltros} tramos={tramos} emitidoPor={usuario.nombre} />
      </Impresion>
    );
  }
  return (
    <Dialogo abierto alCerrar={alCerrar} titulo="Informe de activos a una fecha"
      descripcion={`Lo que vale cada activo propio al corte y cuánto se depreció en el período. Sale con los filtros de la lista: ${descripcionFiltros}.`}>
      <Campos>
        <CampoFecha etiqueta="Depreciación desde" valor={desde} alCambiar={setDesde} />
        <CampoFecha etiqueta="Valor a la fecha (corte)" valor={corte} alCambiar={setCorte} />
      </Campos>
      {error && <p role="alert" className="mx-6 mb-4 rounded-xl bg-peligro-suave px-4 py-3 text-sm text-peligro">{error}</p>}
      <div className="flex flex-wrap justify-end gap-3 border-t border-mist px-6 py-5">
        <BotonExcel onClick={() => void excel()} disabled={cargando !== null} />
        <BotonImprimir onClick={() => { if (cargando === null) void pdf(); }}>{cargando === "pdf" ? "Armando…" : "Informe PDF"}</BotonImprimir>
      </div>
    </Dialogo>
  );
}

/* ── La ficha: de dónde vino, dónde está y cuánto vale a una fecha ─────────── */

function FichaDelActivo({ activo, tramos }: { activo: ActivoFila; tramos: Tramo[] | null }) {
  const [corte, setCorte] = useState(hoyLocal());
  const deprecia = activo.propiedad === "propio" && !activo.previo && !!activo.valor && !!tramos;
  const pct = deprecia ? porcentajeDepreciado(tramos!, activo.fecha, corte) : null;
  const dato = (titulo: string, valor: React.ReactNode) => (
    <div><dt className="text-xs text-ink-soft">{titulo}</dt><dd className="text-sm text-ink">{valor}</dd></div>
  );
  return (
    <div className="border-b border-mist bg-mist/30 px-6 py-4">
      <dl className="grid gap-3 sm:grid-cols-3">
        {dato("Cómo llegó", `${origenesRegistro[activo.origenRegistro]}${activo.cantidad > 1 ? ` · ${activo.cantidad.toLocaleString("es-CL")} unidades` : ""}`)}
        {dato("Documento", activo.ordenNumero ?? (activo.documento ? `Doc. ${activo.documento}` : "—"))}
        {dato("Dónde está (Pagnol)", [activo.ubicacionPagnol, activo.responsablePagnol && `lo tiene ${activo.responsablePagnol}`].filter(Boolean).join(" · ") || "Sin dato en Pagnol")}
      </dl>
      {deprecia && (
        <div className="mt-4 flex flex-wrap items-end gap-4">
          <label className="text-xs text-ink-soft">
            Valor a la fecha
            <input type="date" value={corte} onChange={(e) => setCorte(e.target.value || hoyLocal())}
              className="mt-1 block rounded-lg border border-mist-deep px-3 py-1.5 text-sm text-ink" />
          </label>
          <p className="text-sm text-ink">
            Compra {formatearPesos(activo.valor!)} · depreciado {pct} % ·{" "}
            <strong>vale {formatearPesos(valorDepreciado(activo.valor!, tramos!, activo.fecha, corte))}</strong>
            {!activo.fecha && <span className="block text-xs text-aviso">Sin fecha de compra no se deprecia: indícala abajo.</span>}
          </p>
        </div>
      )}
    </div>
  );
}

/* ── Agregar un activo a mano: se crea en Pagnol, Valar lo valoriza ───────── */

function FormularioNuevoActivo({ contratos, alCerrar, alGuardado }: {
  contratos: ContratoBreve[];
  alCerrar: () => void;
  alGuardado: (codigo: string) => void;
}) {
  const f = useFormulario({
    nombre: "", codigo: "", valor: 0, fecha: hoyLocal(), propiedad: "propio" as Propiedad,
    origen: "", ubicacion: "oficina_central" as Ubicacion, contratoUbicacion: "", observaciones: "",
  });
  const d = f.datos;
  const contratosOpc = contratos.map((c) => ({ id: c.id as string, titulo: etiquetaContrato(c) }));
  const abiertos = contratos.filter((c) => !c.cerrado);
  const abiertosOpc = abiertos.map((c) => ({ id: c.id as string, titulo: etiquetaContrato(c) }));

  /* Lo comprado para un contrato abierto está en él; para uno cerrado, en Oficina Central (0172). */
  function elegirOrigen(origen: string) {
    const enContrato = abiertos.some((c) => c.id === origen);
    f.setDatos((x) => ({ ...x, origen, ubicacion: enContrato ? "contrato" : "oficina_central", contratoUbicacion: enContrato ? origen : "" }));
  }

  function guardar(evento: FormEvent<HTMLFormElement>) {
    evento.preventDefault();
    if (!d.nombre.trim()) return f.marcarCampo("nombre", "Ponle un nombre.");
    if (!d.fecha) return f.marcarCampo("fecha", "Indica la fecha.");
    if (d.ubicacion === "contrato" && !d.contratoUbicacion) return f.marcarCampo("contratoUbicacion", "Elige el contrato.");
    let codigo = "";
    void f.enviar(async () => {
      const r = await crearActivoManual({ ...d, origen: d.origen || null, contratoUbicacion: d.contratoUbicacion || null });
      if (!r.ok) throw new Error(r.error);
      codigo = r.codigo;
    }, () => { alGuardado(codigo); alCerrar(); });
  }

  return (
    <Dialogo abierto alCerrar={alCerrar} titulo="Agregar activo"
      descripcion="Para lo que no llegó por una compra de la plataforma (algo que ya estaba, traído de otra faena…). Se crea en Pagnol, que lleva dónde está y quién lo tiene; acá queda su valor neto y su centro de costo. Lo comprado se marca en la compra, no aquí.">
      <form onSubmit={guardar}>
        <Campos>
          <Ancho><CampoTexto etiqueta="Nombre" {...f.campo("nombre")} requerido ayuda="Como se reconoce en terreno, p. ej. «Generador Honda 5 kVA»." /></Ancho>
          <CampoDinero etiqueta="Valor de compra (neto)" {...f.campo("valor")} ayuda="Sin IVA. En 0 si no se sabe todavía." />
          <CampoFecha etiqueta="Fecha de compra o ingreso" {...f.campo("fecha")} ayuda="Desde aquí corre la depreciación." />
          <CampoSeleccion etiqueta="Propiedad" opciones={propiedades} {...f.campo("propiedad")} />
          <CampoSeleccion etiqueta="Comprado para el contrato" opciones={[{ id: "", titulo: "— Ninguno —" }, ...contratosOpc]} {...f.campo("origen")} alCambiar={elegirOrigen}
            ayuda="Queda en ese contrato hasta que se cierre; después pasa a Oficina Central." />
          <CampoSeleccion etiqueta="Centro de costo" opciones={[{ id: "oficina_central", titulo: "Oficina Central" }, { id: "contrato", titulo: "Un contrato" }]} {...f.campo("ubicacion")} />
          {d.ubicacion === "contrato" && <CampoSeleccion etiqueta="En el contrato" opciones={[{ id: "", titulo: "— Elige —" }, ...abiertosOpc]} {...f.campo("contratoUbicacion")} />}
          <Ancho><CampoTexto etiqueta="Observaciones" {...f.campo("observaciones")} /></Ancho>
        </Campos>
        <Pie error={f.error} guardando={f.guardando} alCancelar={alCerrar} textoGuardar="Crear en Pagnol y guardar" />
      </form>
    </Dialogo>
  );
}

/* ── Marcar como activo lo que ya se compró (o al revés) ─────────────────── */

function MarcarLineas({ contratos, alCerrar }: { contratos: ContratoBreve[]; alCerrar: () => void }) {
  const [texto, setTexto] = useState("");
  const [contrato, setContrato] = useState("todos");
  const buscado = useRetardado(texto);
  const [lineas, setLineas] = useState<LineaDeCompra[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [cambiando, setCambiando] = useState<string | null>(null);
  const nombre = new Map(contratos.map((c) => [c.id as string, etiquetaContrato(c)]));

  useEffect(() => {
    let vigente = true;
    buscarLineasDeCompra(buscado, contrato)
      .then((l) => { if (vigente) { setLineas(l); setError(null); } })
      .catch((e: unknown) => { if (vigente) setError(e instanceof Error ? e.message : "No se pudo buscar."); });
    return () => { vigente = false; };
  }, [buscado, contrato]);

  async function alternar(l: LineaDeCompra) {
    setCambiando(l.id);
    setError(null);
    try {
      await marcarLineaActivo(l.id, !l.esActivo);
      setLineas((ls) => ls?.map((x) => (x.id === l.id ? { ...x, esActivo: !x.esActivo } : x)) ?? null);
    } catch (e) {
      setError(e instanceof Error ? e.message : "No se pudo cambiar la línea.");
    } finally {
      setCambiando(null);
    }
  }

  return (
    <Dialogo abierto alCerrar={alCerrar} ancho="max-w-4xl" titulo="Marcar compras como activo"
      descripcion="Para lo que se compró antes y no se marcó (letreros, atriles, herramientas…). La línea sigue siendo gasto de su contrato; además pasa a la lista de activos, una ficha por unidad.">
      <div className="px-6 py-4">
        <div className="mb-3 grid gap-3 sm:grid-cols-[1fr_16rem]">
          <Buscador valor={texto} alCambiar={setTexto} etiqueta="Buscar líneas" placeholder="Buscar por detalle o proveedor…" />
          <Desplegable etiqueta="Contrato" valor={contrato} alCambiar={setContrato} grupos={[{ opciones: [{ id: "todos", titulo: "Todos los contratos" }, ...contratos.map((c) => ({ id: c.id as string, titulo: etiquetaContrato(c) }))] }]} />
        </div>
        {error && <p role="alert" className="mb-3 rounded-xl bg-peligro-suave px-4 py-3 text-sm text-peligro">{error}</p>}
        {lineas === null ? <p className="py-8 text-center text-sm text-ink-soft">Buscando…</p> : (
          <Tabla filas={lineas} claveDe={(l) => l.id} vacio="Ninguna línea coincide." columnas={[
            { clave: "d", titulo: "Línea", encabezado: true, celda: (l) => <span>{l.detalle || "—"}<span className="block text-xs text-ink-soft">{l.tercero} · {nombre.get(l.contratoId) ?? l.contratoId}</span></span> },
            { clave: "f", titulo: "Fecha", celda: (l) => (l.fecha ? formatearFecha(l.fecha) : "—") },
            { clave: "n", titulo: "Neto", derecha: true, celda: (l) => formatearPesos(l.neto) },
            {
              clave: "a", titulo: "Activo",
              celda: (l) => l.reembolsable ? <span className="text-xs text-ink-soft">Reembolsable</span> : (
                <button type="button" disabled={cambiando !== null} onClick={() => void alternar(l)}
                  className={`rounded-full px-3 py-1 text-xs font-semibold disabled:opacity-50 ${l.esActivo ? "bg-exito-suave text-exito" : "border border-mist-deep text-ink-soft hover:border-ink hover:text-ink"}`}>
                  {cambiando === l.id ? "…" : l.esActivo ? "Es activo ✓" : "Marcar"}
                </button>
              ),
            },
          ]} />
        )}
      </div>
      <div className="flex justify-end border-t border-mist px-6 py-4">
        <button type="button" onClick={alCerrar} className="rounded-full bg-ink px-5 py-2 text-sm font-semibold text-white">Listo</button>
      </div>
    </Dialogo>
  );
}

/* ── Los tramos de depreciación: editables ───────────────────────────────── */

function FormularioDepreciacion({ tramos, puedeEditar, alCerrar, alGuardado }: {
  tramos: Tramo[];
  puedeEditar: boolean;
  alCerrar: () => void;
  alGuardado: () => void;
}) {
  const [lista, setLista] = useState<Tramo[]>(tramos.length ? tramos : [{ meses: 6, porcentaje: 20 }]);
  const [error, setError] = useState<string | null>(null);
  const [guardando, setGuardando] = useState(false);
  const cambiar = (i: number, t: Partial<Tramo>) => setLista((l) => l.map((x, j) => (j === i ? { ...x, ...t } : x)));
  const ejemplo = valorDepreciado(1_000_000, lista, "2026-01-01", "2026-07-01");

  async function guardar(evento: FormEvent<HTMLFormElement>) {
    evento.preventDefault();
    setGuardando(true);
    setError(null);
    try {
      await guardarTramos(lista);
      alGuardado();
      alCerrar();
    } catch (e) {
      setError(e instanceof Error ? e.message : "No se pudo guardar.");
    } finally {
      setGuardando(false);
    }
  }

  return (
    <Dialogo abierto alCerrar={alCerrar} titulo="Depreciación interna"
      descripcion="Es de gestión, no tributaria: sirve para saber cuánto vale hoy lo que tiene la empresa. Entre un tramo y el siguiente baja en proporción; después del último queda fija. El valor de compra no cambia.">
      <form onSubmit={guardar}>
        <Campos>
          {lista.map((t, i) => (
            <Ancho key={i}>
              <div className="grid grid-cols-[1fr_1fr_auto] items-end gap-3">
                <CampoNumero etiqueta={`A los (meses)`} valor={t.meses} min={1} alCambiar={(v) => cambiar(i, { meses: v })} />
                <CampoNumero etiqueta="Pierde el" sufijo="%" valor={t.porcentaje} min={0} max={100} alCambiar={(v) => cambiar(i, { porcentaje: v })} />
                {puedeEditar && lista.length > 1 && (
                  <button type="button" onClick={() => setLista((l) => l.filter((_, j) => j !== i))} className="pb-2 text-sm font-semibold text-peligro hover:underline">Quitar</button>
                )}
              </div>
            </Ancho>
          ))}
          {puedeEditar && (
            <Ancho>
              <button type="button" onClick={() => setLista((l) => [...l, { meses: (l.at(-1)?.meses ?? 0) + 12, porcentaje: Math.min(100, (l.at(-1)?.porcentaje ?? 0) + 20) }])}
                className="text-sm font-semibold text-cyan-deep hover:underline">+ Agregar tramo</button>
            </Ancho>
          )}
          <Ancho><p className="text-sm text-ink-soft">Ejemplo: un activo de {formatearPesos(1_000_000)} comprado hace 6 meses vale hoy {formatearPesos(ejemplo)}.</p></Ancho>
        </Campos>
        {puedeEditar
          ? <Pie error={error} guardando={guardando} alCancelar={alCerrar} textoGuardar="Guardar tramos" />
          : <div className="border-t border-mist px-6 py-4 text-sm text-ink-soft">Solo Control de Gestión cambia los tramos.</div>}
      </form>
    </Dialogo>
  );
}
