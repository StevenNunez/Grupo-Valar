"use client";

import { supabase } from "./supabase";
import { diasHastaFecha } from "./formato";

/**
 * Lo que la empresa tiene arrendado (0135) y qué lo paga (0136).
 *
 * La ficha es control, no costo: el costo sigue saliendo de la OC, el pago al
 * contado o el estado de pago. Esos documentos son sus RESPALDOS, cada uno con
 * el período que cubre, y de ellos sale la vigencia:
 *
 *   devuelto       tiene fecha de devolución
 *   sin_respaldo   no tiene ninguna OC ni pago enlazado
 *   sin_oc         su último respaldo ya terminó y no se ha devuelto: falta la
 *                  OC del período (o registrar la devolución)
 *   por_renovar    su último respaldo termina dentro de 7 días
 *   al_dia         cubierto
 */

export type TipoArriendo = "vehiculo" | "maquinaria" | "equipo" | "contenedor" | "otro";
export type ModalidadArriendo = "mes" | "dia" | "hora";
export type MonedaArriendo = "CLP" | "UF";
export type EstadoArriendo = "al_dia" | "por_renovar" | "sin_oc" | "sin_respaldo" | "devuelto";
export type TipoRespaldo = "oc" | "contado" | "edp";

export const tiposArriendo: { id: TipoArriendo; titulo: string }[] = [
  { id: "vehiculo", titulo: "Vehículo" },
  { id: "maquinaria", titulo: "Maquinaria" },
  { id: "equipo", titulo: "Equipo" },
  { id: "contenedor", titulo: "Contenedor o módulo" },
  { id: "otro", titulo: "Otro" },
];

export const modalidadesArriendo: { id: ModalidadArriendo; titulo: string; unidad: string; plural: string }[] = [
  { id: "mes", titulo: "Por mes", unidad: "mes", plural: "meses" },
  { id: "dia", titulo: "Por día", unidad: "día", plural: "días" },
  { id: "hora", titulo: "Por hora", unidad: "hora", plural: "horas" },
];

export const estadosArriendo: { id: EstadoArriendo; titulo: string }[] = [
  { id: "al_dia", titulo: "Al día" },
  { id: "por_renovar", titulo: "Por renovar" },
  { id: "sin_oc", titulo: "Sin OC al día" },
  { id: "sin_respaldo", titulo: "Sin respaldo" },
  { id: "devuelto", titulo: "Devuelto" },
];

export const tiposRespaldo: { id: TipoRespaldo; titulo: string; corto: string }[] = [
  { id: "oc", titulo: "Orden de compra", corto: "OC" },
  { id: "contado", titulo: "Pago al contado (compra sin OC)", corto: "Contado" },
  { id: "edp", titulo: "Estado de pago del proveedor (servicio)", corto: "EDP" },
];

export type Respaldo = {
  id: string;
  tipo: TipoRespaldo;
  /** El id de la OC, la compra o el servicio, según el tipo. */
  documentoId: string;
  /** Cómo se reconoce: número de OC, factura o estado de pago. */
  etiqueta: string;
  desde: string;
  hasta: string;
  observaciones: string | null;
};

export type Arriendo = {
  id: string;
  tipo: TipoArriendo;
  descripcion: string;
  identificador: string | null;
  cantidad: number;
  proveedorId: string | null;
  proveedor: string;
  referencia: string | null;
  contratoId: string;
  anexoId: string | null;
  faena: string | null;
  modalidad: ModalidadArriendo;
  moneda: MonedaArriendo;
  /** Neta, por equipo y por unidad de cobro. */
  tarifa: number;
  /** Días u horas que se cobran al mes (solo por día u hora). */
  unidadesMes: number | null;
  conOperador: boolean;
  conCombustible: boolean;
  inicio: string;
  /** Término del contrato con el proveedor: solo informa. */
  termino: string | null;
  devueltoEl: string | null;
  observaciones: string | null;
  /** Vehículos (0155): operativo, en mantención o fuera de servicio. Nulo = operativo (o sin la migración). */
  estadoOperacion: "operativo" | "mantencion" | "fuera_servicio" | null;
  /** Del más reciente al más antiguo. */
  respaldos: Respaldo[];
};

const AVISO_DIAS = 7;

/** Hasta cuándo está pagado: el último «hasta» de sus respaldos. */
export const cubiertoHasta = (a: Arriendo): string | null =>
  a.respaldos.reduce<string | null>((m, r) => (m === null || r.hasta > m ? r.hasta : m), null);

