"use client";

import { anexoRaiz, cargarAnexos, etiquetaAnexo } from "./anexos";
import type { Datos } from "./campos";
import type { PlantillaEdp } from "./plantillas-edp";
import { resolverPlantillaEdp, resolverSeleccionEdp } from "./plantillas-edp";
import { actualizar } from "./crud";
import { supabase } from "./supabase";

/**
 * Ingresos del módulo Control de Gestión: estados de pago, órdenes de compra y
 * facturas emitidas.
 *
 * Ninguna consulta filtra por usuario: quién ve qué lo deciden las políticas
 * RLS. Sin sesión, todas devuelven cero filas.
 */

/* ── Estados de pago ──────────────────────────────────────────────────────── */

export type EstadoEP = "presentado" | "aprobado" | "facturado" | "pagado" | "rechazado";

export type TipoEdp = "ordinario" | "extraordinario";

/** Los estados que guarda la base. En pantalla se leen como dos: ver `situacionEp`. */
export type SituacionEp = "pendiente" | "pagado" | "rechazado";

/**
 * En qué está un estado de pago: pagado o pendiente de pago. Los pasos antiguos
 * (presentado, aprobado, facturado) son todos «pendiente»: lo que importa es si
 * el mandante ya pagó, y para eso no se exige orden de compra ni factura.
 */
export const situacionEp = (e: { estado: EstadoEP }): SituacionEp =>
  e.estado === "pagado" ? "pagado" : e.estado === "rechazado" ? "rechazado" : "pendiente";

export const nombreSituacion: Record<SituacionEp, string> = {
  pendiente: "Pendiente de pago",
  pagado: "Pagado",
  rechazado: "Rechazado",
};

/** Lo que el mandante ya pagó, neto. La misma regla que `cifras_mensuales` (0170). */
export const pagadoPorMandante = (e: { estado: EstadoEP; montoNeto: number; montoCobrado: number }) =>
  e.estado === "rechazado" ? 0 : e.estado === "pagado" ? e.montoNeto : Math.min(Math.max(e.montoCobrado, 0), Math.max(e.montoNeto, 0));

/** El mandante pagó este estado de pago. */
export const marcarEpPagado = (e: Pick<EstadoPago, "id" | "montoNeto" | "retenciones">, fecha: string) =>
  actualizar("estados_pago", e.id, {
    estado: "pagado",
    fecha_pago: fecha,
    monto_cobrado: Math.max(0, e.montoNeto - e.retenciones),
  });

/** Se marcó por error: vuelve a pendiente, al paso en que iba. */
export const volverEpPendiente = (e: Pick<EstadoPago, "id" | "fechaAprobacion">, conFactura: boolean) =>
  actualizar("estados_pago", e.id, {
    estado: conFactura ? "facturado" : e.fechaAprobacion ? "aprobado" : "presentado",
    fecha_pago: null,
    monto_cobrado: 0,
  });

/** "EP N° 26 extraordinario": el número solo no basta, el ordinario y el extraordinario se numeran aparte. */
export function nombreEdp(numero: number, tipo: TipoEdp) {
  return `EP N° ${numero} ${tipo}`;
}

type EdpBreve = { contratoId: string; anexoId: string | null; tipoEdp: TipoEdp; numero: number };

/**
 * El número que sigue. Es correlativo por contrato, anexo y tipo: el EP 23
 * ordinario y el EP 23 extraordinario del mismo contrato conviven (0067), y el
 * EP 30 de un contrato no choca con el EP 30 de otro.
 */
export function siguienteNumeroEdp(existentes: EdpBreve[], contratoId: string, anexoId: string | null, tipo: TipoEdp) {
  return existentes
    .filter((e) => e.contratoId === contratoId && (e.anexoId ?? null) === (anexoId || null) && e.tipoEdp === tipo)
    .reduce((max, e) => Math.max(max, e.numero), 0) + 1;
}

/** Si ese número ya está tomado en el contrato, anexo y tipo. */
export function edpRepetido<T extends EdpBreve & { id: string }>(existentes: T[], b: EdpBreve, propioId?: string): T | null {
  return existentes.find((e) => e.id !== propioId && e.contratoId === b.contratoId &&
    (e.anexoId ?? null) === (b.anexoId || null) && e.tipoEdp === b.tipoEdp && e.numero === b.numero) ?? null;
}

/** El código del EDP: no se teclea, sale del contrato, el anexo, el tipo y el número. "EP-9500013862-E26". */
export function idEdp(contratoId: string, anexoId: string | null, tipo: TipoEdp, numero: number) {
  const anexo = anexoId ? `-${anexoId.replace(/^AD-/, "")}` : `-${contratoId.replace(/^C-/, "")}`;
  return `EP${anexo}-${tipo === "extraordinario" ? "E" : "O"}${numero}`;
}

