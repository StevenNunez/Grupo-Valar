"use client";

import { useEffect, useMemo, useRef, useState, type FormEvent } from "react";
import { DetalleActivo } from "../activos/DetalleActivo";
import { ListaActivos } from "../activos/ListaActivos";
import { Buscador } from "../ui/Buscador";
import { Campos, CampoDinero, CampoFecha, CampoNumero, CampoSeleccion, CampoTexto, Dialogo, Pie, useFormulario, Ancho } from "../ui/Formulario";
import { BotonExcel, BotonImprimir, Impresion } from "../ui/Impresion";
import { MenuMas } from "../ui/MenuMas";
import { Tabla } from "../ui/Tabla";
import { CampoFiltro, Contenido, Desplegable, Encabezado, Filtro } from "../ui/Vista";
import { InformeActivosImprimible } from "../InformeActivosImprimible";
import {
  actualizarDesdePagnol, buscarLineasDeCompra, cargarListaActivos, cargarResumenActivos, cargarTodosLosActivos, crearActivoManual,
  clasesActivo, estadosActivo, estadosOperacion, filtrosEstado, gruposActivo, guardarActivos, guardarTramos, marcarLineaActivo, origenesRegistro, propiedades,
  SIN_IDENTIFICAR, tituloClase,
  type ActivoFila, type CambiosDeActivo, type ClaseActivo, type EstadoOperacion, type FilaDeLista, type FiltrosActivos, type GrupoActivo, type LineaDeCompra,
  type OrdenDeActivos, type OrigenRegistro, type Propiedad, type TandaDeActivos, type Ubicacion, type VistaDeActivos,
} from "@/lib/activos";
import { useConsulta } from "@/lib/consulta";
import { cargarContratosBreve, type ContratoBreve } from "@/lib/contratos";
import { descargarCsv, nombreDeArchivo } from "@/lib/csv";
import { hoyLocal, valorDepreciado, type Tramo } from "@/lib/depreciacion";
import { formatearFecha, formatearMonto, formatearNumero, formatearPesos } from "@/lib/formato";
import { filasInformeActivos, residualDe, type FilaInformeActivo } from "@/lib/informe-activos";
import { useListaServidor, useRetardado } from "@/lib/lista-servidor";
import { usePuede, useUsuario } from "@/lib/sesion";
import { useFiltro } from "@/lib/vista-guardada";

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
 * Abre en el inventario vigente (0175): lo que ya estaba, lo de baja y lo extraviado va en «Solo
 * registro»; lo repetido, en una fila; y el detalle de cada uno, al tocarlo.
 *
 * Caso típico: un activo comprado para Salar de Atacama que hoy está en Oficina
 * Central. Origen y ubicación son datos distintos, y el resumen los cruza.
 */