export function estadoDe(a: Arriendo): EstadoArriendo {
  if (a.devueltoEl) return "devuelto";
  const hasta = cubiertoHasta(a);
  if (!hasta) return "sin_respaldo";
  const dias = diasHastaFecha(hasta);
  if (dias < 0) return "sin_oc";
  return dias <= AVISO_DIAS ? "por_renovar" : "al_dia";
}

/** Sigue en poder de la empresa (no se ha devuelto). */
export const enUso = (a: Arriendo) => !a.devueltoEl;

/**
 * Costo neto de un mes en pesos. Nulo si no se puede estimar: cobra por día u
 * hora sin saber cuántos al mes, o es en UF y todavía no llega la UF de hoy.
 */
export function costoMensual(a: Pick<Arriendo, "modalidad" | "unidadesMes" | "tarifa" | "cantidad" | "moneda">, valorUf: number | null): number | null {
  const unidades = a.modalidad === "mes" ? 1 : a.unidadesMes;
  if (!unidades) return null;
  const enMoneda = a.tarifa * a.cantidad * unidades;
  if (a.moneda === "UF") return valorUf ? Math.round(enMoneda * valorUf) : null;
  return Math.round(enMoneda);
}

/* ── Fechas (AAAA-MM-DD, sin husos) ───────────────────────────────────────── */

const aFecha = (iso: string) => {
  const [y, m, d] = iso.split("-").map(Number);
  return new Date(Date.UTC(y, m - 1, d));
};
const aIso = (f: Date) => f.toISOString().slice(0, 10);

export const sumarDias = (iso: string, dias: number) => {
  const f = aFecha(iso);
  f.setUTCDate(f.getUTCDate() + dias);
  return aIso(f);
};

/** Un mes desde `iso`, contando ese día: del 01-11 al 30-11, del 16-11 al 15-12, del 31-01 al 28-02. */
export function unMesDesde(iso: string) {
  const [y, m, d] = iso.split("-").map(Number);
  const ultimo = new Date(Date.UTC(y, m + 1, 0)).getUTCDate(); // último día del mes siguiente
  if (d > ultimo) return aIso(new Date(Date.UTC(y, m, ultimo)));
  return sumarDias(aIso(new Date(Date.UTC(y, m, d))), -1);
}

/**
 * Qué período se propone para un documento nuevo: un mes si cobra por mes,
 * los días al mes si cobra por día y las horas en jornadas de 8 si por hora.
 */
export function periodoPropuesto(desde: string, a: { modalidad: ModalidadArriendo; unidadesMes: number | null }) {
  if (a.modalidad === "mes") return unMesDesde(desde);
  const unidades = a.unidadesMes && a.unidadesMes > 0 ? a.unidadesMes : 1;
  const dias = a.modalidad === "hora" ? Math.ceil(unidades / 8) : Math.ceil(unidades);
  return sumarDias(desde, Math.max(dias, 1) - 1);
}

/* ── Carga ─────────────────────────────────────────────────────────────────── */

type FilaRespaldo = {
  id: string;
  orden_id: string | null;
  compra_id: string | null;
  servicio_id: string | null;
  desde: string;
  hasta: string;
  observaciones: string | null;
  orden: { numero: string | null } | null;
  compra: { documento: string | null; detalle: string | null } | null;
  servicio: { documento: string | null; detalle: string | null } | null;
};

function respaldoDe(r: FilaRespaldo): Respaldo {
  const tipo: TipoRespaldo = r.orden_id ? "oc" : r.compra_id ? "contado" : "edp";
  const etiqueta =
    tipo === "oc" ? r.orden?.numero ?? r.orden_id ?? ""
      : tipo === "contado" ? (r.compra?.documento ? `Doc. ${r.compra.documento}` : r.compra?.detalle?.slice(0, 40) ?? "Pago al contado")
        : r.servicio?.documento ?? r.servicio?.detalle?.slice(0, 40) ?? "Estado de pago";
  return {
    id: r.id,
    tipo,
    documentoId: (r.orden_id ?? r.compra_id ?? r.servicio_id) as string,
    etiqueta,
    desde: r.desde,
    hasta: r.hasta,
    observaciones: r.observaciones,
  };
}

