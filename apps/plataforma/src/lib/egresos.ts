"use client";
import { netoDesdeTotal } from "./iva";

import type { Datos } from "./campos";
import { detalleDeOtrosHaberes, motivosHhExtra, type MontoHh, type OtroHaber } from "./haberes";
import { supabase } from "./supabase";
import { todasLasFilas } from "./paginar";

/**
 * Egresos del módulo: compras, servicios y costo de personal.
 *
 * Estas tres tablas son las que forman el costo real de cada contrato. El
 * Dashboard no guarda ese número: lo lee de la vista `contratos_resumen`, que
 * lo suma desde acá.
 */

/* ── Compras ──────────────────────────────────────────────────────────────── */

/**
 * Ordinario: costo propio de la obra, va contra el presupuesto.
 * Reembolsable: se le recupera al mandante, así que no castiga el margen.
 * Activo: inversión (equipos, herramientas, mobiliario); no es consumo, así
 * que tampoco resta de la rentabilidad del contrato (0075).
 */
export type TipoCompra = "ordinario" | "reembolsable" | "activo";

export const tiposCompra: { id: TipoCompra; titulo: string }[] = [
  { id: "ordinario", titulo: "Ordinario" },
  { id: "reembolsable", titulo: "Gasto reembolsable" },
  { id: "activo", titulo: "Activo (inversión)" },
];

export type EstadoPagoCompra = "pendiente" | "pagada" | "anulada";

export type Compra = {
  /** El anexo al que se carga (0059); nulo = contrato base. */
  anexoId: string | null;
  /** Los campos propios del contrato. */
  datos: Datos;
  id: string;
  contratoId: string;
  contrato: string;
  /** El nombre tal como quedó escrito en el documento del proveedor. */
  proveedor: string;
  /** Con quién se compró, del maestro de Abastecimiento. Nulo en las compras viejas. */
  proveedorId: string | null;
  /** En qué línea de la planilla del contrato entra. */
  categoriaId: string | null;
  documento: string | null;
  detalle: string;
  tipo: TipoCompra;
  neto: number;
  iva: number;
  total: number;
  fecha: string;
  periodoControl: string;
  estadoPago: EstadoPagoCompra;
  /** La OC de la que es factura. Esas se editan desde el ciclo de la orden. */
  ordenId: string | null;
  /** "reembolso": lo pagó alguien de su bolsillo y se le devuelve (0068). */
  origen: OrigenCompra;
  /** En un reembolso, quién rindió: a quién se le devuelve. */
  rendidoPor: string | null;
  /** Cuándo se pagó; en un reembolso, cuándo se devolvió. */
  fechaPago: string | null;
  /** Boleta de honorarios o de terceros (0129): sin IVA; el neto es el bruto. */
  boletaHonorarios: boolean;
  /** Pesos retenidos del bruto y enterados al SII; al prestador se le paga neto − retención. */
  retencion: number;
};

export type OrigenCompra = "proveedor" | "reembolso";

type FilaCompra = {
  anexo_id?: string | null;
  datos: Datos | null;
  id: string;
  contrato_id: string;
  proveedor: string;
  proveedor_id: string | null;
  categoria_id: string | null;
  documento: string | null;
  detalle: string;
  tipo: TipoCompra;
  neto: number;
  iva: number;
  total: number;
  fecha: string;
  periodo_control: string | null;
  estado_pago: EstadoPagoCompra;
  orden_id: string | null;
  origen?: OrigenCompra;
  rendido_por?: string | null;
  fecha_pago?: string | null;
  boleta_honorarios?: boolean | null;
  retencion?: number | null;
  contratos: { nombre: string } | null;
};

const COLUMNAS_COMPRA =
  "id, contrato_id, proveedor, proveedor_id, categoria_id, documento, detalle, tipo, neto, iva, total, fecha, periodo_control, estado_pago, orden_id, anexo_id, datos, origen, rendido_por, fecha_pago, contratos(nombre)";

export async function cargarCompras(): Promise<Compra[]> {
  const consultar = (columnas: string) => supabase.from("compras").select(columnas).order("fecha", { ascending: false });
  let { data, error } = await consultar(`${COLUMNAS_COMPRA}, boleta_honorarios, retencion`);
  // Sin la 0129 la lista sigue cargando, sin boletas de honorarios.
  if (error && /boleta_honorarios|retencion/.test(error.message)) ({ data, error } = await consultar(COLUMNAS_COMPRA));
  if (error) throw new Error(error.message);

  return ((data ?? []) as unknown as FilaCompra[]).map((f) => ({
    id: f.id,
    contratoId: f.contrato_id,
    anexoId: (f.anexo_id as string | null | undefined) ?? null,
    datos: f.datos ?? {},
    contrato: f.contratos?.nombre ?? f.contrato_id,
    proveedor: f.proveedor,
    proveedorId: f.proveedor_id,
    categoriaId: f.categoria_id,
    documento: f.documento,
    detalle: f.detalle,
    tipo: f.tipo,
    neto: f.neto,
    iva: f.iva,
    total: f.total,
    fecha: f.fecha,
    periodoControl: f.periodo_control ?? `${f.fecha.slice(0, 7)}-01`,
    estadoPago: f.estado_pago,
    ordenId: f.orden_id ?? null,
    origen: f.origen ?? "proveedor",
    rendidoPor: f.rendido_por ?? null,
    fechaPago: f.fecha_pago ?? null,
    boletaHonorarios: Boolean(f.boleta_honorarios),
    retencion: Number(f.retencion ?? 0),
  }));
}

