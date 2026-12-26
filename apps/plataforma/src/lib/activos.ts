"use client";

import { supabase } from "./supabase";
import { traerTodo } from "./paginar";
import { TRAMOS_DE_FABRICA, validarTramos, type Tramo } from "./depreciacion";

/**
 * Los activos de la empresa (0096, 0109).
 *
 * Pagnol dice QUÉ activos existen y es la fuente de verdad. Valar guarda una fila
 * por cada uno en `activos_valar` con una copia mínima de cómo se ve allá (código,
 * nombre, estado, valor y fecha de compra) y lo que Pagnol no sabe y la gestión
 * necesita: para qué contrato se compró, dónde está hoy, de quién es y cuánto costó.
 *
 * La pantalla lee SOLO lo que arma la base sobre `activos_vista` (de a 50 filas, con lo
 * repetido junto, y con filtros y totales resueltos allá: 0175): no le pregunta a Pagnol al abrir. La copia se corrige sola con los
 * avisos de Pagnol, o a pedido con «Actualizar desde Pagnol».
 *
 * Un activo que llega de Pagnol sin una orden de Valar está «por identificar» hasta que alguien
 * confirma contrato de origen, ubicación y propiedad. El valor y la fecha que Valar
 * no haya puesto se toman de Pagnol.
 *
 * Lo comprado como «activo» que Pagnol no conoce (0100) también tiene su ficha:
 * una por unidad comprada, con el neto de la línea. Está en el contrato para el que se
 * compró y, al cerrarlo, pasa sola a Oficina Central (0172, lo resuelve la vista). No hay
 * que identificarla (0171): la compra ya dice contrato, valor, fecha y documento.
 */

export type Propiedad = "propio" | "arrendado" | "del_cliente";
export type Ubicacion = "oficina_central" | "contrato";

export const propiedades: { id: Propiedad; titulo: string }[] = [
  { id: "propio", titulo: "Propio" },
  { id: "arrendado", titulo: "Arrendado" },
  { id: "del_cliente", titulo: "Del cliente" },
];

/* ── Tipo de activo y vehículos (0155) ────────────────────────────────────── */

export type ClaseActivo = "vehiculo" | "herramienta_electrica" | "herramienta" | "equipo" | "maquinaria" | "instrumento" | "computacion" | "mobiliario" | "otro";
export const clasesActivo: { id: ClaseActivo; titulo: string }[] = [
  { id: "vehiculo", titulo: "Vehículo" },
  { id: "maquinaria", titulo: "Maquinaria" },
  { id: "equipo", titulo: "Equipo" },
  { id: "herramienta_electrica", titulo: "Herramienta eléctrica" },
  { id: "herramienta", titulo: "Herramienta" },
  { id: "instrumento", titulo: "Instrumento de medición" },
  { id: "computacion", titulo: "Computación" },
  { id: "mobiliario", titulo: "Mobiliario" },
  { id: "otro", titulo: "Otro" },
];
export const tituloClase = (c: ClaseActivo | null) => clasesActivo.find((x) => x.id === c)?.titulo ?? "Sin tipo";

/* ── Grupo (0173) ─────────────────────────────────────────────────────────── */

/** Activo: una ficha por bien. Herramienta menor (llaves, conos…): una ficha con su cantidad. */
export type GrupoActivo = "activo" | "herramienta_menor";
export const gruposActivo: { id: GrupoActivo; titulo: string }[] = [
  { id: "activo", titulo: "Activos" },
  { id: "herramienta_menor", titulo: "Herramienta menor" },
];

export type EstadoOperacion = "operativo" | "mantencion" | "fuera_servicio";
export const estadosOperacion: { id: EstadoOperacion; titulo: string; tono: "bueno" | "aviso" | "critico" }[] = [
  { id: "operativo", titulo: "Operativo", tono: "bueno" },
  { id: "mantencion", titulo: "En mantención", tono: "aviso" },
  { id: "fuera_servicio", titulo: "Fuera de servicio", tono: "critico" },
];
export const estadoOperacionDe = (e: EstadoOperacion | null | undefined) => estadosOperacion.find((x) => x.id === (e ?? "operativo"))!;

export const estadosActivo: Record<string, string> = {
  operativo: "Operativo",
  en_mantencion: "En mantención",
  extraviado: "Extraviado",
  de_baja: "De baja",
};

