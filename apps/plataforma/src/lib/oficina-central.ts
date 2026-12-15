"use client";

import { detalleDeOtrosHaberes, type Haberes } from "./haberes";
import { todasLasFilas } from "./paginar";
import { supabase } from "./supabase";

/**
 * Dos preguntas distintas sobre cada egreso de Oficina Central (migración 0110):
 *  · la CATEGORÍA dice qué tipo de gasto es (compras, internet, mantención…);
 *  · el CENTRO DE COSTO dice para quién o para qué se gastó (Pagnol, Tokio, general…).
 * Las dos listas las edita la empresa desde la pantalla. Un egreso va siempre a
 * una categoría y a un solo centro: nunca se reparte.
 */
export type CategoriaOficina = {
  id: string;
  titulo: string;
  /** Inversión (equipos, herramientas): va aparte del gasto operativo. */
  esActivo: boolean;
  activa: boolean;
  orden: number;
};

export type CentroCosto = {
  id: string;
  nombre: string;
  activo: boolean;
  orden: number;
};

export const CENTRO_GENERAL = "general";

/** Categorías cuyo egreso no es mercadería: no se informan a Pagnol como ingreso. */
export const categoriasSinIngresoAPagnol: readonly string[] = ["arriendos", "servicios", "mantenciones"];

export type EstadoEgresoOficina = "pendiente" | "pagado";

export type EgresoOficina = {
  id: string;
  categoria: string;
  centro_costo: string;
  fecha: string;
  proveedor: string;
  descripcion: string;
  documento: string | null;
  neto: number;
  iva: number;
  total: number;
  estado: EstadoEgresoOficina;
  observaciones: string | null;
  /** Boleta de honorarios o de terceros (0129): sin IVA; el neto es el bruto. */
  boleta_honorarios: boolean;
  /** Pesos retenidos del bruto y enterados al SII; al prestador se le paga neto − retención. */
  retencion: number;
  /**
   * El proveedor del maestro (0146): de ahí sale la cuenta con que la nómina
   * lo paga. Vacío si es a una persona (un reembolso) o si es antiguo.
   */
  proveedor_id: string | null;
  /**
   * Si el egreso es una línea de una orden de compra de Oficina Central (0122):
   * la orden de la que sale. No se edita acá —se corrige en la orden— y cuenta
   * con la regla de costo de siempre: orden emitida, en su mes.
   */
  ordenId?: string;
  ordenNumero?: string;
  /**
   * Si salió de una rendición (0159): se corrige en la rendición, porque al
   * guardarla de nuevo sus gastos se rehacen y un cambio suelto se perdería.
   */
  rendicion_id?: string | null;
  /** Resueltos al cargar, para no pasar el catálogo por todas las pantallas. */
  categoriaTitulo: string;
  esActivo: boolean;
  centroNombre: string;
};

export type DatosEgresoOficina = Pick<EgresoOficina,
  "categoria" | "centro_costo" | "fecha" | "proveedor" | "proveedor_id" | "descripcion" | "documento" | "neto" | "iva" | "estado" | "observaciones">;

export async function cargarCatalogoOficina(): Promise<{ categorias: CategoriaOficina[]; centros: CentroCosto[] }> {
  const [cat, cen] = await Promise.all([
    supabase.from("categorias_oficina").select("id, titulo, es_activo, activa, orden").order("orden").order("titulo"),
    supabase.from("centros_costo_oficina").select("id, nombre, activo, orden").order("orden").order("nombre"),
  ]);
  if (cat.error) throw new Error(cat.error.message);
  if (cen.error) throw new Error(cen.error.message);
  return {
    categorias: (cat.data ?? []).map((c) => ({ id: c.id, titulo: c.titulo, esActivo: c.es_activo, activa: c.activa, orden: c.orden })),
    centros: (cen.data ?? []).map((c) => ({ id: c.id, nombre: c.nombre, activo: c.activo, orden: c.orden })),
  };
}

type Catalogo = Awaited<ReturnType<typeof cargarCatalogoOficina>>;

type FilaDeOrden = {
  id: string; orden_id: string; orden_numero: string; categoria: string; centro_costo: string; fecha: string;
  proveedor: string | null; descripcion: string | null; neto: number; iva: number; estado: string;
};

/**
 * Las líneas de las órdenes de compra de Oficina Central, como egresos (0122).
 * Sin la migración aplicada, o si falla, no hay ninguna: los egresos cargados a
 * mano se siguen viendo igual.
 */
async function cargarEgresosDeOrdenes(): Promise<FilaDeOrden[]> {
  const { data, error } = await supabase.rpc("egresos_oficina_de_ordenes");
  return error ? [] : ((data ?? []) as FilaDeOrden[]);
}

type FilaEgresoOficina = {
  id: string; categoria: string; centro_costo: string; fecha: string; proveedor: string | null;
  descripcion: string | null; documento: string | null; neto: number; iva: number; total: number;
  estado: string | null; observaciones: string | null; boleta_honorarios?: boolean | null; retencion?: number | null;
  proveedor_id?: string | null;
};

const COLUMNAS_EGRESO_OFICINA = "id, categoria, centro_costo, fecha, proveedor, descripcion, documento, neto, iva, total, estado, observaciones";

// Por tandas: Oficina Central suma decenas de egresos al mes y pasa las 1000 filas.
const egresosAMano = (columnas: string) =>
  todasLasFilas<FilaEgresoOficina>((d, h) =>
    supabase
      .from("egresos_oficina_central")
      .select(columnas)
      .order("fecha", { ascending: false })
      .order("creado_en", { ascending: false })
      .order("id")
      .range(d, h),
  );