/**
 * Las líneas de una compra directa (0053). Una compra anterior a las líneas no
 * tiene ninguna: el formulario la muestra como una sola, con su detalle y neto.
 */
export async function cargarLineasDeCompra(compraId: string) {
  const { data, error } = await supabase
    .from("factura_items")
    .select("item_id, items_compra(contrato_id, descripcion, unidad, cantidad, precio_unitario, iva, categoria_id, tipo, tipo_documento, documento, comercio, fecha_documento)")
    .eq("compra_id", compraId)
    .order("item_id");
  if (error) throw new Error(error.message);
  type Fila = {
    item_id: string;
    items_compra: {
      contrato_id: string; descripcion: string; unidad: string; cantidad: number; precio_unitario: number; iva: number; categoria_id: string | null; tipo: TipoCompra;
      tipo_documento: TipoDocumentoRendicion | null; documento: string | null; comercio: string | null; fecha_documento: string | null;
    } | null;
  };
  return ((data ?? []) as unknown as Fila[])
    .filter((f) => f.items_compra)
    .map((f) => ({
      contratoId: f.items_compra!.contrato_id,
      descripcion: f.items_compra!.descripcion,
      unidad: f.items_compra!.unidad,
      cantidad: Number(f.items_compra!.cantidad),
      precio_unitario: Number(f.items_compra!.precio_unitario),
      categoria_id: f.items_compra!.categoria_id ?? "",
      tipo: f.items_compra!.tipo,
      iva: Number(f.items_compra!.iva ?? 0),
      tipo_documento: f.items_compra!.tipo_documento,
      documento: f.items_compra!.documento ?? "",
      comercio: f.items_compra!.comercio ?? "",
      fecha_documento: f.items_compra!.fecha_documento ?? "",
    }));
}

/* ── Reembolsos (rendiciones) ─────────────────────────────────────────────── */

/** El comprobante de cada gasto de una rendición. */
export type TipoDocumentoRendicion = "boleta" | "factura" | "otro";

export const tiposDocumentoRendicion: { id: TipoDocumentoRendicion; titulo: string }[] = [
  { id: "boleta", titulo: "Boleta" },
  { id: "factura", titulo: "Factura" },
  { id: "otro", titulo: "Sin documento / otro" },
];

/**
 * Cuánto cuesta un gasto rendido, según su comprobante. Con FACTURA el IVA se
 * recupera: el costo es el neto (lo pagado / 1,19). Con BOLETA u otro
 * comprobante no se recupera: el costo es todo lo pagado.
 */
export function costoRendido(pagado: number, tipo: TipoDocumentoRendicion) {
  const neto = tipo === "factura" ? netoDesdeTotal(pagado) : pagado;
  return { neto, iva: pagado - neto };
}

/** El código de una rendición: "RE-9500013862-2026-10", con correlativo si el mes ya tiene una. */
export function siguienteIdReembolso(existentes: Compra[], contratoId: string, periodo: string) {
  const base = `RE-${contratoId.replace(/^C-/, "")}-${periodo.slice(0, 7)}`;
  const usados = new Set(existentes.map((c) => c.id));
  if (!usados.has(base)) return base;
  let n = 2;
  while (usados.has(`${base}-${n}`)) n += 1;
  return `${base}-${n}`;
}