export type EstadoPago = {
  /** El anexo al que se carga (0059); nulo = contrato base. */
  anexoId: string | null;
  id: string;
  contratoId: string;
  contrato: string;
  cliente: string;
  numero: number;
  periodo: string;
  tipoEdp: TipoEdp;
  avancePeriodo: number;
  montoNeto: number;
  montoUf: number | null;
  retenciones: number;
  montoCobrado: number;
  estado: EstadoEP;
  fechaPresentacion: string;
  fechaAprobacion: string | null;
  /** Cuándo pagó el mandante. Los pagados antes de la 0170 no la tienen. */
  fechaPago: string | null;
  /* Lo que este contrato pide y ningun otro. Ver `lib/campos`. */
  datos: Datos;
};

/* Postgres devuelve snake_case; la app trabaja en camelCase. La relación con
   `contratos` viene anidada porque PostgREST resuelve la clave foránea. */
type FilaEP = {
  anexo_id?: string | null;
  id: string;
  contrato_id: string;
  numero: number;
  periodo: string;
  tipo_edp: TipoEdp;
  avance_periodo: number;
  monto_neto: number;
  monto_uf: number | null;
  retenciones: number;
  monto_cobrado: number;
  estado: EstadoEP;
  fecha_presentacion: string;
  fecha_aprobacion: string | null;
  fecha_pago: string | null;
  datos: Datos | null;
  contratos: { nombre: string; cliente: string } | null;
};

export async function cargarEstadosPago(): Promise<EstadoPago[]> {
  const { data, error } = await supabase
    .from("estados_pago")
    .select(
      "id, contrato_id, anexo_id, numero, periodo, tipo_edp, avance_periodo, monto_neto, monto_uf, retenciones, monto_cobrado, estado, fecha_presentacion, fecha_aprobacion, fecha_pago, datos, contratos(nombre, cliente)",
    )
    .order("periodo", { ascending: false })
    .order("contrato_id");

  if (error) throw new Error(error.message);

  return ((data ?? []) as unknown as FilaEP[]).map((f) => ({
    id: f.id,
    contratoId: f.contrato_id,
    anexoId: (f.anexo_id as string | null | undefined) ?? null,
    contrato: f.contratos?.nombre ?? f.contrato_id,
    cliente: f.contratos?.cliente ?? "",
    numero: f.numero,
    periodo: f.periodo,
    tipoEdp: f.tipo_edp,
    avancePeriodo: Number(f.avance_periodo),
    montoNeto: f.monto_neto,
    montoUf: f.monto_uf === null ? null : Number(f.monto_uf),
    retenciones: f.retenciones,
    montoCobrado: Number(f.monto_cobrado ?? 0),
    estado: f.estado,
    fechaPresentacion: f.fecha_presentacion,
    fechaAprobacion: f.fecha_aprobacion,
    fechaPago: f.fecha_pago,
    datos: f.datos ?? {},
  }));
}

/* ── Órdenes de compra ────────────────────────────────────────────────────── */

export type EstadoOC = "vigente" | "consumida" | "vencida";

/** La OC del mandante es para cobrarle, no para comprar: dice si paga al contado o a crédito, y cuándo. */
export type FormaPago = "contado" | "credito";

export const formasPago: { id: FormaPago; titulo: string }[] = [
  { id: "credito", titulo: "A crédito" },
  { id: "contado", titulo: "Al contado" },
];

export type OrdenCompra = {
  id: string;
  contratoId: string;
  contrato: string;
  numero: string;
  mandante: string;
  montoAutorizado: number;
  /** Lo presentado en los estados de pago que cubre esta OC. */
  consumido: number;
  /** Los EDP que cubre: una OC puede autorizar el ordinario y el extraordinario del mes. */
  edps: string[];
  fechaEmision: string;
  formaPago: FormaPago | null;
  fechaCobro: string | null;
  estado: EstadoOC;
};

type FilaOC = {
  id: string;
  contrato_id: string;
  numero: string;
  mandante: string;
  monto_autorizado: number;
  fecha_emision: string;
  forma_pago: FormaPago | null;
  fecha_cobro: string | null;
  estado: EstadoOC;
  contratos: { nombre: string } | null;
  estados_pago: { numero: number; tipo_edp: TipoEdp; monto_neto: number }[] | null;
};

