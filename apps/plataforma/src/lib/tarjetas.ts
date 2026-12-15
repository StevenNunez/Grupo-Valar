"use client";

import { supabase } from "./supabase";

/**
 * Tarjeta de crédito de la empresa (0147).
 *
 * Cada compra con la tarjeta es una compra directa más: costo en su contrato (o
 * en Oficina Central) y en su mes, y nace pagada el día de la compra. Pagar el
 * estado de cuenta NO es costo: salda la deuda con el banco y solo libera cupo.
 * Varias personas la usan; una es la encargada y revisa cada compra.
 */

export type Tarjeta = {
  id: string;
  nombre: string;
  banco: string | null;
  ultimosDigitos: string | null;
  encargado: string;
  cupo: number;
  diaCierre: number | null;
  activa: boolean;
  observaciones: string | null;
  comprado: number;
  pagado: number;
  usado: number;
  disponible: number;
  compras: number;
  porRevisar: number;
  sinComprobante: number;
  ultimoPago: string | null;
};

export type CompraConTarjeta = {
  id: string;
  fecha: string;
  contratoId: string;
  proveedor: string;
  detalle: string;
  documento: string | null;
  neto: number;
  total: number;
  usadaPor: string | null;
  revisadaEn: string | null;
  /** En cuántas cuotas se pagó (0150); 1 = sin cuotas. */
  cuotas: number;
};

/** Una cuota que el banco cobra en un estado de cuenta (vista `tarjeta_cuotas`, 0150). */
export type CuotaDelMes = {
  compraId: string;
  fecha: string;
  contratoId: string;
  proveedor: string;
  detalle: string;
  documento: string | null;
  usadaPor: string | null;
  total: number;
  cuotas: number;
  numero: number;
  monto: number;
};

export type PagoTarjeta = { id: string; fecha: string; monto: number; periodo: string | null; referencia: string | null };

function mensaje(m: string) {
  if (/tarjeta_cuotas|p_cuotas/.test(m)) return "Para las cuotas de la tarjeta falta aplicar la migración 0150 en la base.";
  return /tarjetas_(credito|resumen)|tarjeta_pagos|tarjeta_id/.test(m) && /exist|schema cache|column/i.test(m)
    ? "Falta aplicar la migración 0147 en la base."
    : m;
}

export async function cargarTarjetas(): Promise<Tarjeta[]> {
  const { data, error } = await supabase.from("tarjetas_resumen").select("*").order("nombre");
  if (error) throw new Error(mensaje(error.message));
  return (data ?? []).map((r) => ({
    id: r.id, nombre: r.nombre, banco: r.banco, ultimosDigitos: r.ultimos_digitos, encargado: r.encargado,
    cupo: Number(r.cupo), diaCierre: r.dia_cierre, activa: r.activa, observaciones: r.observaciones,
    comprado: Number(r.comprado), pagado: Number(r.pagado), usado: Number(r.usado), disponible: Number(r.disponible),
    compras: Number(r.compras), porRevisar: Number(r.por_revisar), sinComprobante: Number(r.sin_comprobante), ultimoPago: r.ultimo_pago,
  }));
}

export type DatosTarjeta = { nombre: string; banco: string; ultimosDigitos: string; encargado: string; cupo: number; diaCierre: number; observaciones: string };

export async function guardarTarjeta(id: string | null, d: DatosTarjeta) {
  if (d.ultimosDigitos && !/^\d{4}$/.test(d.ultimosDigitos)) throw new Error("Los últimos dígitos son 4 números.");
  const fila = {
    nombre: d.nombre.trim(), banco: d.banco.trim() || null, ultimos_digitos: d.ultimosDigitos || null,
    encargado: d.encargado.trim(), cupo: d.cupo, dia_cierre: d.diaCierre || null, observaciones: d.observaciones.trim() || null,
  };
  const { error } = id
    ? await supabase.from("tarjetas_credito").update(fila).eq("id", id)
    : await supabase.from("tarjetas_credito").insert(fila);
  if (error) throw new Error(mensaje(error.message));
}

const COLUMNAS_TARJETA = "id, fecha, contrato_id, proveedor, detalle, documento, neto, total, tarjeta_usada_por, tarjeta_revisada_en";

export async function cargarComprasDeTarjeta(tarjetaId: string): Promise<CompraConTarjeta[]> {
  /* Lo comprado con la tarjeta: compras de contratos y egresos de Oficina Central
     (vista `tarjeta_movimientos`, 0162). Sin la 0162, solo las compras. */
  const movimientos = await supabase
    .from("tarjeta_movimientos")
    .select("id:compra_id, fecha, contrato_id, proveedor, detalle, documento, neto, total, tarjeta_usada_por, tarjeta_revisada_en, tarjeta_cuotas")
    .eq("tarjeta_id", tarjetaId)
    .order("fecha", { ascending: false })
    .limit(300);
  const consultar = (columnas: string) => supabase
    .from("compras")
    .select(columnas)
    .eq("tarjeta_id", tarjetaId)
    .neq("estado_pago", "anulada")
    .order("fecha", { ascending: false })
    .limit(200);
  let { data, error } = movimientos.error ? await consultar(`${COLUMNAS_TARJETA}, tarjeta_cuotas`) : movimientos;
  // Sin la 0150 la lista sigue cargando, sin cuotas.
  if (error && /tarjeta_cuotas/.test(error.message)) ({ data, error } = await consultar(COLUMNAS_TARJETA));
  if (error) throw new Error(mensaje(error.message));
  type Fila = {
    id: string; fecha: string; contrato_id: string; proveedor: string | null; detalle: string | null; documento: string | null;
    neto: number | null; total: number | null; tarjeta_usada_por: string | null; tarjeta_revisada_en: string | null; tarjeta_cuotas?: number;
  };
  return ((data ?? []) as unknown as Fila[]).map((r) => ({
    id: r.id, fecha: r.fecha, contratoId: r.contrato_id, proveedor: r.proveedor ?? "", detalle: r.detalle ?? "",
    documento: r.documento, neto: Number(r.neto ?? 0), total: Number(r.total ?? 0),
    usadaPor: r.tarjeta_usada_por, revisadaEn: r.tarjeta_revisada_en, cuotas: Number(r.tarjeta_cuotas ?? 1),
  }));
}