/** Guarda la compra con sus líneas, entera o nada (función de la base, 0053). */
export async function guardarCompraDirecta(datos: {
  id: string;
  contratoId: string;
  proveedorId: string;
  proveedor: string;
  documento: string;
  fecha: string;
  periodoControl: string;
  /** El anexo al que se carga; null = contrato base. */
  anexoId?: string | null;
  iva: number;
  datos: Datos;
  lineas: {
    descripcion: string; unidad: string; cantidad: number; precio_unitario: number; categoria_id: string; tipo: TipoCompra;
    /** El contrato de la línea, si se reparte (0150). Vacío u omitido = el del documento. */
    contrato_id?: string;
    /** Solo en rendiciones (0068): false = sin IVA aunque la categoría lo lleve (una boleta). */
    afecto?: boolean;
    tipo_documento?: TipoDocumentoRendicion;
    documento?: string;
    comercio?: string;
    fecha_documento?: string | null;
  }[];
  /** Compra hecha por fuera: se ingresa directo como pagada. Omitido = no se toca. */
  estadoPago?: EstadoPagoCompra;
  /** El día real en que se pagó (si va pagada). Sin él, hoy: antes era siempre hoy y movía la fecha al editar. */
  fechaPago?: string | null;
  /** Una rendición: quién pagó, y si ya se le devolvió. */
  reembolso?: { rendidoPor: string; devuelto: boolean; fechaDevolucion: string };
  /**
   * Boleta de honorarios (0129): la retención en pesos, o null si no es boleta.
   * `teniaBoleta`: la compra guardada ya era boleta. Omitido = no se toca.
   */
  honorarios?: { retencion: number | null; teniaBoleta: boolean };
}) {
  const marcarBoleta = async (boleta: boolean, retencion: number) => {
    const { error } = await supabase.from("compras").update({ boleta_honorarios: boleta, retencion }).eq("id", datos.id);
    if (error) {
      throw new Error(/boleta_honorarios|retencion/.test(error.message)
        ? "Para guardar boletas de honorarios falta aplicar la migración 0129 en Supabase."
        : error.message);
    }
  };
  /* La base exige IVA cero y retención menor que el neto en una boleta: se
     desmarca antes de que la función cambie los montos y se vuelve a marcar después. */
  if (datos.honorarios?.teniaBoleta) await marcarBoleta(false, 0);
  const { error } = await supabase.rpc("guardar_compra_directa", {
    p_id: datos.id,
    p_contrato_id: datos.contratoId,
    p_proveedor_id: datos.proveedorId,
    p_proveedor: datos.proveedor,
    p_documento: datos.documento,
    p_fecha: datos.fecha,
    p_periodo_control: datos.periodoControl,
    p_iva: datos.iva,
    p_datos: datos.datos,
    p_lineas: datos.lineas,
    ...(datos.reembolso
      ? {
          p_origen: "reembolso",
          p_rendido_por: datos.reembolso.rendidoPor,
          p_estado_pago: datos.reembolso.devuelto ? "pagada" : "pendiente",
          p_fecha_pago: datos.reembolso.devuelto ? datos.reembolso.fechaDevolucion || null : null,
        }
      : datos.estadoPago
        ? {
            p_estado_pago: datos.estadoPago,
            p_fecha_pago: datos.estadoPago === "pagada" ? datos.fechaPago || new Date().toISOString().slice(0, 10) : null,
          }
        : {}),
  });
  if (error) {
    throw new Error(/row-level security|permission denied/i.test(error.message)
      ? "Tu acceso no permite este cambio (o ese contrato no está entre los tuyos)."
      : error.message);
  }
  // El anexo va aparte de la función de la base: es del documento, no de sus líneas.
  const { error: errorAnexo } = await supabase.from("compras").update({ anexo_id: datos.anexoId ?? null }).eq("id", datos.id);
  if (errorAnexo) throw new Error(errorAnexo.message);
  if (datos.honorarios?.retencion != null) await marcarBoleta(true, datos.honorarios.retencion);
}

/* ── Personal ─────────────────────────────────────────────────────────────── */

export type CostoPersonal = {
  /** El anexo al que se carga (0059); nulo = contrato base. */
  anexoId: string | null;
  /** Los campos propios del contrato. */
  datos: Datos;
  id: string;
  contratoId: string;
  contrato: string;
  faena: string;
  periodo: string;
  /** En qué línea de la planilla del contrato entra. */
  categoriaId: string | null;
  dotacion: number;
  horasHombre: number;
  /** Total haberes: bruto + HH extra + no imponible + otros. La calcula la base. */
  remuneraciones: number;
  /** La remuneración imponible del mes, como viene en la nómina. */
  sueldoBruto: number;
  /** Costo total de las HH extra, en pesos. Se ingresa. */
  horasExtraMonto: number;
  /** Total de HH extra en horas: la suma de los cinco motivos. La calcula la base. */
  horasExtraCantidad: number;
  hhReemplazo: number;
  hhParadaPlanta: number;
  hhFeriadoCompensado: number;
  hhApoyoOficina: number;
  hhOtras: number;
  /** Lo que se pagó por las HH extra de cada motivo (0063). */
  montosHh: Record<MontoHh, number>;
  totalNoImponible: number;
  otrosHaberes: number;
  /** Qué son los otros haberes (0064). */
  otrosHaberesDetalle: OtroHaber[];
  descuentoTrabajador: number;
  /** Imposiciones del trabajador; la columna conserva su nombre de antes (0066). */
  leyesSociales: number;
  aportePatronal: number;
  costoTotal: number;
};

type FilaPersonal = {
  anexo_id?: string | null;
  datos: Datos | null;
  id: string;
  contrato_id: string;
  categoria_id: string | null;
  faena: string;
  periodo: string;
  dotacion: number;
  horas_hombre: number;
  remuneraciones: number;
  sueldo_bruto: number;
  horas_extra_monto: number;
  hh_reemplazo: number;
  hh_parada_planta: number;
  hh_feriado_compensado: number;
  hh_apoyo_oficina: number;
  hh_otras: number;
  monto_hh_reemplazo: number;
  monto_hh_parada_planta: number;
  monto_hh_feriado_compensado: number;
  monto_hh_apoyo_oficina: number;
  monto_hh_otras: number;
  horas_extra_cantidad: number;
  total_no_imponible: number;
  otros_haberes: number;
  otros_haberes_detalle: unknown;
  descuento_trabajador?: number;
  leyes_sociales: number;
  aporte_patronal?: number;
  costo_total: number;
  contratos: { nombre: string } | null;
};