type FiltroPropiedad = "todos" | Propiedad;
type Aviso = { tono: "ok" | "error"; texto: string };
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
  const [pestana, setPestana] = useFiltro<"inventario" | "contratos">("activos:pestana", "inventario");
  const [vista, setVista] = useFiltro<VistaDeActivos>("activos:vista", "vigentes");
  const [orden, setOrden] = useFiltro<OrdenDeActivos>("activos:orden", "reciente");
  const [propiedad, setPropiedad] = useFiltro<FiltroPropiedad>("activos:propiedad", "todos");
  const [donde, setDonde] = useFiltro<string>("activos:donde", "todos");
  const [origen, setOrigen] = useFiltro<string>("activos:origen", "todos");
  const [registro, setRegistro] = useFiltro<string>("activos:registro", "todos");
  const [clase, setClase] = useFiltro<string>("activos:clase", "todos");
  const [grupo, setGrupo] = useFiltro<string>("activos:grupo", "todos");
  const [estado, setEstado] = useFiltro<string>("activos:estado", "todos");
  const [compradoDesde, setCompradoDesde] = useState("");
  const [compradoHasta, setCompradoHasta] = useState("");
  const [verFiltros, setVerFiltros] = useState(false);
  const [informe, setInforme] = useState(false);
  const [nuevo, setNuevo] = useState(false);
  const [marcando, setMarcando] = useState(false);
  const [depreciando, setDepreciando] = useState(false);
  const [texto, setTexto] = useState("");
  const textoBuscado = useRetardado(texto);
  const [eligiendo, setEligiendo] = useState(false);
  const [elegidos, setElegidos] = useState<Map<string, ActivoFila>>(new Map());
  const [detalle, setDetalle] = useState<ActivoFila | null>(null);
  const [avisoDetalle, setAvisoDetalle] = useState<Aviso | null>(null);
  const [edicion, setEdicion] = useState<ActivoFila | null>(null);
  const [masivo, setMasivo] = useState(false);
  const [eligiendoTodos, setEligiendoTodos] = useState(false);
  const [sincronizando, setSincronizando] = useState<string | null>(null);
  const [aviso, setAviso] = useState<Aviso | null>(null);
  const puedeEditar = usePuede("gestion.editar");

  const filtros = useMemo<FiltrosActivos>(
    () => ({ texto: textoBuscado, vista, orden, propiedad, donde, origen, registro, clase, grupo, estado, compradoDesde, compradoHasta }),
    [textoBuscado, vista, orden, propiedad, donde, origen, registro, clase, grupo, estado, compradoDesde, compradoHasta],
  );
  /* Los totales vienen con la primera tanda; los de un filtro anterior que llega tarde se descartan. */
  const [cuenta, setCuenta] = useState<Pick<TandaDeActivos, "totales" | "lugares"> | null>(null);
  const filtrosVigentes = useRef(filtros);
  useEffect(() => { filtrosVigentes.current = filtros; }, [filtros]);
  const lista = useListaServidor<FilaDeLista, FiltrosActivos>({
    filtros,
    traer: async (f, desde, cuantos) => {
      const t = await cargarListaActivos(f, desde, cuantos);
      if (desde === 0 && JSON.stringify(f) === JSON.stringify(filtrosVigentes.current)) setCuenta({ totales: t.totales, lugares: t.lugares });
      return t.filas;
    },
  });

  const listaContratos = useMemo(() => (contratos.estado.estado === "listo" ? contratos.estado.datos : []), [contratos.estado]);
  const nombreContrato = useMemo(() => new Map(listaContratos.map((c) => [c.id, etiquetaContrato(c)])), [listaContratos]);
  const nombre = (id: string | null) => (id ? nombreContrato.get(id) ?? id : "—");
  /* El lugar va con su nombre a secas; el código del contrato queda al pasar el mouse. */
  const nombreLugar = useMemo(() => new Map(listaContratos.map((c) => [c.id as string, c.nombreCorto || c.nombre])), [listaContratos]);
  const tituloLugar = (id: string) => (id === OFICINA ? "Oficina Central" : id === SIN_IDENTIFICAR ? "Por identificar" : nombreLugar.get(id) ?? id);
  const lugarDe = (f: ActivoFila) => tituloLugar(f.ubicacion === null ? SIN_IDENTIFICAR : f.ubicacion === "oficina_central" ? OFICINA : f.contratoUbicacion ?? SIN_IDENTIFICAR);

  const recargarTodo = () => {
    resumen.recargar();
    lista.recargar();
  };
  const terminarSeleccion = () => { setElegidos(new Map()); setEligiendo(false); };
  const alGuardar = () => { terminarSeleccion(); recargarTodo(); };

  /** Pone la lista al día con Pagnol: lo que cambió, todo, o un solo activo (se avisa en su ficha). */
  async function actualizar(modo: "uno" | "cambios" | "todo", id?: string) {
    const avisar = modo === "uno" ? setAvisoDetalle : setAviso;
    setSincronizando(id ?? modo);
    avisar(null);
    const r = await actualizarDesdePagnol(modo, id);
    setSincronizando(null);
    if (!r.ok) return avisar({ tono: "error", texto: r.error });
    avisar({
      tono: "ok",
      texto: modo === "uno"
        ? (r.cambiados === 0 ? "Está al día con Pagnol." : "Listo: se actualizó desde Pagnol.")
        : r.cambiados === 0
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

  const elegir = (fichas: ActivoFila[], poner: boolean) =>
    setElegidos((m) => { const n = new Map(m); for (const f of fichas) { if (poner) n.set(f.clave, f); else n.delete(f.clave); } return n; });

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

  function cambiarVista(v: VistaDeActivos) {
    setVista(v);
    setEstado("todos"); // «De baja» no existe entre los vigentes, ni «Operativo» dice lo mismo en el registro.
  }
  function quitarFiltros() {
    setPropiedad("todos"); setOrigen("todos"); setRegistro("todos"); setClase("todos"); setGrupo("todos"); setEstado("todos");
    setCompradoDesde(""); setCompradoHasta("");
  }
  /** Desde una cifra o la tabla por contrato: a la lista, con solo ese filtro puesto. */
  function verEnLista(cambio: () => void) {
    quitarFiltros(); setDonde("todos"); setTexto(""); cambio(); setPestana("inventario");
  }

  const ultima = resumen.estado.estado === "listo" ? resumen.estado.datos.ultimaSync : null;
  const tramos = resumen.estado.estado === "listo" ? resumen.estado.datos.tramos : null;

  /* Los filtros puestos, con su nombre: aunque el panel esté cerrado se sabe qué se está mirando. */
  const puestos: { clave: string; titulo: string; quitar: () => void }[] = [
    ...(grupo !== "todos" ? [{ clave: "grupo", titulo: gruposActivo.find((x) => x.id === grupo)?.titulo ?? grupo, quitar: () => setGrupo("todos") }] : []),
    ...(estado !== "todos" ? [{ clave: "estado", titulo: filtrosEstado.find((x) => x.id === estado)?.titulo ?? estado, quitar: () => setEstado("todos") }] : []),
    ...(propiedad !== "todos" ? [{ clave: "propiedad", titulo: propiedades.find((x) => x.id === propiedad)?.titulo ?? propiedad, quitar: () => setPropiedad("todos") }] : []),
    ...(origen !== "todos" ? [{ clave: "origen", titulo: origen === SIN_IDENTIFICAR ? "Sin contrato de origen" : `Comprado para ${nombre(origen)}`, quitar: () => setOrigen("todos") }] : []),
    ...(clase !== "todos" ? [{ clave: "clase", titulo: clase === "sin_tipo" ? "Sin tipo" : tituloClase(clase as ClaseActivo), quitar: () => setClase("todos") }] : []),
    ...(registro !== "todos" ? [{ clave: "registro", titulo: origenesRegistro[registro as OrigenRegistro] ?? registro, quitar: () => setRegistro("todos") }] : []),
    ...(compradoDesde || compradoHasta ? [{ clave: "fecha", titulo: `Comprado ${compradoDesde ? `desde ${formatearFecha(compradoDesde)}` : ""} ${compradoHasta ? `hasta ${formatearFecha(compradoHasta)}` : ""}`.trim(), quitar: () => { setCompradoDesde(""); setCompradoHasta(""); } }] : []),
  ];
  const t = cuenta?.totales;
  const enLaVista = (cuenta?.lugares ?? []).reduce((s, l) => s + l.unidades, 0);
  /* Primero Oficina Central, después los contratos; el elegido se ve aunque quede en cero. */
  const lugares = [...(cuenta?.lugares ?? []), ...(donde !== "todos" && cuenta && !cuenta.lugares.some((l) => l.id === donde) ? [{ id: donde, unidades: 0 }] : [])]
    .sort((a, b) => (a.id === OFICINA ? -1 : b.id === OFICINA ? 1 : b.unidades - a.unidades || tituloLugar(a.id).localeCompare(tituloLugar(b.id))));
  /* La ficha abierta sigue a la lista: si cambió al recargar, muestra lo nuevo. */
  const abierta = detalle && (lista.filas.flatMap((g) => g.fichas).find((f) => f.clave === detalle.clave) ?? detalle);

  return (
    <>
      <Encabezado
        titulo="Activos"
        descripcion="Lo que tiene la empresa, dónde está y cuánto vale. Montos netos, sin IVA."
        acciones={
          <div className="flex flex-wrap items-center gap-2">
            {puedeEditar && <button type="button" onClick={() => setNuevo(true)} className="min-h-10 rounded-full bg-cyan-deep px-5 py-2 text-sm font-semibold text-white hover:bg-cyan-hondo">Agregar activo</button>}
            <MenuMas opciones={[
              { titulo: "Informe a una fecha", nota: "PDF o Excel, con los filtros de la lista", alElegir: () => setInforme(true) },
              { titulo: "Vehículos", nota: "Patentes y estado de cada uno", href: "/control-de-gestion/activos/vehiculos/" },
              ...(puedeEditar ? [
                { titulo: "Marcar compras como activo", nota: "Lo que se compró y no se marcó", alElegir: () => setMarcando(true) },
                { titulo: "Depreciación", nota: "Cuánto valor pierden con los meses", alElegir: () => setDepreciando(true) },
              ] : []),
              { titulo: sincronizando === "cambios" || sincronizando === "todo" ? "Actualizando…" : "Actualizar desde Pagnol", nota: `Última vez: ${haceCuanto(ultima)}`, deshabilitada: sincronizando !== null, alElegir: () => void actualizar("cambios") },
            ]} />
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
          const origenes = r.origenes.map((o) => o.id).sort((a, b) => filaOrigen(b).valor - filaOrigen(a).valor || nombre(a).localeCompare(nombre(b)));
          function filaOrigen(id: string) { return r.origenes.find((o) => o.id === id)!; }
          const residual = residualDe(r.tramos);
          const enlace = "font-semibold text-cyan-deep hover:underline";

          return (
            <>
              <dl className="grid grid-cols-3 divide-x divide-mist rounded-2xl border border-mist-deep bg-white">
                {[
                  { titulo: "Costaron", valor: formatearMonto(r.patrimonio), nota: "Valor de compra de los propios" },
                  { titulo: "Valen hoy", valor: formatearMonto(r.valorActual), nota: `Descontado el uso: ${r.tramos.map((x) => `${x.porcentaje} % a los ${x.meses} meses`).join(", ")}${residual ? `; después queda en ${residual.porcentaje} %` : ""}` },
                  { titulo: "Unidades propias", valor: formatearNumero(r.unidadesPropias), nota: `En ${formatearNumero(r.propios)} fichas` },
                ].map((c) => (
                  <div key={c.titulo} className="px-3 py-4 sm:px-6">
                    <dt className="text-xs font-semibold text-ink-soft">{c.titulo}</dt>
                    <dd className="mt-1 font-display text-lg font-semibold leading-tight text-ink sm:text-2xl">{c.valor}</dd>
                    <dd className="mt-1 hidden text-xs text-ink-soft sm:block">{c.nota}</dd>
                  </div>
                ))}
              </dl>
              {(r.previos > 0 || r.arrendados > 0 || r.delCliente > 0) && (
                <p className="mt-3 px-1 text-xs leading-relaxed text-ink-soft">
                  Aparte, sin sumar:{" "}
                  {[
                    r.previos > 0 && <button key="p" type="button" className={enlace} onClick={() => verEnLista(() => setVista("registro"))}>{formatearMonto(r.previosValor)} que ya estaban antes de junio de 2026</button>,
                    r.arrendados > 0 && <button key="a" type="button" className={enlace} onClick={() => verEnLista(() => { setVista("vigentes"); setPropiedad("arrendado"); })}>{formatearMonto(r.costoArriendos)} en {r.arrendados} {r.arrendados === 1 ? "arrendado" : "arrendados"}</button>,
                    r.delCliente > 0 && <button key="c" type="button" className={enlace} onClick={() => verEnLista(() => { setVista("vigentes"); setPropiedad("del_cliente"); })}>{r.delCliente} del cliente</button>,
                  ].filter(Boolean).map((x, i) => <span key={i}>{i > 0 && " · "}{x}</span>)}
                </p>
              )}
              {(r.porIdentificar > 0 || r.sinValor > 0) && (
                <div className="mt-3 flex flex-wrap items-center gap-x-4 gap-y-1 rounded-xl bg-alerta-suave px-4 py-3 text-sm text-alerta">
                  {r.porIdentificar > 0 && <button type="button" className="text-left font-semibold hover:underline" onClick={() => verEnLista(() => { setVista("todos"); setDonde(SIN_IDENTIFICAR); })}>{r.porIdentificar} por identificar: llegaron de Pagnol sin contrato ni ubicación →</button>}
                  {r.sinValor > 0 && <span>{r.sinValor} {r.sinValor === 1 ? "propio no tiene" : "propios no tienen"} valor y no {r.sinValor === 1 ? "suma" : "suman"} hasta cargárselo.</span>}
                </div>
              )}

              <div className="mt-6 flex gap-6 border-b border-mist-deep" role="group" aria-label="Qué ver">
                {([["inventario", "Inventario"], ["contratos", "Por contrato"]] as const).map(([id, titulo]) => (
                  <button key={id} type="button" aria-pressed={pestana === id} onClick={() => setPestana(id)}
                    className={`-mb-px min-h-11 border-b-2 px-1 text-sm font-semibold transition-colors ${pestana === id ? "border-cyan-deep text-ink" : "border-transparent text-ink-soft hover:text-ink"}`}>
                    {titulo}
                  </button>
                ))}
              </div>

              {pestana === "contratos" ? (
                <section className="mt-4 rounded-2xl border border-mist-deep bg-white">
                  <p className="border-b border-mist px-6 py-4 text-sm text-ink-soft lg:px-8">Lo que se compró para cada contrato y dónde está hoy. Al cerrar un contrato, lo suyo pasa solo a Oficina Central.</p>
                  <Tabla filas={origenes} claveDe={(id) => id} vacio="Todavía no hay activos comprados para un contrato." columnas={[
                    { clave: "c", titulo: "Comprado para", encabezado: true, celda: (id) => <button type="button" onClick={() => verEnLista(() => { setVista("todos"); setOrigen(id); })} className="text-left font-semibold text-cyan-deep hover:underline">{nombre(id)}</button> },
                    { clave: "v", titulo: "Costaron", derecha: true, celda: (id) => formatearPesos(filaOrigen(id).valor) },
                    { clave: "va", titulo: "Valen hoy", derecha: true, celda: (id) => formatearPesos(filaOrigen(id).valorActual) },
                    { clave: "n", titulo: "Fichas", derecha: true, celda: (id) => formatearNumero(filaOrigen(id).cantidad) },
                    { clave: "o", titulo: "Dónde están hoy", celda: (id) => { const o = filaOrigen(id); return [o.enSuContrato && `${o.enSuContrato} en su contrato`, o.enOficina && `${o.enOficina} en Oficina Central`, o.enOtro && `${o.enOtro} en otro contrato`, o.sinUbicar && `${o.sinUbicar} sin ubicar`].filter(Boolean).join(" · "); } },
                  ]} />
                </section>
              ) : (
                <section className="mt-4 rounded-2xl border border-mist-deep bg-white">
                  <div className="flex flex-col gap-3 px-6 pt-5 lg:px-8">
                    <div className="flex gap-2">
                      <input type="search" value={texto} onChange={(e) => setTexto(e.target.value)} aria-label="Buscar activos" placeholder="Buscar por nombre, código, contrato, OC o quién lo tiene…"
                        className="min-h-11 min-w-0 flex-1 rounded-full border border-mist-deep bg-white px-4 text-sm text-ink outline-none transition-colors placeholder:text-ink-soft/70 focus:border-cyan focus:ring-2 focus:ring-cyan/20" />
                      <button type="button" aria-expanded={verFiltros} onClick={() => setVerFiltros((v) => !v)}
                        className={`min-h-11 shrink-0 rounded-full border px-4 text-sm font-semibold transition-colors ${verFiltros || puestos.length ? "border-ink text-ink" : "border-mist-deep text-ink-soft hover:border-ink hover:text-ink"}`}>
                        Filtros{puestos.length > 0 && ` (${puestos.length})`}
                      </button>
                    </div>

                    <div className="sin-barra-scroll -mx-6 flex gap-2 overflow-x-auto px-6 md:mx-0 md:flex-wrap md:px-0" role="group" aria-label="Dónde están">
                      {[{ id: "todos", unidades: enLaVista }, ...lugares].map((l) => (
                        <button key={l.id} type="button" aria-pressed={donde === l.id} onClick={() => setDonde(l.id)} title={nombreContrato.get(l.id)}
                          className={`flex min-h-10 shrink-0 items-center gap-2 rounded-full border px-4 text-sm font-semibold transition-colors ${donde === l.id ? "border-ink bg-ink text-white" : "border-mist-deep text-ink hover:border-ink"}`}>
                          <span className="max-w-[14rem] truncate">{l.id === "todos" ? "Todos los lugares" : tituloLugar(l.id)}</span>
                          <span className={`text-xs font-normal tabular-nums ${donde === l.id ? "text-white/80" : "text-ink-soft"}`}>{formatearNumero(l.unidades)}</span>
                        </button>
                      ))}
                    </div>

                    {verFiltros && (
                      <div className="flex flex-wrap items-end gap-x-6 gap-y-3 rounded-xl bg-mist/30 p-4">
                        <CampoFiltro etiqueta="Grupo">
                          <Desplegable etiqueta="Grupo" valor={grupo} alCambiar={setGrupo} grupos={[{ opciones: [{ id: "todos", titulo: "Activos y herramienta menor" }, ...gruposActivo] }]} />
                        </CampoFiltro>
                        <CampoFiltro etiqueta="Tipo">
                          <Desplegable etiqueta="Tipo" valor={clase} alCambiar={setClase} grupos={[{ opciones: [{ id: "todos", titulo: "Todos los tipos" }, ...clasesActivo, { id: "sin_tipo", titulo: "Sin tipo" }] }]} />
                        </CampoFiltro>
                        <CampoFiltro etiqueta="Estado">
                          <Desplegable etiqueta="Estado" valor={estado} alCambiar={setEstado} grupos={[{ opciones: [{ id: "todos", titulo: "Todos los estados" }, ...filtrosEstado.filter((e) => vista !== "vigentes" || (e.id !== "de_baja" && e.id !== "extraviado"))] }]} />
                        </CampoFiltro>
                        <CampoFiltro etiqueta="Propiedad">
                          <Desplegable etiqueta="Propiedad" valor={propiedad} alCambiar={setPropiedad} grupos={[{ opciones: [{ id: "todos" as FiltroPropiedad, titulo: "De cualquiera" }, ...propiedades] }]} />
                        </CampoFiltro>
                        <CampoFiltro etiqueta="Comprado para">
                          <Desplegable etiqueta="Comprado para" valor={origen} alCambiar={setOrigen} grupos={[{ opciones: [{ id: "todos", titulo: "Todos los contratos" }, ...origenes.map((id) => ({ id, titulo: nombre(id) })), { id: SIN_IDENTIFICAR, titulo: "Sin contrato de origen" }] }]} />
                        </CampoFiltro>
                        <CampoFiltro etiqueta="Cómo llegó">
                          <Desplegable etiqueta="Cómo llegó" valor={registro} alCambiar={setRegistro} grupos={[{ opciones: [{ id: "todos", titulo: "De cualquier forma" }, ...(Object.keys(origenesRegistro) as OrigenRegistro[]).filter((k) => r.porRegistro[k]).map((k) => ({ id: k, titulo: origenesRegistro[k] }))] }]} />
                        </CampoFiltro>
                        <CampoFiltro etiqueta="Fecha de compra">
                          <span className="flex flex-wrap items-center gap-1.5 text-xs text-ink-soft">
                            <input type="date" aria-label="Comprado desde" value={compradoDesde} onChange={(e) => setCompradoDesde(e.target.value)} className="rounded-lg border border-mist-deep bg-white px-2 py-1.5 text-sm text-ink" />
                            a
                            <input type="date" aria-label="Comprado hasta" value={compradoHasta} onChange={(e) => setCompradoHasta(e.target.value)} className="rounded-lg border border-mist-deep bg-white px-2 py-1.5 text-sm text-ink" />
                          </span>
                        </CampoFiltro>
                      </div>
                    )}

                    {puestos.length > 0 && (
                      <div className="flex flex-wrap items-center gap-2">
                        {puestos.map((p) => (
                          <button key={p.clave} type="button" onClick={p.quitar} aria-label={`Quitar el filtro ${p.titulo}`}
                            className="inline-flex min-h-8 max-w-full items-center gap-2 rounded-full bg-cyan/10 px-3 text-xs font-semibold text-cyan-deep hover:bg-cyan/20">
                            <span className="truncate">{p.titulo}</span><span aria-hidden="true">✕</span>
                          </button>
                        ))}
                        <button type="button" onClick={quitarFiltros} className="text-xs font-semibold text-ink-soft hover:text-ink hover:underline">Quitar todos</button>
                      </div>
                    )}

                    <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2 border-t border-mist py-3">
                      <Filtro etiqueta="Qué se muestra" valor={vista} alCambiar={cambiarVista}
                        opciones={[{ id: "vigentes", titulo: "Vigentes" }, { id: "registro", titulo: "Solo registro" }, { id: "todos", titulo: "Todo" }]} />
                      <div className="flex flex-wrap items-center gap-3">
                        <Desplegable etiqueta="Ordenar" valor={orden} alCambiar={setOrden} grupos={[{ opciones: [{ id: "reciente" as OrdenDeActivos, titulo: "Lo más reciente" }, { id: "valor", titulo: "Lo que más costó" }, { id: "nombre", titulo: "Por nombre" }] }]} />
                        {puedeEditar && !eligiendo && <button type="button" onClick={() => setEligiendo(true)} className="min-h-9 text-sm font-semibold text-cyan-deep hover:underline">Elegir varios</button>}
                      </div>
                    </div>
                  </div>

                  <p role="status" className="border-y border-mist bg-mist/20 px-6 py-2.5 text-xs text-ink-soft lg:px-8">
                    {t ? <>
                      <strong className="font-semibold text-ink">{formatearNumero(t.unidades)} {t.unidades === 1 ? "unidad" : "unidades"}</strong> en {formatearNumero(t.fichas)} {t.fichas === 1 ? "ficha" : "fichas"}
                      {t.suma > 0 && <> · los propios costaron {formatearPesos(t.suma)} y valen {formatearPesos(t.sumaActual)} hoy</>}
                      {vista === "registro" && <> · {formatearPesos(t.valor)} solo como dato. Son los que ya estaban antes de junio de 2026, los dados de baja y los extraviados: no suman en ninguna cifra.</>}
                    </> : "Contando…"}
                  </p>

                  {lista.error ? (
                    <p role="alert" className="px-6 py-10 text-center text-sm text-peligro lg:px-8">
                      No se pudo cargar la lista: {lista.error}{" "}
                      <button type="button" onClick={lista.recargar} className="font-semibold underline">Reintentar</button>
                    </p>
                  ) : lista.cargando && lista.filas.length === 0 ? (
                    <p className="px-6 py-14 text-center text-sm text-ink-soft lg:px-8">{sinSincronizar ? "Trayendo los activos desde Pagnol por primera vez…" : "Cargando activos…"}</p>
                  ) : lista.filas.length === 0 ? (
                    <div className="px-6 py-14 text-center text-sm text-ink-soft lg:px-8">
                      <p>{texto.trim() ? `Nada coincide con «${texto.trim()}».` : "No hay activos con estos filtros."}</p>
                      {vista === "vigentes" && <button type="button" onClick={() => cambiarVista("todos")} className="mt-2 font-semibold text-cyan-deep hover:underline">Buscar también en los que son solo registro</button>}
                    </div>
                  ) : (
                    <div className={lista.cargando ? "opacity-60 transition-opacity" : undefined}>
                      <ListaActivos filas={lista.filas} lugarDe={lugarDe} elegidos={elegidos} eligiendo={eligiendo} alElegir={elegir}
                        alAbrir={(f) => { setAvisoDetalle(null); setDetalle(f); }} />
                    </div>
                  )}
                  {lista.hayMas && !lista.error && (
                    <div className="flex justify-center border-t border-mist px-6 py-4">
                      <button type="button" onClick={lista.cargarMas} disabled={lista.cargandoMas}
                        className="rounded-full border border-mist-deep px-5 py-2 text-sm font-semibold text-ink-soft transition-colors hover:border-ink hover:text-ink disabled:opacity-60">
                        {lista.cargandoMas ? "Cargando…" : `Cargar más${t ? ` (${formatearNumero(t.filas - lista.filas.length)} filas)` : ""}`}
                      </button>
                    </div>
                  )}
                  {eligiendo && (
                    <div className="sticky bottom-0 z-10 flex flex-wrap items-center gap-x-4 gap-y-2 rounded-b-2xl border-t border-mist-deep bg-white px-6 py-3 text-sm shadow-[0_-8px_16px_-12px_rgba(0,0,0,0.25)] max-md:pb-20 lg:px-8 lg:pr-44">
                      <span className="text-ink-soft">{elegidos.size === 0 ? "Marca los que quieras editar juntos" : `${formatearNumero(elegidos.size)} ${elegidos.size === 1 ? "elegido" : "elegidos"}`}</span>
                      <button type="button" disabled={eligiendoTodos || !t?.fichas} onClick={() => void elegirTodosLosQueCoinciden()} className="font-semibold text-cyan-deep hover:underline disabled:opacity-50">
                        {eligiendoTodos ? "Eligiendo…" : `Elegir los ${formatearNumero(t?.fichas ?? 0)}`}
                      </button>
                      <span className="flex gap-3 sm:ml-auto">
                        <button type="button" onClick={terminarSeleccion} className="font-semibold text-ink-soft hover:text-ink hover:underline">Cancelar</button>
                        <button type="button" disabled={elegidos.size === 0} onClick={() => setMasivo(true)} className="rounded-full bg-cyan-deep px-5 py-2 font-semibold text-white hover:bg-cyan-hondo disabled:opacity-50">Editar</button>
                      </span>
                    </div>
                  )}
                </section>
              )}
            </>
          );
        }}
      </Contenido>

      {abierta && (
        <DetalleActivo key={abierta.clave} activo={abierta} tramos={tramos} lugar={lugarDe(abierta)} origen={nombre(abierta.origen)}
          actualizando={sincronizando === abierta.pagnolId && sincronizando !== null} aviso={avisoDetalle}
          alEditar={puedeEditar ? () => { setEdicion(abierta); setDetalle(null); } : null}
          alActualizar={abierta.pagnolId ? () => void actualizar("uno", abierta.pagnolId as string) : null}
          alCerrar={() => setDetalle(null)} />
      )}
      {edicion && <FormularioActivos key={edicion.clave} filas={[edicion]} contratos={listaContratos} alCerrar={() => setEdicion(null)} alGuardado={alGuardar} />}
      {nuevo && <FormularioNuevoActivo contratos={listaContratos} alCerrar={() => setNuevo(false)} alGuardado={(codigo) => { setAviso({ tono: "ok", texto: `Listo: ${codigo} quedó creado en Pagnol y valorizado en Valar.` }); recargarTodo(); }} />}
      {marcando && <MarcarLineas contratos={listaContratos} alCerrar={() => { setMarcando(false); recargarTodo(); }} />}
      {depreciando && tramos && <FormularioDepreciacion tramos={tramos} puedeEditar={puedeEditar} alCerrar={() => setDepreciando(false)} alGuardado={recargarTodo} />}
      {informe && tramos && <DialogoInforme filtros={filtros} tramos={tramos} alCerrar={() => setInforme(false)}
        descripcionFiltros={[
          vista === "vigentes" ? "Vigentes" : vista === "registro" ? "Solo registro" : null,
          ...puestos.map((p) => p.titulo),
          donde !== "todos" ? `en ${tituloLugar(donde)}` : null,
          texto.trim() ? `«${texto.trim()}»` : null,
        ].filter(Boolean).join(" · ") || "Todos los activos"} />}
      {masivo && <FormularioActivos key="masivo" filas={[...elegidos.values()]} contratos={listaContratos} alCerrar={() => setMasivo(false)} alGuardado={alGuardar} />}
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
function FormularioActivos({ filas, contratos, alCerrar, alGuardado }: {
  filas: ActivoFila[];
  contratos: ContratoBreve[];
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