/** Lo que el banco cobra en el estado de cuenta de un mes ("AAAA-MM"): una fila por cuota. */
export async function cargarEstadoDeCuenta(tarjetaId: string, mes: string): Promise<CuotaDelMes[]> {
  const { data, error } = await supabase
    .from("tarjeta_cuotas")
    .select("compra_id, fecha, contrato_id, proveedor, detalle, documento, usada_por, total, cuotas, numero, monto")
    .eq("tarjeta_id", tarjetaId)
    .eq("mes", `${mes.slice(0, 7)}-01`)
    .order("fecha")
    .order("compra_id");
  if (error) {
    throw new Error(/tarjeta_cuotas/.test(error.message) && /exist|schema cache|relation/i.test(error.message)
      ? "Para ver el estado de cuenta por mes falta aplicar la migración 0150 en la base."
      : mensaje(error.message));
  }
  return (data ?? []).map((r) => ({
    compraId: r.compra_id, fecha: r.fecha, contratoId: r.contrato_id, proveedor: r.proveedor ?? "", detalle: r.detalle ?? "",
    documento: r.documento, usadaPor: r.usada_por, total: Number(r.total), cuotas: Number(r.cuotas), numero: Number(r.numero), monto: Number(r.monto),
  }));
}

/** Compras directas (sin OC), sin tarjeta y sin pagos, para pasarlas a la tarjeta. */
export async function buscarComprasSinTarjeta(texto: string): Promise<CompraConTarjeta[]> {
  const t = texto.replace(/[,()*%\\"]/g, " ").trim();
  let q = supabase
    .from("compras")
    .select("id, fecha, contrato_id, proveedor, detalle, documento, neto, total, tarjeta_usada_por, tarjeta_revisada_en")
    .is("tarjeta_id", null)
    .is("orden_id", null)
    .neq("estado_pago", "anulada");
  if (t) q = q.or(`proveedor.ilike.*${t}*,detalle.ilike.*${t}*,documento.ilike.*${t}*,id.ilike.*${t}*`);
  const { data, error } = await q.order("fecha", { ascending: false }).limit(30);
  if (error) throw new Error(mensaje(error.message));
  return (data ?? []).map((r) => ({
    id: r.id, fecha: r.fecha, contratoId: r.contrato_id, proveedor: r.proveedor ?? "", detalle: r.detalle ?? "",
    documento: r.documento, neto: Number(r.neto ?? 0), total: Number(r.total ?? 0), usadaPor: null, revisadaEn: null, cuotas: 1,
  }));
}

/**
 * La compra queda pagada con la tarjeta (o sale de ella, con `null`), en
 * `cuotas` cuotas. Llamarla de nuevo sobre una compra de la tarjeta cambia
 * quién la usó y sus cuotas.
 */
export async function asignarTarjeta(compraId: string, tarjetaId: string | null, usadaPor: string, cuotas = 1) {
  if (!Number.isInteger(cuotas) || cuotas < 1 || cuotas > 48) throw new Error("Las cuotas van de 1 a 48.");
  const { error } = await supabase.rpc("asignar_tarjeta", { p_compra: compraId, p_tarjeta: tarjetaId, p_usada_por: usadaPor, p_cuotas: cuotas });
  if (error) throw new Error(mensaje(error.message));
}

export async function revisarCompra(compraId: string, revisada: boolean) {
  const { error } = await supabase.rpc("revisar_compra_tarjeta", { p_compra: compraId, p_revisada: revisada });
  if (error) throw new Error(mensaje(error.message));
}

export async function cargarPagosTarjeta(tarjetaId: string): Promise<PagoTarjeta[]> {
  const { data, error } = await supabase.from("tarjeta_pagos").select("id, fecha, monto, periodo, referencia")
    .eq("tarjeta_id", tarjetaId).order("fecha", { ascending: false }).limit(60);
  if (error) throw new Error(mensaje(error.message));
  return (data ?? []).map((r) => ({ id: r.id, fecha: r.fecha, monto: Number(r.monto), periodo: r.periodo, referencia: r.referencia }));
}

export async function registrarPagoTarjeta(tarjetaId: string, p: { fecha: string; monto: number; periodo: string; referencia: string }) {
  if (!(p.monto > 0)) throw new Error("Indica el monto pagado.");
  const { error } = await supabase.from("tarjeta_pagos").insert({
    tarjeta_id: tarjetaId, fecha: p.fecha, monto: p.monto, periodo: p.periodo || null, referencia: p.referencia.trim() || null,
  });
  if (error) throw new Error(mensaje(error.message));
}

export async function quitarPagoTarjeta(id: string) {
  const { error } = await supabase.from("tarjeta_pagos").delete().eq("id", id);
  if (error) throw new Error(mensaje(error.message));
}