export async function cargarPersonal(contratoId?: string): Promise<CostoPersonal[]> {
  // Por tandas: una fila por contrato, categoría y mes pasa las 1000 con el tiempo.
  // Con `contratoId`, solo ese contrato (el informe de cierre).
  const { data, error } = await todasLasFilas((d, h) => {
    const q = supabase
      .from("costos_personal")
      .select(
        "id, contrato_id, anexo_id, categoria_id, faena, periodo, dotacion, horas_hombre, remuneraciones, " +
          "sueldo_bruto, horas_extra_monto, hh_reemplazo, hh_parada_planta, " +
          "hh_feriado_compensado, hh_apoyo_oficina, hh_otras, horas_extra_cantidad, " +
          "monto_hh_reemplazo, monto_hh_parada_planta, monto_hh_feriado_compensado, monto_hh_apoyo_oficina, monto_hh_otras, " +
          "total_no_imponible, otros_haberes, otros_haberes_detalle, descuento_trabajador, leyes_sociales, aporte_patronal, costo_total, datos, contratos(nombre)",
      );
    return (contratoId ? q.eq("contrato_id", contratoId) : q)
      .order("periodo", { ascending: false })
      .order("contrato_id")
      .order("id")
      .range(d, h);
  });

  if (error) throw new Error(error.message);

  return ((data ?? []) as unknown as FilaPersonal[]).map((f) => ({
    id: f.id,
    contratoId: f.contrato_id,
    anexoId: (f.anexo_id as string | null | undefined) ?? null,
    datos: f.datos ?? {},
    contrato: f.contratos?.nombre ?? f.contrato_id,
    categoriaId: f.categoria_id ?? null,
    faena: f.faena,
    periodo: f.periodo,
    dotacion: f.dotacion,
    horasHombre: f.horas_hombre,
    remuneraciones: f.remuneraciones,
    sueldoBruto: Number(f.sueldo_bruto ?? 0),
    horasExtraMonto: Number(f.horas_extra_monto ?? 0),
    hhReemplazo: Number(f.hh_reemplazo ?? 0),
    hhParadaPlanta: Number(f.hh_parada_planta ?? 0),
    hhFeriadoCompensado: Number(f.hh_feriado_compensado ?? 0),
    hhApoyoOficina: Number(f.hh_apoyo_oficina ?? 0),
    hhOtras: Number(f.hh_otras ?? 0),
    montosHh: Object.fromEntries(motivosHhExtra.map((m) => [m.monto, Number(f[m.monto] ?? 0)])) as Record<MontoHh, number>,
    horasExtraCantidad: Number(f.horas_extra_cantidad ?? 0),
    totalNoImponible: Number(f.total_no_imponible ?? 0),
    otrosHaberes: Number(f.otros_haberes ?? 0),
    otrosHaberesDetalle: detalleDeOtrosHaberes(f.otros_haberes_detalle, Number(f.otros_haberes ?? 0)),
    descuentoTrabajador: Number(f.descuento_trabajador ?? 0),
    leyesSociales: Number(f.leyes_sociales ?? 0),
    aportePatronal: Number(f.aporte_patronal ?? 0),
    costoTotal: f.costo_total,
  }));
}

/* ── Servicios y subcontratos ─────────────────────────────────────────────── */

export type TipoServicio = "subcontrato" | "arriendo" | "flete" | "asesoria" | "otro";

export const tiposServicio: { id: TipoServicio; titulo: string }[] = [
  { id: "subcontrato", titulo: "Subcontrato" },
  { id: "arriendo", titulo: "Arriendo de equipos" },
  { id: "flete", titulo: "Flete y transporte" },
  { id: "asesoria", titulo: "Asesoría" },
  { id: "otro", titulo: "Otro" },
];

export type Servicio = {
  /** El anexo al que se carga (0059); nulo = contrato base. */
  anexoId: string | null;
  /** Los campos propios del contrato. */
  datos: Datos;
  id: string;
  contratoId: string;
  contrato: string;
  contratista: string;
  /** El proveedor del maestro (0143): de ahí salen la cuenta de la nómina y el aviso de pago. */
  proveedorId: string | null;
  /** En qué línea de la planilla del contrato entra. */
  categoriaId: string | null;
  documento: string | null;
  detalle: string;
  tipoServicio: TipoServicio;
  tipo: TipoCompra;
  neto: number;
  iva: number;
  total: number;
  fecha: string;
  desde: string | null;
  hasta: string | null;
  /** Un arriendo se repite todos los meses; un flete puntual no. */
  recurrente: boolean;
  periodicidad: Periodicidad | null;
  estadoPago: EstadoPagoCompra;
  /** Fecha impresa en la factura del contratista; de ahí corre el plazo (0072). */
  fechaFactura: string | null;
  plazoDias: number;
  fechaVencimiento: string | null;
  fechaPago: string | null;
  /** Boleta de honorarios o de terceros (0128): sin IVA; el neto es el bruto. */
  boletaHonorarios: boolean;
  /** Pesos retenidos del bruto y enterados al SII; al prestador se le paga neto − retención. */
  retencion: number;
};