/** Los estados con los que se puede filtrar la lista: lo dado de baja queda como registro (0173). */
export const filtrosEstado = [
  { id: "operativo", titulo: "Operativos" },
  { id: "en_mantencion", titulo: "En mantención o fuera de servicio" },
  { id: "de_baja", titulo: "De baja" },
  { id: "extraviado", titulo: "Extraviados" },
];

export type ActivoFila = {
  /** Llave de la fila: el id de Pagnol, o `linea:<id>` si sale de una línea de compra. */
  clave: string;
  pagnolId: string | null;
  /** La línea de compra de la que sale, si Pagnol no lo conoce. */
  lineaId: string | null;
  codigo: string;
  nombre: string;
  estado: string;
  externalRef: string | null;
  /** Lo dijo su compra en Valar, o alguien lo confirmó a mano. */
  identificado: boolean;
  propiedad: Propiedad;
  /** Contrato para el que se compró (no cambia). */
  origen: string | null;
  /** El anexo para el que se compró, si se cierra aparte (0176); nulo = el contrato. */
  anexoOrigen: string | null;
  /** El origen no lo puso nadie: salió de la orden de compra con la que llegó. */
  origenDeLaOrden: boolean;
  /** Dónde está hoy; nulo si todavía no se identificó. */
  ubicacion: Ubicacion | null;
  /** El contrato donde está, si `ubicacion` es `contrato`. */
  contratoUbicacion: string | null;
  /** Unidades de la ficha y su grupo (0173). */
  cantidad: number;
  grupo: GrupoActivo;
  /** Ya estaba antes de junio de 2026: su valor es solo un dato y no suma en ninguna cifra (0173). */
  previo: boolean;
  /** Neto en CLP, total de la ficha: el de Valar y, si no hay, el de Pagnol (o el de la línea de compra). */
  valor: number | null;
  valorDe: "valar" | "pagnol" | "compra" | null;
  fecha: string | null;
  observaciones: string;
  /** Cómo llegó a la lista: manual, orden de compra, contado, rendición, caja chica, tarjeta o Pagnol. */
  origenRegistro: OrigenRegistro;
  /** Tipo de activo, patente y estado de operación (0155). Nulos sin la migración. */
  clase: ClaseActivo | null;
  patente: string | null;
  estadoOperacion: EstadoOperacion | null;
  /** Depreciación interna (0148): solo de los propios con valor. */
  porcentajeDepreciado: number | null;
  valorActual: number | null;
  /** Dónde está físicamente y quién lo tiene, según Pagnol. */
  ubicacionPagnol: string | null;
  responsablePagnol: string | null;
  documento: string | null;
  ordenNumero: string | null;
  compraId: string | null;
};

export type OrigenRegistro = "manual" | "inventario" | "orden_compra" | "contado" | "rendicion" | "caja_chica" | "tarjeta" | "integracion" | "pagnol";

export const origenesRegistro: Record<OrigenRegistro, string> = {
  manual: "Ingreso manual",
  inventario: "Inventario",
  orden_compra: "Orden de compra",
  contado: "Compra al contado",
  rendicion: "Rendición",
  caja_chica: "Caja chica",
  tarjeta: "Tarjeta de crédito",
  integracion: "Otra integración",
  pagnol: "Creado en Pagnol",
};

/** Una fila de `activos_vista`. */
type FilaVista = {
  clave: string;
  pagnol_id: string | null;
  linea_id: string | null;
  codigo: string;
  nombre: string;
  estado: string;
  external_ref: string | null;
  identificado: boolean;
  propiedad: Propiedad;
  origen: string | null;
  origen_de_la_orden: boolean;
  ubicacion: Ubicacion | null;
  contrato_ubicacion: string | null;
  valor: number | string | null;
  valor_de: "valar" | "pagnol" | "compra" | null;
  fecha: string | null;
  observaciones: string;
  origen_registro: OrigenRegistro;
  porcentaje_depreciado: number | string | null;
  valor_actual: number | string | null;
  ubicacion_pagnol: string | null;
  responsable_pagnol: string | null;
  documento: string | null;
  orden_numero: string | null;
  compra_id: string | null;
  clase?: ClaseActivo | null;
  patente?: string | null;
  estado_operacion?: EstadoOperacion | null;
  cantidad?: number | string | null;
  grupo?: GrupoActivo | null;
  previo?: boolean | null;
  anexo_origen?: string | null;
};