export async function cargarArriendos(): Promise<Arriendo[]> {
  const { data, error } = await supabase
    .from("arriendos")
    .select(`*, respaldos:arriendo_respaldos(id, orden_id, compra_id, servicio_id, desde, hasta, observaciones,
      orden:ordenes_compra_proveedor(numero), compra:compras(documento, detalle), servicio:servicios(documento, detalle))`)
    .order("inicio", { ascending: false })
    .order("id");
  if (error) {
    throw new Error(/arriendo/.test(error.message) && /exist|schema cache|relationship/i.test(error.message)
      ? "Falta aplicar la migración 0136 en la base."
      : error.message);
  }
  return (data ?? []).map((f: Record<string, unknown>) => ({
    id: f.id as string,
    tipo: f.tipo as TipoArriendo,
    descripcion: f.descripcion as string,
    identificador: (f.identificador as string | null) ?? null,
    cantidad: Number(f.cantidad),
    proveedorId: (f.proveedor_id as string | null) ?? null,
    proveedor: f.proveedor as string,
    referencia: (f.referencia as string | null) ?? null,
    contratoId: f.contrato_id as string,
    anexoId: (f.anexo_id as string | null) ?? null,
    faena: (f.faena as string | null) ?? null,
    modalidad: f.modalidad as ModalidadArriendo,
    moneda: f.moneda as MonedaArriendo,
    tarifa: Number(f.tarifa),
    unidadesMes: f.unidades_mes == null ? null : Number(f.unidades_mes),
    conOperador: f.con_operador === true,
    conCombustible: f.con_combustible === true,
    inicio: f.inicio as string,
    termino: (f.termino as string | null) ?? null,
    devueltoEl: (f.devuelto_el as string | null) ?? null,
    estadoOperacion: (f.estado_operacion as Arriendo["estadoOperacion"] | undefined) ?? null,
    observaciones: (f.observaciones as string | null) ?? null,
    respaldos: ((f.respaldos as FilaRespaldo[] | null) ?? [])
      .map(respaldoDe)
      .sort((x, y) => (y.hasta.localeCompare(x.hasta) || y.desde.localeCompare(x.desde))),
  }));
}

/* ── Documentos que pueden respaldar un arriendo ───────────────────────────── */

export type DocumentoRespaldo = {
  id: string;
  tipo: TipoRespaldo;
  titulo: string;
  fecha: string;
  proveedorId: string | null;
  proveedor: string;
  anexoId: string | null;
  /** Período que trae el documento (los estados de pago lo tienen). */
  desde: string | null;
  hasta: string | null;
};

/** Los últimos documentos del contrato de cada tipo, para elegir el respaldo. */
export async function cargarDocumentosRespaldo(contratoId: string, tipo: TipoRespaldo): Promise<DocumentoRespaldo[]> {
  if (tipo === "oc") {
    const { data, error } = await supabase
      .from("ordenes_compra_proveedor")
      .select("id, numero, proveedor, proveedor_id, anexo_id, fecha_emision")
      .eq("contrato_id", contratoId)
      .not("estado", "in", "(borrador,anulada)")
      .order("fecha_emision", { ascending: false })
      .limit(150);
    if (error) throw new Error(error.message);
    return (data ?? []).map((o) => ({
      id: o.id as string, tipo, titulo: o.numero as string, fecha: o.fecha_emision as string,
      proveedorId: (o.proveedor_id as string | null) ?? null, proveedor: String(o.proveedor ?? "").trim(),
      anexoId: (o.anexo_id as string | null) ?? null, desde: null, hasta: null,
    }));
  }
  if (tipo === "contado") {
    const { data, error } = await supabase
      .from("compras")
      .select("id, documento, detalle, proveedor, proveedor_id, anexo_id, fecha")
      .eq("contrato_id", contratoId)
      .is("orden_id", null)
      .order("fecha", { ascending: false })
      .limit(150);
    if (error) throw new Error(error.message);
    return (data ?? []).map((c) => ({
      id: c.id as string, tipo,
      titulo: `${c.documento ? `Doc. ${c.documento} · ` : ""}${String(c.detalle ?? "").slice(0, 60)}`,
      fecha: c.fecha as string, proveedorId: (c.proveedor_id as string | null) ?? null,
      proveedor: String(c.proveedor ?? "").trim(), anexoId: (c.anexo_id as string | null) ?? null, desde: null, hasta: null,
    }));
  }
  const { data, error } = await supabase
    .from("servicios")
    .select("id, documento, detalle, contratista, anexo_id, fecha, desde, hasta")
    .eq("contrato_id", contratoId)
    .order("fecha", { ascending: false })
    .limit(100);
  if (error) throw new Error(error.message);
  return (data ?? []).map((s) => ({
    id: s.id as string, tipo,
    titulo: `${s.documento ? `${s.documento} · ` : ""}${String(s.detalle ?? "").slice(0, 60)}`,
    fecha: s.fecha as string, proveedorId: null, proveedor: String(s.contratista ?? "").trim(),
    anexoId: (s.anexo_id as string | null) ?? null,
    desde: (s.desde as string | null) ?? null, hasta: (s.hasta as string | null) ?? null,
  }));
}