export type Periodicidad = "mensual" | "quincenal" | "semanal" | "anual";

export const periodicidades: { id: Periodicidad; titulo: string }[] = [
  { id: "mensual", titulo: "Mensual" },
  { id: "quincenal", titulo: "Quincenal" },
  { id: "semanal", titulo: "Semanal" },
  { id: "anual", titulo: "Anual" },
];

type FilaServicio = {
  anexo_id?: string | null;
  datos: Datos | null;
  id: string;
  contrato_id: string;
  categoria_id: string | null;
  contratista: string;
  documento: string | null;
  detalle: string;
  tipo_servicio: TipoServicio;
  tipo: TipoCompra;
  neto: number;
  iva: number;
  total: number;
  fecha: string;
  desde: string | null;
  hasta: string | null;
  recurrente: boolean;
  periodicidad: Periodicidad | null;
  estado_pago: EstadoPagoCompra;
  fecha_factura?: string | null;
  plazo_dias?: number | null;
  fecha_vencimiento?: string | null;
  fecha_pago?: string | null;
  boleta_honorarios?: boolean | null;
  retencion?: number | null;
  proveedor_id?: string | null;
  contratos: { nombre: string } | null;
};

const COLUMNAS_SERVICIO =
  "id, contrato_id, anexo_id, categoria_id, contratista, documento, detalle, tipo_servicio, tipo, neto, iva, total, fecha, desde, hasta, recurrente, periodicidad, estado_pago, fecha_factura, plazo_dias, fecha_vencimiento, fecha_pago, datos, contratos(nombre)";

export async function cargarServicios(contratoId?: string): Promise<Servicio[]> {
  const consultar = (columnas: string) => {
    const q = supabase.from("servicios").select(columnas);
    return (contratoId ? q.eq("contrato_id", contratoId) : q).order("fecha", { ascending: false });
  };
  let { data, error } = await consultar(`${COLUMNAS_SERVICIO}, boleta_honorarios, retencion, proveedor_id`);
  // Sin la 0143 la lista sigue cargando, sin el enlace al proveedor.
  if (error && /proveedor_id/.test(error.message)) ({ data, error } = await consultar(`${COLUMNAS_SERVICIO}, boleta_honorarios, retencion`));
  // Sin la 0128 la lista sigue cargando, sin boletas de honorarios.
  if (error && /boleta_honorarios|retencion/.test(error.message)) ({ data, error } = await consultar(COLUMNAS_SERVICIO));
  if (error) throw new Error(error.message);

  return ((data ?? []) as unknown as FilaServicio[]).map((f) => ({
    id: f.id,
    contratoId: f.contrato_id,
    anexoId: (f.anexo_id as string | null | undefined) ?? null,
    datos: f.datos ?? {},
    contrato: f.contratos?.nombre ?? f.contrato_id,
    categoriaId: f.categoria_id ?? null,
    contratista: f.contratista,
    proveedorId: f.proveedor_id ?? null,
    documento: f.documento,
    detalle: f.detalle,
    tipoServicio: f.tipo_servicio,
    tipo: f.tipo,
    neto: f.neto,
    iva: f.iva,
    total: f.total,
    fecha: f.fecha,
    desde: f.desde,
    hasta: f.hasta,
    recurrente: Boolean(f.recurrente),
    periodicidad: f.periodicidad,
    estadoPago: f.estado_pago,
    fechaFactura: f.fecha_factura ?? null,
    plazoDias: f.plazo_dias ?? 30,
    fechaVencimiento: f.fecha_vencimiento ?? null,
    fechaPago: f.fecha_pago ?? null,
    boletaHonorarios: Boolean(f.boleta_honorarios),
    retencion: Number(f.retencion ?? 0),
  }));
}

/* ── Compras y servicios, en una sola lista ───────────────────────────────── */

/**
 * Los dos son la misma pregunta —qué se gastó con terceros— aunque cada uno
 * guarde campos propios: un arriendo tiene período y recurrencia que una compra
 * de ferretería no tiene.
 *
 * Por eso se unen en una vista y no en una tabla: forzarlos a una sola tabla
 * llenaría de nulos la mitad de las columnas, y una columna que casi siempre
 * está vacía deja de leerse.
 */
export type EgresoTercero = {
  id: string;
  /** "orden": una OC emitida, por mes de costo (0080). Su gasto cuenta desde que se emite. */
  origen: "compra" | "servicio" | "orden";
  contratoId: string;
  /** El anexo al que se carga (0076); nulo = contrato base. */
  anexoId: string | null;
  categoria: string;
  tercero: string;
  documento: string | null;
  detalle: string;
  tipo: TipoCompra;
  /** Qué clase de servicio es. Nulo en las compras. */
  clase: TipoServicio | null;
  recurrente: boolean;
  periodicidad: Periodicidad | null;
  fecha: string;
  periodo: string;
  desde: string | null;
  hasta: string | null;
  neto: number;
  iva: number;
  total: number;
  /** El neto de la fila completa, cuando se está mirando solo una parte (`soloGasto`). */
  netoEntero?: number;
  estadoPago: EstadoPagoCompra;
  /** Si es un reembolso, quién lo rindió (0068). */
  rendidoPor: string | null;
  fechaPago: string | null;
  /** Cuándo vence el pago (0072). Nulo mientras no llegue la factura. */
  vencimiento: string | null;
  fechaFactura: string | null;
  /** Solo en las filas de OC (0080). */
  ordenId: string | null;
  etapa: EtapaOrden | null;
  netoRecibido: number;
  netoFacturado: number;
  /** Con IVA: lo facturado de la OC y lo que de eso ya se pagó. */
  totalFacturado: number;
  totalPagado: number;
};