const aFila = (r: FilaVista): ActivoFila => ({
  clave: r.clave,
  pagnolId: r.pagnol_id,
  lineaId: r.linea_id,
  codigo: r.codigo,
  nombre: r.nombre,
  estado: r.estado,
  externalRef: r.external_ref,
  identificado: r.identificado,
  propiedad: r.propiedad,
  origen: r.origen,
  origenDeLaOrden: r.origen_de_la_orden,
  ubicacion: r.ubicacion,
  contratoUbicacion: r.contrato_ubicacion,
  valor: r.valor == null ? null : Number(r.valor),
  valorDe: r.valor_de,
  fecha: r.fecha,
  observaciones: r.observaciones ?? "",
  origenRegistro: r.origen_registro ?? "pagnol",
  porcentajeDepreciado: r.porcentaje_depreciado == null ? null : Number(r.porcentaje_depreciado),
  valorActual: r.valor_actual == null ? null : Number(r.valor_actual),
  ubicacionPagnol: r.ubicacion_pagnol,
  responsablePagnol: r.responsable_pagnol,
  documento: r.documento,
  ordenNumero: r.orden_numero,
  compraId: r.compra_id,
  clase: r.clase ?? null,
  patente: r.patente ?? null,
  estadoOperacion: r.estado_operacion ?? null,
  cantidad: Number(r.cantidad ?? 1),
  grupo: r.grupo ?? "activo",
  previo: r.previo ?? false,
  anexoOrigen: r.anexo_origen ?? null,
});

export const SIN_IDENTIFICAR = "sin_identificar";

export type VistaDeActivos = "vigentes" | "registro" | "todos";
export type OrdenDeActivos = "reciente" | "valor" | "nombre";

export type FiltrosActivos = {
  texto: string;
  propiedad: "todos" | Propiedad;
  /** `todos`, `oficina_central`, `sin_identificar` o el id de un contrato. */
  donde: string;
  /** `todos`, `sin_identificar` (sin contrato de origen) o el id de un contrato. */
  origen: string;
  /** `todos` o un origen de registro. */
  registro?: string;
  /** `todos`, `sin_tipo` o una clase (0155). */
  clase?: string;
  /** `todos` o un grupo; `todos` o un estado (0173). */
  grupo?: string;
  estado?: string;
  /** Lo que está en uso, solo lo que queda como registro (ya estaba, de baja o extraviado), o todo (0175). */
  vista?: VistaDeActivos;
  orden?: OrdenDeActivos;
  /** Fecha de compra desde / hasta (YYYY-MM-DD), o vacío. */
  compradoDesde?: string;
  compradoHasta?: string;
};