export async function cargarOrdenesCompra(): Promise<OrdenCompra[]> {
  // El consumo sale de los EDP que cubre cada OC (0067): antes se sumaba todo
  // el contrato, y una OC nueva aparecía consumida por los EDP de otros meses.
  const { data, error } = await supabase
    .from("ordenes_compra")
    .select(
      "id, contrato_id, numero, mandante, monto_autorizado, fecha_emision, forma_pago, fecha_cobro, estado, contratos(nombre), estados_pago(numero, tipo_edp, monto_neto)",
    )
    .order("fecha_emision", { ascending: false });
  if (error) throw new Error(error.message);

  return ((data ?? []) as unknown as FilaOC[]).map((f) => ({
    id: f.id,
    contratoId: f.contrato_id,
    contrato: f.contratos?.nombre ?? f.contrato_id,
    numero: f.numero,
    mandante: f.mandante,
    montoAutorizado: f.monto_autorizado,
    consumido: (f.estados_pago ?? []).reduce((t, e) => t + Number(e.monto_neto), 0),
    edps: (f.estados_pago ?? []).map((e) => nombreEdp(e.numero, e.tipo_edp)),
    fechaEmision: f.fecha_emision,
    formaPago: f.forma_pago,
    fechaCobro: f.fecha_cobro,
    estado: f.estado,
  }));
}

/* ── Facturas ─────────────────────────────────────────────────────────────── */

export type EstadoCobro = "emitida" | "enviada" | "pagada" | "vencida";

export type Factura = {
  id: string;
  contratoId: string;
  contrato: string;
  cliente: string;
  /** Los EDP que cobra: una factura puede incluir varios. */
  edps: string[];
  neto: number;
  iva: number;
  total: number;
  fechaEmision: string;
  vencimiento: string | null;
  estadoCobro: EstadoCobro;
};

type FilaFactura = {
  id: string;
  contrato_id: string;
  neto: number;
  iva: number;
  total: number;
  fecha_emision: string;
  vencimiento: string | null;
  estado_cobro: EstadoCobro;
  contratos: { nombre: string; cliente: string } | null;
  estados_pago: { numero: number; tipo_edp: TipoEdp }[] | null;
};

export async function cargarFacturas(): Promise<Factura[]> {
  const { data, error } = await supabase
    .from("facturas")
    .select(
      "id, contrato_id, neto, iva, total, fecha_emision, vencimiento, estado_cobro, contratos(nombre, cliente), estados_pago(numero, tipo_edp)",
    )
    .order("fecha_emision", { ascending: false });

  if (error) throw new Error(error.message);

  return ((data ?? []) as unknown as FilaFactura[]).map((f) => ({
    id: f.id,
    contratoId: f.contrato_id,
    contrato: f.contratos?.nombre ?? f.contrato_id,
    cliente: f.contratos?.cliente ?? "",
    edps: (f.estados_pago ?? []).map((e) => nombreEdp(e.numero, e.tipo_edp)),
    neto: f.neto,
    iva: f.iva,
    total: f.total,
    fechaEmision: f.fecha_emision,
    vencimiento: f.vencimiento,
    estadoCobro: f.estado_cobro,
  }));
}

/* ── El estado de pago con lo que cuelga de él ────────────────────────────── */

/**
 * Un estado de pago con la orden y la factura del mandante, si las tiene. Son
 * informativas: ya no se piden para marcarlo pagado.
 *
 * Es un `EstadoPago` completo mas los eslabones: asi la ficha desplegable puede
 * abrir el mismo formulario de edicion que la pantalla vieja, sin traducir el
 * objeto de ida y de vuelta.
 */
export type Ciclo = EstadoPago & {
  /**
   * Lo que se controla por separado: el contrato base, o cada anexo con sus
   * adendas ("C-MISC#AD-MISC-02"). Un anexo es un contrato más; sus estados de
   * pago no se mezclan con los del contrato del que cuelga.
   */
  unidadId: string;
  /** "Carpas" para un anexo; el nombre del contrato para la base. */
  unidadNombre: string;
  /** El nombre del anexo, o nulo si es el contrato base. */
  anexoNombre: string | null;
  plantillaEdp: PlantillaEdp;
  /** Plantilla configurable: los campos con que se emitió (o los del contrato). */
  camposEdp: string[];
  ordenId: string | null;
  ordenNumero: string | null;
  ordenMandante: string | null;
  montoAutorizado: number | null;
  ordenFecha: string | null;
  ordenFormaPago: FormaPago | null;
  ordenFechaCobro: string | null;
  ordenEstado: EstadoOC | null;

  facturaId: string | null;
  facturaNeto: number | null;
  facturaIva: number | null;
  facturaTotal: number | null;
  facturaFecha: string | null;
  facturaVencimiento: string | null;
  estadoCobro: EstadoCobro | null;
};