/** Hasta dónde llegó una OC: emitida → recibida → facturada (parcial o total) → pagada. */
export type EtapaOrden = "emitida" | "recibida" | "parcial" | "facturada" | "pagada";

/** Con `contratoId`, solo los de ese contrato (el informe de cierre): pedir todos y filtrar acá pasó el tiempo máximo de la base. */
export async function cargarEgresosTerceros(contratoId?: string): Promise<EgresoTercero[]> {
  /* Por tandas: la base entrega 1000 filas por pedido y el resto no llega, sin
     aviso. El orden termina en origen+id+contrato+período+anexo para que las
     tandas no repitan ni salten filas: una OC o una compra repartida sale en
     varias filas con el mismo id. */
  const { data, error } = await todasLasFilas((d, h) => {
    const q = supabase.from("egresos_terceros").select("*");
    return (contratoId ? q.eq("contrato_id", contratoId) : q)
      .order("periodo", { ascending: false })
      .order("fecha", { ascending: false })
      .order("origen")
      .order("id")
      .order("contrato_id")
      .order("anexo_id")
      .range(d, h);
  });

  if (error) throw new Error(error.message);

  /* Lo ya pagado en cuotas de facturas que siguen abiertas (0097): la vista suma
     como pagado solo lo que está pagado entero. Sin la migración, la consulta
     falla y todo sigue como antes. */
  const parcialDeCompra = new Map<string, number>();
  const { data: abiertas } = await supabase
    .from("compras")
    .select("id, pagado")
    .gt("pagado", 0)
    .eq("estado_pago", "pendiente")
    .is("orden_id", null);
  for (const c of abiertas ?? []) parcialDeCompra.set(c.id as string, Number(c.pagado));

  /* Lo facturado y lo pagado de una OC, de sus FACTURAS reales (las mismas que ve
     Pagos): lo que cobró el proveedor, con IVA y neto de notas de crédito, y lo
     pagado entero o en cuotas. La vista calcula esto a precio de la orden, que no
     es lo que dice la factura, y no sabe de cuotas. */
  const deFacturas = new Map<string, { facturado: number; pagado: number }>();
  const ordenesDelContrato = contratoId
    ? [...new Set((data ?? []).map((f) => f.orden_id as string | null).filter((o): o is string => !!o))]
    : null;
  let consultaFacturas = supabase
    .from("compras")
    .select("orden_id, total, pagado, estado_pago, notas_credito(total)")
    .not("orden_id", "is", null)
    .neq("estado_pago", "anulada");
  if (ordenesDelContrato) consultaFacturas = consultaFacturas.in("orden_id", ordenesDelContrato.length ? ordenesDelContrato : ["-"]);
  const { data: facturas } = await consultaFacturas;
  for (const c of (facturas ?? []) as unknown as { orden_id: string; total: number; pagado: number | null; estado_pago: string; notas_credito: { total: number }[] | null }[]) {
    const facturado = Number(c.total) - (c.notas_credito ?? []).reduce((t, nc) => t + Number(nc.total), 0);
    const pagado = c.estado_pago === "pagada" ? facturado : Math.min(Number(c.pagado ?? 0), facturado);
    const previo = deFacturas.get(c.orden_id) ?? { facturado: 0, pagado: 0 };
    deFacturas.set(c.orden_id, { facturado: previo.facturado + facturado, pagado: previo.pagado + pagado });
  }
  // Una OC puede salir en varias filas (una por período): sus facturas se anotan una sola vez.
  const ordenesAnotadas = new Set<string>();
  const facturasDe = (f: Record<string, unknown>) => {
    const orden = f.orden_id as string | null;
    if (f.origen !== "orden" || !orden || !deFacturas.has(orden)) return null;
    if (ordenesAnotadas.has(orden)) return { facturado: 0, pagado: 0 };
    ordenesAnotadas.add(orden);
    return deFacturas.get(orden)!;
  };

  return (data ?? []).map((f: Record<string, unknown>) => ({
    id: f.id as string,
    origen: f.origen as "compra" | "servicio" | "orden",
    contratoId: f.contrato_id as string,
    anexoId: (f.anexo_id as string | null | undefined) ?? null,
    categoria: f.categoria as string,
    tercero: f.tercero as string,
    documento: (f.documento as string | null) ?? null,
    detalle: f.detalle as string,
    tipo: f.tipo as TipoCompra,
    clase: (f.clase as TipoServicio | null) ?? null,
    recurrente: Boolean(f.recurrente),
    periodicidad: (f.periodicidad as Periodicidad | null) ?? null,
    fecha: f.fecha as string,
    periodo: f.periodo as string,
    desde: (f.desde as string | null) ?? null,
    hasta: (f.hasta as string | null) ?? null,
    neto: Number(f.neto),
    iva: Number(f.iva),
    total: Number(f.total),
    estadoPago: f.estado_pago as EstadoPagoCompra,
    rendidoPor: (f.rendido_por as string | null) ?? null,
    fechaPago: (f.fecha_pago as string | null) ?? null,
    vencimiento: (f.vencimiento as string | null) ?? null,
    fechaFactura: (f.fecha_factura as string | null) ?? null,
    ordenId: (f.orden_id as string | null) ?? null,
    etapa: (f.etapa as EtapaOrden | null) ?? null,
    netoRecibido: Number(f.neto_recibido ?? 0),
    netoFacturado: Number(f.neto_facturado ?? 0),
    totalFacturado: Number(f.total_facturado ?? 0),
    totalPagado: Number(f.total_pagado ?? 0) + (f.origen === "compra" ? parcialDeCompra.get(f.id as string) ?? 0 : 0),
  })).map((e, i) => {
    const real = facturasDe((data ?? [])[i] as Record<string, unknown>);
    return real ? { ...e, totalFacturado: real.facturado, totalPagado: real.pagado } : e;
  });
}