/** Saca lo que rompería la sintaxis de `.or()` de PostgREST. */
const limpiarBusqueda = (t: string) => t.replace(/[,()*%\\"]/g, " ").replace(/\s+/g, " ").trim();

/** Una fila de la lista: lo igual y en el mismo lugar va junto, con sus fichas adentro (0175). */
export type FilaDeLista = {
  clave: string;
  nombre: string;
  unidades: number;
  valor: number | null;
  valorActual: number | null;
  fichas: ActivoFila[];
};

export type TandaDeActivos = {
  filas: FilaDeLista[];
  /** De todo lo que cumple los filtros, no solo de lo que se ve. */
  totales: { filas: number; fichas: number; unidades: number; valor: number; suma: number; sumaActual: number };
  /** Unidades en cada lugar con los demás filtros puestos. */
  lugares: { id: string; unidades: number }[];
};

type TandaCruda = {
  totales: { filas: number; fichas: number; unidades: number | string; valor: number | string; suma: number | string; suma_actual: number | string };
  lugares: { id: string; unidades: number | string }[];
  filas: { clave: string; nombre: string; unidades: number | string; valor: number | string | null; valor_actual: number | string | null; fichas: FilaVista[] }[];
};

/** Una tanda de la lista, con filtros, orden, totales y lo repetido junto: todo lo resuelve la base. */
export async function cargarListaActivos(f: FiltrosActivos, desde: number, cuantos: number): Promise<TandaDeActivos> {
  const { data, error } = await supabase.rpc("lista_activos", { p: f, p_desde: desde, p_cuantos: cuantos });
  if (error) throw new Error(mensajeDeVista(error.message));
  const r = data as TandaCruda;
  const t = r.totales;
  return {
    totales: { filas: t.filas, fichas: t.fichas, unidades: Number(t.unidades), valor: Number(t.valor), suma: Number(t.suma), sumaActual: Number(t.suma_actual) },
    lugares: r.lugares.map((l) => ({ id: l.id, unidades: Number(l.unidades) })),
    filas: r.filas.map((g) => ({
      clave: g.clave,
      nombre: g.nombre,
      unidades: Number(g.unidades),
      valor: g.valor == null ? null : Number(g.valor),
      valorActual: g.valor_actual == null ? null : Number(g.valor_actual),
      fichas: g.fichas.map(aFila),
    })),
  };
}

/** TODOS los que cumplen los filtros: para elegirlos de golpe e identificarlos juntos. */
export async function cargarTodosLosActivos(f: FiltrosActivos): Promise<ActivoFila[]> {
  const filas = await traerTodo<FilaVista>((d, h) =>
    supabase.rpc("activos_filtrados", { p: f }).order("fecha", { ascending: false, nullsFirst: false }).order("clave").range(d, h));
  return filas.map(aFila);
}

function mensajeDeVista(mensaje: string): string {
  return /lista_activos|activos_filtrados/.test(mensaje) && /exist|schema cache|could not find/i.test(mensaje)
    ? "Falta aplicar la migración 0175 en la base."
    : /activos_vista|resumen_activos/.test(mensaje) && /exist|schema cache/i.test(mensaje)
      ? "Falta aplicar la migración 0148 en la base."
      : mensaje;
}

export type ResumenActivos = {
  total: number;
  /** Unidades de todas las fichas, y fichas de baja o extraviadas (0173). */
  unidades: number;
  /** Unidades de los que suman (0175). */
  unidadesPropias: number;
  deBaja: number;
  /** Los que ya estaban antes de contar: cuántos son y cuánto valen, sin sumar. */
  previos: number;
  previosValor: number;
  propios: number;
  arrendados: number;
  delCliente: number;
  patrimonio: number;
  /** El valor de compra menos la depreciación interna, a hoy. */
  valorActual: number;
  tramos: Tramo[];
  porRegistro: Partial<Record<OrigenRegistro, number>>;
  conValor: number;
  sinValor: number;
  costoArriendos: number;
  porIdentificar: number;
  /** La última vez que se puso al día con Pagnol (de un aviso o de un «Actualizar»). */
  ultimaSync: string | null;
  completaSync: string | null;
  lugares: { id: string; cantidad: number; valor: number; valorActual: number; previo: number }[];
  origenes: { id: string; cantidad: number; valor: number; valorActual: number; enOficina: number; enSuContrato: number; enOtro: number; sinUbicar: number }[];
};

type ResumenCrudo = {
  total: number;
  unidades?: number | string;
  unidades_propias?: number | string;
  de_baja?: number;
  previos?: number;
  previos_valor?: number | string;
  propios: number;
  arrendados: number;
  del_cliente: number;
  patrimonio: number | string;
  valor_actual: number | string;
  tramos: Tramo[] | null;
  por_registro: Partial<Record<OrigenRegistro, number>> | null;
  con_valor: number;
  sin_valor: number;
  costo_arriendos: number | string;
  por_identificar: number;
  ultima_sync: string | null;
  completa_sync: string | null;
  lugares: { id: string; cantidad: number; valor: number | string; valor_actual: number | string; previo?: number | string }[];
  origenes: { id: string; cantidad: number; valor: number | string; valor_actual: number | string; en_oficina: number; en_su_contrato: number; en_otro: number; sin_ubicar: number }[];
};

/** Las cifras de arriba: calculadas en la base sobre todos los activos, sin traerlos. */
export async function cargarResumenActivos(): Promise<ResumenActivos> {
  const { data, error } = await supabase.rpc("resumen_activos");
  if (error) throw new Error(mensajeDeVista(error.message));
  const r = data as ResumenCrudo;
  return {
    total: r.total,
    unidades: Number(r.unidades ?? r.total),
    unidadesPropias: Number(r.unidades_propias ?? r.propios),
    deBaja: r.de_baja ?? 0,
    previos: r.previos ?? 0,
    previosValor: Number(r.previos_valor ?? 0),
    propios: r.propios,
    arrendados: r.arrendados,
    delCliente: r.del_cliente,
    patrimonio: Number(r.patrimonio),
    valorActual: Number(r.valor_actual ?? 0),
    tramos: r.tramos ?? TRAMOS_DE_FABRICA,
    porRegistro: r.por_registro ?? {},
    conValor: r.con_valor,
    sinValor: r.sin_valor,
    costoArriendos: Number(r.costo_arriendos),
    porIdentificar: r.por_identificar,
    ultimaSync: r.ultima_sync,
    completaSync: r.completa_sync,
    lugares: r.lugares.map((l) => ({ id: l.id, cantidad: l.cantidad, valor: Number(l.valor), valorActual: Number(l.valor_actual ?? 0), previo: Number(l.previo ?? 0) })),
    origenes: r.origenes.map((o) => ({
      id: o.id,
      cantidad: o.cantidad,
      valor: Number(o.valor),
      valorActual: Number(o.valor_actual ?? 0),
      enOficina: o.en_oficina,
      enSuContrato: o.en_su_contrato,
      enOtro: o.en_otro,
      sinUbicar: o.sin_ubicar,
    })),
  };
}

export type ResultadoSincronia = { ok: true; revisados: number; cambiados: number; modo: string } | { ok: false; error: string };

/** «Actualizar desde Pagnol»: un activo, lo que cambió desde la última vez, o todo. */
export async function actualizarDesdePagnol(modo: "uno" | "cambios" | "todo", id?: string): Promise<ResultadoSincronia> {
  const { data } = await supabase.auth.getSession();
  const token = data.session?.access_token;
  if (!token) return { ok: false, error: "La sesión expiró. Vuelve a ingresar." };
  try {
    const r = await fetch("/api/pagnol/activos/", {
      method: "POST",
      headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
      body: JSON.stringify({ modo, id }),
    });
    return (await r.json()) as ResultadoSincronia;
  } catch {
    return { ok: false, error: "No se pudo conectar con la plataforma para actualizar desde Pagnol." };
  }
}

/** Lo que se puede cambiar: en una fila o en varias a la vez. Lo que no viene, queda como estaba. */
export type CambiosDeActivo = Partial<{
  propiedad: Propiedad;
  origen: string | null;
  ubicacion: Ubicacion;
  contratoUbicacion: string | null;
  valor: number | null;
  fecha: string | null;
  observaciones: string;
  clase: ClaseActivo | null;
  patente: string | null;
  estadoOperacion: EstadoOperacion | null;
  grupo: GrupoActivo;
  previo: boolean;
  /** Solo de lo que sale de una compra: el de Pagnol se cambia en Pagnol. */
  estado: string;
}>;

/** Guarda lo identificado de uno o varios activos (crea la fila de Valar si no existía). */
export async function guardarActivos(filas: ActivoFila[], c: CambiosDeActivo) {
  const filasNuevas = filas.map((f) => {
    const ubicacion = c.ubicacion ?? f.ubicacion ?? "oficina_central";
    const contratoUbicacion = ubicacion === "contrato" ? (c.contratoUbicacion !== undefined ? c.contratoUbicacion : f.contratoUbicacion) : null;
    if (ubicacion === "contrato" && !contratoUbicacion) {
      throw new Error("Elige en qué contrato están los activos.");
    }
    return {
      pagnol_activo_id: f.pagnolId,
      linea_id: f.lineaId,
      codigo: f.codigo,
      nombre: f.nombre,
      propiedad: c.propiedad ?? f.propiedad,
      contrato_origen_id: c.origen !== undefined ? c.origen : f.origen,
      ubicacion,
      contrato_ubicacion_id: contratoUbicacion,
      // El valor de Pagnol no se copia como propio: mientras Valar no ponga el suyo, manda el de Pagnol.
      valor: c.valor !== undefined ? c.valor : f.valorDe === "valar" ? f.valor : null,
      fecha_compra: c.fecha !== undefined ? c.fecha : f.fecha,
      observaciones: (c.observaciones !== undefined ? c.observaciones : f.observaciones).trim() || null,
      // 0155: solo si se tocaron, así guardar sigue andando sin la migración.
      ...(c.clase !== undefined ? { clase: c.clase } : {}),
      ...(c.patente !== undefined ? { patente: c.patente?.trim().toUpperCase() || null } : {}),
      ...(c.estadoOperacion !== undefined ? { estado_operacion: c.estadoOperacion } : {}),
      // 0173
      ...(c.grupo !== undefined ? { grupo: c.grupo } : {}),
      ...(c.previo !== undefined ? { previo: c.previo } : {}),
      ...(c.estado !== undefined && f.lineaId ? { estado: c.estado } : {}),
      identificado: true,
    };
  });
  // Cada tipo de ficha tiene su propia llave de conflicto.
  const deLaPagnol = filasNuevas.filter((n) => n.pagnol_activo_id);
  const deLaCompra = filasNuevas.filter((n) => !n.pagnol_activo_id);
  if (deLaPagnol.length) {
    const { error } = await supabase.from("activos_valar").upsert(deLaPagnol, { onConflict: "empresa_id,pagnol_activo_id" });
    if (error) throw new Error(error.message);
  }
  if (deLaCompra.length) {
    const { error } = await supabase.from("activos_valar").upsert(deLaCompra, { onConflict: "empresa_id,linea_id" });
    if (error) throw new Error(error.message);
  }
}

/** ¿Suma al patrimonio? Los propios que no están dados de baja ni extraviados, ni estaban de antes. */
export const sumaAlPatrimonio = (f: ActivoFila) => f.propiedad === "propio" && f.estado !== "de_baja" && f.estado !== "extraviado" && !f.previo;

/* ── Depreciación interna (0148) ──────────────────────────────────────────── */

/** Guarda los tramos de la empresa. Valida antes: el porcentaje tiene que subir con los meses. */
export async function guardarTramos(tramos: Tramo[]) {
  const problema = validarTramos(tramos);
  if (problema) throw new Error(problema);
  const orden = [...tramos].sort((a, b) => a.meses - b.meses);
  const { data: sesion } = await supabase.rpc("empresa_actual");
  const { error } = await supabase.from("activos_depreciacion").upsert({ empresa_id: sesion as string, tramos: orden }, { onConflict: "empresa_id" });
  if (error) throw new Error(error.message);
}

/* ── Marcar como activo lo que ya se compró ───────────────────────────────── */

export type LineaDeCompra = {
  id: string;
  contratoId: string;
  fecha: string | null;
  tercero: string;
  detalle: string;
  neto: number;
  esActivo: boolean;
  reembolsable: boolean;
};

/** Busca líneas de costo por detalle o proveedor (las 30 más recientes que coinciden). */
export async function buscarLineasDeCompra(texto: string, contrato: string): Promise<LineaDeCompra[]> {
  const t = limpiarBusqueda(texto);
  /* Sin sueldos ni finiquitos: no son compras y no pueden ser un activo. */
  let q = supabase
    .from("costos_unificados")
    .select("id, contrato_id, fecha, tercero, detalle, neto, es_activo, tipo")
    .neq("familia", "personal");
  if (t) q = q.or(`detalle.ilike.*${t}*,tercero.ilike.*${t}*`);
  if (contrato !== "todos") q = q.eq("contrato_id", contrato);
  const { data, error } = await q.order("fecha", { ascending: false, nullsFirst: false }).limit(30);
  if (error) throw new Error(error.message);
  return (data ?? []).map((r) => ({
    id: String(r.id),
    contratoId: r.contrato_id as string,
    fecha: r.fecha as string | null,
    tercero: (r.tercero as string) ?? "",
    detalle: (r.detalle as string) ?? "",
    neto: Number(r.neto ?? 0),
    esActivo: Boolean(r.es_activo),
    reembolsable: r.tipo === "reembolsable",
  }));
}

/** Marca o desmarca una línea ya comprada como activo. El gasto del contrato no se mueve (0099). */
export async function marcarLineaActivo(lineaId: string, activo: boolean) {
  const { error } = await supabase.rpc("marcar_linea_activo", { p_linea: lineaId, p_activo: activo });
  if (error) throw new Error(error.message);
}

/* ── Ingreso manual: se crea en Pagnol y Valar guarda la valorización ─────── */

export type ActivoManual = {
  nombre: string;
  codigo: string;
  valor: number;
  fecha: string;
  propiedad: Propiedad;
  origen: string | null;
  ubicacion: Ubicacion;
  contratoUbicacion: string | null;
  observaciones: string;
};

export type ResultadoActivoManual = { ok: true; codigo: string } | { ok: false; error: string };

export async function crearActivoManual(a: ActivoManual): Promise<ResultadoActivoManual> {
  const { data } = await supabase.auth.getSession();
  const token = data.session?.access_token;
  if (!token) return { ok: false, error: "La sesión expiró. Vuelve a ingresar." };
  try {
    const r = await fetch("/api/pagnol/activos/nuevo/", {
      method: "POST",
      headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
      body: JSON.stringify(a),
    });
    return (await r.json()) as ResultadoActivoManual;
  } catch {
    return { ok: false, error: "No se pudo conectar con la plataforma para crear el activo." };
  }
}