export async function cargarCiclo(contratoId?: string): Promise<Ciclo[]> {
  const delCiclo = supabase.from("ciclo_ingreso").select("*");
  const [ciclos, contratos, anexos] = await Promise.all([
    (contratoId ? delCiclo.eq("contrato_id", contratoId) : delCiclo)
      .order("periodo", { ascending: false }).order("numero", { ascending: false }),
    supabase.from("contratos").select("id, plantilla_edp, edp_campos"),
    // Sin anexos (o sin la migración) todo queda en el contrato, como antes.
    cargarAnexos().catch(() => []),
  ]);

  const error = ciclos.error ?? contratos.error;
  if (error) throw new Error(error.message);
  const raizDe = (contratoId: string, anexoId: string) =>
    anexoRaiz(anexos.filter((a) => a.contratoId === contratoId), anexoId);
  const nombreDeAnexo = (contratoId: string, raiz: string) => {
    const a = anexos.find((x) => x.contratoId === contratoId && x.id === raiz);
    return a ? (a.nombre?.trim() || etiquetaAnexo(a)) : null;
  };
  const plantillas = new Map((contratos.data ?? []).map((fila) => [fila.id, fila.plantilla_edp as PlantillaEdp]));
  const selecciones = new Map((contratos.data ?? []).map((fila) => [fila.id, (fila.edp_campos as string[] | null) ?? []]));

  return (ciclos.data ?? []).map((f: Record<string, unknown>) => {
    const anexoId = (f.anexo_id as string | null | undefined) ?? null;
    const raiz = anexoId ? raizDe(f.contrato_id as string, anexoId) : null;
    const anexoNombre = raiz ? nombreDeAnexo(f.contrato_id as string, raiz) : null;
    return {
    unidadId: raiz ? `${f.contrato_id as string}#${raiz}` : (f.contrato_id as string),
    unidadNombre: anexoNombre ?? (f.contrato as string),
    anexoNombre,
    anexoId,
    camposEdp: resolverSeleccionEdp((f.datos as Datos | null)?.campos_edp, selecciones.get(f.contrato_id as string) ?? []),
    id: f.id as string,
    plantillaEdp: resolverPlantillaEdp(
      (f.datos as Datos | null)?.plantilla_edp,
      plantillas.get(f.contrato_id as string) ?? "general",
    ),
    contratoId: f.contrato_id as string,
    contrato: f.contrato as string,
    cliente: (f.cliente as string | null) ?? "",
    numero: Number(f.numero),
    periodo: f.periodo as string,
    tipoEdp: f.tipo_edp as TipoEdp,
    estado: f.estado as EstadoEP,
    avancePeriodo: Number(f.avance_periodo ?? 0),
    montoNeto: Number(f.monto_neto),
    montoUf: f.monto_uf === null ? null : Number(f.monto_uf),
    retenciones: Number(f.retenciones),
    montoCobrado: Number(f.monto_cobrado),
    fechaPresentacion: f.fecha_presentacion as string,
    fechaAprobacion: (f.fecha_aprobacion as string | null) ?? null,
    fechaPago: (f.fecha_pago as string | null) ?? null,
    datos: (f.datos as Datos | null) ?? {},

    ordenId: (f.orden_id as string | null) ?? null,
    ordenNumero: (f.orden_numero as string | null) ?? null,
    ordenMandante: (f.orden_mandante as string | null) ?? null,
    montoAutorizado: f.monto_autorizado === null ? null : Number(f.monto_autorizado),
    ordenFecha: (f.orden_fecha as string | null) ?? null,
    ordenFormaPago: (f.orden_forma_pago as FormaPago | null) ?? null,
    ordenFechaCobro: (f.orden_fecha_cobro as string | null) ?? null,
    ordenEstado: (f.orden_estado as EstadoOC | null) ?? null,

    facturaId: (f.factura_id as string | null) ?? null,
    facturaNeto: f.factura_neto === null ? null : Number(f.factura_neto),
    facturaIva:
      f.factura_iva === null || f.factura_iva === undefined ? null : Number(f.factura_iva),
    facturaTotal: f.factura_total === null ? null : Number(f.factura_total),
    facturaFecha: (f.factura_fecha as string | null) ?? null,
    facturaVencimiento: (f.factura_vencimiento as string | null) ?? null,
    estadoCobro: (f.estado_cobro as EstadoCobro | null) ?? null,
    };
  });
}