/**
 * El código de un registro de personal: PE-MISC-2026-09.
 *
 * Lo arma la app y no lo teclea nadie. Antes se pedía a mano y era la única
 * forma de equivocarse en esta pantalla: un código repetido rebota contra la
 * base con un error que no dice nada, y uno mal escrito rompe el orden.
 *
 * Puede haber más de una línea por contrato y mes —la dotación base y las HH
 * extra van separadas—, así que cuando el código base ya existe se le agrega un
 * correlativo.
 */
/**
 * El código de una compra: "CO-C2601-2026-09".
 *
 * Correlativo por contrato y mes, igual que el de personal, porque el egreso de
 * Control de Gestión es mensual. Si en el mismo mes hay más de una línea del
 * mismo contrato —materiales y fletes van separados— se le agrega un número.
 */
export function siguienteIdCompra(existentes: Compra[], contratoId: string, periodo: string) {
  const base = `CO-${contratoId.replace(/^C-/, "")}-${periodo.slice(0, 7)}`;
  const usados = new Set(existentes.map((c) => c.id));

  /* El código base solo si el mes está vacío: con «CO-…-2026-09-I177» ya
     cargada, una compra «CO-…-2026-09» se confundía con sus líneas antes de la
     0140 («se está facturando más de lo pedido»). */
  const mesOcupado = [...usados].some((id) => id.startsWith(`${base}-`));
  if (!usados.has(base) && !mesOcupado) return base;
  let n = 2;
  while (usados.has(`${base}-${n}`)) n += 1;
  return `${base}-${n}`;
}

export function siguienteIdPersonal(
  existentes: CostoPersonal[],
  contratoId: string,
  periodo: string,
) {
  const base = `PE-${contratoId.replace(/^C-/, "")}-${periodo.slice(0, 7)}`;
  const usados = new Set(existentes.map((p) => p.id));

  if (!usados.has(base)) return base;
  let n = 2;
  while (usados.has(`${base}-${n}`)) n += 1;
  return `${base}-${n}`;
}

/* ── Detalle por equipo de un servicio (0071) ─────────────────────────────── */

/** Cómo se cobra la tarifa de una línea (0073). */
export type CobroLinea = "dia" | "mes" | "unidad";

export const cobrosLinea: { id: CobroLinea; titulo: string }[] = [
  { id: "mes", titulo: "Por mes" },
  { id: "dia", titulo: "Por día" },
  { id: "unidad", titulo: "Por unidad" },
];

export type ConceptoLinea = "arriendo" | "traslado" | "mantencion" | "otro";

export const conceptosLinea: { id: ConceptoLinea; titulo: string }[] = [
  { id: "arriendo", titulo: "Arriendo" },
  { id: "traslado", titulo: "Traslado" },
  { id: "mantencion", titulo: "Mantención" },
  { id: "otro", titulo: "Otro" },
];

/**
 * Una línea del estado de pago del proveedor: una torre (o un equipo) con sus
 * días y su valor. El servicio sigue siendo UN registro; esto es su detalle.
 */
export type LineaServicio = {
  /** Solo para React: las líneas se reemplazan enteras al guardar. */
  clave: string;
  equipo: string;
  concepto: ConceptoLinea;
  faena: string;
  dias: number;
  cobro: CobroLinea;
  cantidad: number;
  precioUnitario: number;
  neto: number;
};

let correlativoLinea = 0;
export function lineaServicioVacia(parcial: Partial<LineaServicio> = {}): LineaServicio {
  correlativoLinea += 1;
  return {
    clave: `ls-${correlativoLinea}`,
    equipo: "",
    concepto: "arriendo",
    faena: "",
    dias: 0,
    cobro: "mes",
    cantidad: 1,
    precioUnitario: 0,
    neto: 0,
    ...parcial,
  };
}

