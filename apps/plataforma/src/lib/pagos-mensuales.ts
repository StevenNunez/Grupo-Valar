"use client";

import { supabase } from "./supabase";
import { actualizar, crear, eliminar } from "./crud";

/**
 * Pagos fijos que se repiten cada mes (arriendos, internet, correo): no nacen
 * de una OC, así que la proyección de pagos no los vería si no estuvieran acá
 * (0134). El RLS decide quién los ve (pagos.ver) y quién los cambia
 * (pagos.programar).
 */
export type PagoMensual = {
  id: string;
  contratoId: string;
  anexoId: string | null;
  proveedorId: string | null;
  proveedor: string;
  concepto: string;
  monto: number;
  diaPago: number;
  desde: string;
  hasta: string | null;
  activo: boolean;
  observaciones: string | null;
};

export async function cargarPagosMensuales(): Promise<PagoMensual[]> {
  const { data, error } = await supabase
    .from("pagos_mensuales")
    .select("id, contrato_id, anexo_id, proveedor_id, proveedor, concepto, monto, dia_pago, desde, hasta, activo, observaciones")
    .order("dia_pago")
    .order("proveedor");
  if (error) {
    throw new Error(/pagos_mensuales/.test(error.message) ? "Falta aplicar la migración 0134 en la base." : error.message);
  }
  return (data ?? []).map((f) => ({
    id: f.id as string,
    contratoId: f.contrato_id as string,
    anexoId: (f.anexo_id as string | null) ?? null,
    proveedorId: (f.proveedor_id as string | null) ?? null,
    proveedor: f.proveedor as string,
    concepto: f.concepto as string,
    monto: Number(f.monto),
    diaPago: Number(f.dia_pago),
    desde: f.desde as string,
    hasta: (f.hasta as string | null) ?? null,
    activo: f.activo === true,
    observaciones: (f.observaciones as string | null) ?? null,
  }));
}

export async function guardarPagoMensual(p: Omit<PagoMensual, "id"> & { id?: string }) {
  const fila = {
    contrato_id: p.contratoId,
    anexo_id: p.anexoId || null,
    proveedor_id: p.proveedorId || null,
    proveedor: p.proveedor.trim(),
    concepto: p.concepto.trim(),
    monto: Math.round(p.monto),
    dia_pago: p.diaPago,
    desde: p.desde,
    hasta: p.hasta || null,
    activo: p.activo,
    observaciones: p.observaciones?.trim() || null,
  };
  if (p.id) await actualizar("pagos_mensuales", p.id, fila);
  else await crear("pagos_mensuales", fila);
}

export const eliminarPagoMensual = (id: string) => eliminar("pagos_mensuales", id);