export async function cargarEgresosOficina(catalogoDado?: Catalogo): Promise<EgresoOficina[]> {
  const [primera, deOrdenes, catalogo] = await Promise.all([
    egresosAMano(`${COLUMNAS_EGRESO_OFICINA}, boleta_honorarios, retencion, proveedor_id, rendicion_id`),
    cargarEgresosDeOrdenes(),
    catalogoDado ?? cargarCatalogoOficina(),
  ]);
  // Sin la 0146 la lista sigue cargando, sin el proveedor del maestro.
  const egresos =
    primera.error && /proveedor_id|rendicion_id/.test(primera.error.message)
      ? await egresosAMano(`${COLUMNAS_EGRESO_OFICINA}, boleta_honorarios, retencion`)
      : primera;
  if (egresos.error) throw new Error(egresos.error.message);
  const categorias = new Map(catalogo.categorias.map((c) => [c.id, c]));
  const centros = new Map(catalogo.centros.map((c) => [c.id, c]));
  const aMano = (egresos.data ?? []).map((fila) => ({
    ...fila,
    neto: Number(fila.neto),
    iva: Number(fila.iva),
    total: Number(fila.total),
    boleta_honorarios: Boolean(fila.boleta_honorarios),
    retencion: Number(fila.retencion ?? 0),
    proveedor_id: fila.proveedor_id ?? null,
    rendicion_id: (fila as { rendicion_id?: string | null }).rendicion_id ?? null,
  }));
  const porOrden = deOrdenes.map((fila) => ({
    id: fila.id,
    categoria: fila.categoria,
    centro_costo: fila.centro_costo,
    fecha: fila.fecha,
    proveedor: fila.proveedor ?? "",
    descripcion: fila.descripcion ?? "",
    // El documento de una compra por orden es la orden misma.
    documento: fila.orden_numero,
    neto: Number(fila.neto),
    iva: Number(fila.iva),
    total: Number(fila.neto) + Number(fila.iva),
    estado: fila.estado,
    observaciones: null,
    boleta_honorarios: false,
    retencion: 0,
    proveedor_id: null,
    ordenId: fila.orden_id,
    ordenNumero: fila.orden_numero,
  }));
  // Juntos y por fecha, lo más reciente primero, como venían los cargados a mano.
  const todos = porOrden.length > 0 ? [...aMano, ...porOrden].sort((a, b) => b.fecha.localeCompare(a.fecha)) : aMano;
  return todos.map((fila) => ({
    ...fila,
    categoriaTitulo: categorias.get(fila.categoria)?.titulo ?? fila.categoria,
    esActivo: categorias.get(fila.categoria)?.esActivo ?? false,
    centroNombre: centros.get(fila.centro_costo)?.nombre ?? fila.centro_costo,
  })) as EgresoOficina[];
}

/** La pantalla de Oficina Central: egresos y catálogo en una sola carga. */
export async function cargarOficina() {
  const catalogo = await cargarCatalogoOficina();
  return { ...catalogo, egresos: await cargarEgresosOficina(catalogo) };
}

/** Identificador legible para una categoría o un centro nuevo: «Mantención 4x4» → «mantencion_4x4». */
export function idDesdeNombre(nombre: string) {
  return nombre.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase()
    .replace(/[^a-z0-9]+/g, "_").replace(/^_+|_+$/g, "").slice(0, 40);
}

export function totalOficina(filas: EgresoOficina[]) {
  return filas.reduce((total, fila) => total + fila.neto, 0);
}

/* ── Personal de Oficina Central ──────────────────────────────────────────── */

/**
 * La nómina de un mes del personal de Oficina Central. Es la misma ficha que
 * el personal de un contrato (`Haberes`, migración 0052): un registro por mes
 * con los totales, y el PDF de la nómina adjunto. `horas_extra_cantidad`,
 * `total_haberes` y `costo_total` los calcula la base.
 */
export type NominaOficina = Haberes & {
  id: string;
  /** ISO del primer día del mes: "2026-09-01". */
  periodo: string;
  dotacion: number;
  horas_hombre: number;
  horas_extra_cantidad: number;
  total_haberes: number;
  costo_total: number;
  observaciones: string | null;
};

const NUMERICAS = [
  "dotacion", "horas_hombre",
  "sueldo_bruto", "hh_reemplazo", "hh_parada_planta", "hh_feriado_compensado", "hh_apoyo_oficina", "hh_otras",
  "monto_hh_reemplazo", "monto_hh_parada_planta", "monto_hh_feriado_compensado", "monto_hh_apoyo_oficina", "monto_hh_otras",
  "horas_extra_monto", "total_no_imponible", "otros_haberes", "descuento_trabajador", "leyes_sociales", "aporte_patronal",
  "horas_extra_cantidad", "total_haberes", "costo_total",
] as const;

export async function cargarNominasOficina(): Promise<NominaOficina[]> {
  const { data, error } = await supabase
    .from("nominas_oficina_central")
    .select(`id, periodo, observaciones, otros_haberes_detalle, ${NUMERICAS.join(", ")}`)
    .order("periodo", { ascending: false });
  if (error) throw new Error(error.message);

  return ((data ?? []) as unknown as Record<string, unknown>[]).map((n) => ({
    id: n.id as string,
    periodo: n.periodo as string,
    observaciones: (n.observaciones as string | null) ?? null,
    // Numeric de Postgres llega como texto: se convierte una vez acá.
    ...(Object.fromEntries(NUMERICAS.map((k) => [k, Number(n[k] ?? 0)])) as Record<(typeof NUMERICAS)[number], number>),
    otros_haberes_detalle: detalleDeOtrosHaberes(n.otros_haberes_detalle, Number(n.otros_haberes ?? 0)),
  }));
}