/**
 * El neto de una línea según cómo se cobre su tarifa:
 *   por día     días × cantidad × tarifa
 *   por mes     cantidad × tarifa × días/30 (sin días, el mes completo)
 *   por unidad  cantidad × tarifa
 */
export const netoDeLineaServicio = (l: Pick<LineaServicio, "cantidad" | "precioUnitario" | "dias" | "cobro">) => {
  const base = l.cantidad * l.precioUnitario;
  if (l.cobro === "dia") return Math.round(base * l.dias);
  if (l.cobro === "mes") return Math.round(l.dias > 0 ? (base * l.dias) / 30 : base);
  return Math.round(base);
};

type FilaLineaServicio = {
  equipo: string;
  concepto: ConceptoLinea;
  faena: string | null;
  dias: number | null;
  cobro?: CobroLinea | null;
  cantidad: number;
  precio_unitario: number;
  neto: number;
};

export async function cargarLineasDeServicio(servicioId: string): Promise<LineaServicio[]> {
  const { data, error } = await supabase
    .from("servicio_lineas")
    .select("equipo, concepto, faena, dias, cobro, cantidad, precio_unitario, neto")
    .eq("servicio_id", servicioId)
    .order("orden");
  if (error) throw new Error(error.message);
  return ((data ?? []) as FilaLineaServicio[]).map((f) =>
    lineaServicioVacia({
      equipo: f.equipo,
      concepto: f.concepto,
      faena: f.faena ?? "",
      dias: f.dias ?? 0,
      cobro: f.cobro ?? "mes",
      cantidad: Number(f.cantidad),
      precioUnitario: Number(f.precio_unitario),
      neto: Number(f.neto),
    }),
  );
}

/** Las del último servicio anterior del mismo contrato y contratista: punto de partida del mes. */
export async function lineasDelMesAnterior(
  contratoId: string,
  contratista: string,
  antesDe: string,
  excluirId?: string,
): Promise<LineaServicio[]> {
  let q = supabase
    .from("servicios")
    .select("id")
    .eq("contrato_id", contratoId)
    .lt("fecha", antesDe)
    .order("fecha", { ascending: false })
    .limit(10);
  if (contratista.trim()) q = q.eq("contratista", contratista.trim());
  const { data, error } = await q;
  if (error) throw new Error(error.message);
  for (const s of (data ?? []) as { id: string }[]) {
    if (s.id === excluirId) continue;
    const lineas = await cargarLineasDeServicio(s.id);
    if (lineas.length > 0) return lineas;
  }
  return [];
}

/**
 * Reemplaza el detalle del servicio. No es una sola transacción: si falla a la
 * mitad, quien guarda ve el error y vuelve a guardar; el neto del servicio ya
 * quedó escrito y el siguiente intento rehace las líneas completas.
 */
export async function guardarLineasDeServicio(servicioId: string, contratoId: string, lineas: LineaServicio[]) {
  const { error: errBorrar } = await supabase.from("servicio_lineas").delete().eq("servicio_id", servicioId);
  if (errBorrar) throw new Error(errBorrar.message);

  const validas = lineas.filter((l) => l.equipo.trim());
  if (validas.length === 0) return;

  const { error } = await supabase.from("servicio_lineas").insert(
    validas.map((l, i) => ({
      servicio_id: servicioId,
      contrato_id: contratoId,
      orden: i,
      equipo: l.equipo.trim(),
      concepto: l.concepto,
      faena: l.faena.trim() || null,
      dias: l.dias || null,
      cobro: l.cobro,
      cantidad: l.cantidad,
      precio_unitario: l.precioUnitario,
      neto: l.neto,
    })),
  );
  if (error) throw new Error(error.message);
}

/** Cuántos equipos arrienda el contrato y cómo se llaman, según sus condiciones. */
export async function equiposDelContrato(contratoId: string): Promise<{ tipo: string; cantidad: number }[]> {
  const { data, error } = await supabase.from("contratos").select("condiciones").eq("id", contratoId).maybeSingle();
  if (error || !data) return [];
  const eq = (data.condiciones as { arriendo?: { equipos?: { tipo: string; cantidad: number }[] } } | null)?.arriendo?.equipos;
  return (eq ?? []).filter((e) => e.tipo && Number(e.cantidad) > 0).map((e) => ({ tipo: e.tipo, cantidad: Number(e.cantidad) }));
}

/**
 * El código del próximo servicio de un contrato: SV-<contrato>-001, 002… Se
 * calcula con el mayor correlativo que ya existe, no contando filas, para no
 * repetir uno si alguna vez se borró un servicio.
 */
export async function siguienteIdServicio(contratoId: string): Promise<string> {
  const base = `SV-${contratoId.replace(/^C-/, "")}-`;
  const { data, error } = await supabase.from("servicios").select("id").like("id", `${base}%`);
  if (error) throw new Error(error.message);
  const mayor = ((data ?? []) as { id: string }[]).reduce((m, { id }) => {
    const n = Number(/-(\d+)$/.exec(id)?.[1] ?? 0);
    return n > m ? n : m;
  }, 0);
  return `${base}${String(mayor + 1).padStart(3, "0")}`;
}