/** Las líneas de una OC, para llenar la ficha desde una de ellas. */
export async function cargarLineasDeOrden(ordenId: string) {
  const { data, error } = await supabase
    .from("items_compra")
    .select("id, descripcion, cantidad, precio_unitario")
    .eq("orden_id", ordenId)
    .order("id");
  if (error) throw new Error(error.message);
  return (data ?? []).map((i) => ({
    id: i.id as string, descripcion: String(i.descripcion ?? "").trim(),
    cantidad: Number(i.cantidad), precio: Number(i.precio_unitario),
  }));
}

/* ── Guardar ───────────────────────────────────────────────────────────────── */

export type RespaldoBorrador = { id?: string; tipo: TipoRespaldo; documentoId: string; etiqueta: string; desde: string; hasta: string };

const columnaDe = (t: TipoRespaldo) => (t === "oc" ? "orden_id" : t === "contado" ? "compra_id" : "servicio_id");

/** Deja los respaldos del arriendo como `lista`: borra los quitados, agrega los nuevos y corrige períodos. */
export async function guardarRespaldos(arriendoId: string, antes: Respaldo[], lista: RespaldoBorrador[]) {
  const quedan = new Set(lista.filter((r) => r.id).map((r) => r.id));
  const quitados = antes.filter((r) => !quedan.has(r.id)).map((r) => r.id);
  if (quitados.length > 0) {
    const { error } = await supabase.from("arriendo_respaldos").delete().in("id", quitados);
    if (error) throw new Error(error.message);
  }
  for (const r of lista.filter((x) => x.id)) {
    const previo = antes.find((x) => x.id === r.id);
    if (previo && (previo.desde !== r.desde || previo.hasta !== r.hasta)) {
      const { error } = await supabase.from("arriendo_respaldos").update({ desde: r.desde, hasta: r.hasta }).eq("id", r.id as string);
      if (error) throw new Error(error.message);
    }
  }
  const nuevos = lista.filter((r) => !r.id).map((r) => ({
    arriendo_id: arriendoId, [columnaDe(r.tipo)]: r.documentoId, desde: r.desde, hasta: r.hasta,
  }));
  if (nuevos.length > 0) {
    const { error } = await supabase.from("arriendo_respaldos").insert(nuevos);
    if (error) throw new Error(/arriendo_respaldos_unico|duplicate/i.test(error.message) ? "Ese documento ya está enlazado a este arriendo." : error.message);
  }
}

/** Cambia el estado de operación de un vehículo arrendado (0155). */
export async function cambiarEstadoOperacionArriendo(id: string, estado: NonNullable<Arriendo["estadoOperacion"]>) {
  const { error } = await supabase.from("arriendos").update({ estado_operacion: estado }).eq("id", id);
  if (error) throw new Error(error.message);
}

/** Se puede separar en una ficha por equipo: cantidad entera entre 2 y 50 (0160). */
export const separable = (a: Pick<Arriendo, "cantidad">) => Number.isInteger(a.cantidad) && a.cantidad >= 2 && a.cantidad <= 50;

/**
 * Deja una ficha de N equipos en N fichas de 1, cada una con los mismos
 * documentos que la pagan (0160). Devuelve los ids de las fichas nuevas.
 */
export async function separarArriendo(id: string): Promise<string[]> {
  const { data, error } = await supabase.rpc("separar_arriendo", { p_id: id });
  if (error) {
    throw new Error(/separar_arriendo/.test(error.message) && /could not find|does not exist|schema cache/i.test(error.message)
      ? "Falta aplicar la migración 0160 en la base."
      : error.message);
  }
  return (data as string[] | null) ?? [];
}
