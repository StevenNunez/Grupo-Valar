"use client";

import { supabase } from "./supabase";

/**
 * Gastos posiblemente repetidos (0151).
 *
 * Antes de guardar una compra, una rendición o la factura de una OC se pregunta
 * a la base si ya hay algo que se parezca. Solo avisa: la persona decide si es
 * otro gasto. La regla vive en la base (`nivel_de_parecido`):
 *   seguro  = mismo N° de documento y (mismo proveedor o mismo monto);
 *   posible = mismo proveedor, mismo monto y 7 días o menos de diferencia.
 *
 * Si la consulta falla (p. ej. falta la 0151), no se avisa nada: un aviso no
 * puede impedir guardar.
 */

export type NivelParecido = "seguro" | "posible";

export type OrigenGasto = "contado" | "tarjeta" | "factura_oc" | "rendicion";

export const tituloOrigen: Record<OrigenGasto, string> = {
  contado: "compra al contado",
  tarjeta: "compra con tarjeta",
  factura_oc: "factura de una OC",
  rendicion: "boleta de una rendición",
};

/** Un documento que se está por guardar. */
export type DocumentoARevisar = {
  /** Con qué se reconoce en el formulario (una rendición revisa una boleta por línea). */
  clave: string;
  proveedorId?: string | null;
  nombre: string;
  documento?: string | null;
  /** Con IVA: lo que dice el documento. */
  total: number;
  fecha: string;
};

export type Parecido = {
  clave: string;
  compraId: string;
  ordenId: string | null;
  origen: OrigenGasto;
  contratoId: string;
  nombre: string;
  documento: string | null;
  total: number;
  fecha: string;
  nivel: NivelParecido;
};

export async function buscarParecidos(docs: DocumentoARevisar[], excluir: string | null): Promise<Parecido[]> {
  const revisables = docs.filter((d) => d.total > 0 || (d.documento ?? "").trim());
  if (revisables.length === 0) return [];
  const { data, error } = await supabase.rpc("posibles_duplicados", {
    p_docs: revisables.map((d) => ({
      clave: d.clave, proveedor_id: d.proveedorId || null, nombre: d.nombre, documento: d.documento || null,
      total: Math.round(d.total), fecha: d.fecha || null,
    })),
    p_excluir: excluir,
  });
  if (error) return [];
  return ((data ?? []) as {
    clave: string; compra_id: string; orden_id: string | null; origen: OrigenGasto; contrato_id: string;
    nombre: string | null; documento: string | null; total: number; fecha: string; nivel: NivelParecido;
  }[]).map((r) => ({
    clave: r.clave, compraId: r.compra_id, ordenId: r.orden_id, origen: r.origen, contratoId: r.contrato_id,
    nombre: r.nombre ?? "", documento: r.documento, total: Number(r.total), fecha: r.fecha, nivel: r.nivel,
  }));
}

/** Un parecido de algo ya cargado (filtro «Posibles repetidos» de Egresos). */
export type Repetido = {
  otroCompraId: string;
  otraOrdenId: string | null;
  otroOrigen: OrigenGasto;
  otroNombre: string;
  otroDocumento: string | null;
  otroTotal: number;
  otraFecha: string;
  nivel: NivelParecido;
};

/**
 * Los pares ya cargados que se parecen, por id de la fila de Egresos: la
 * compra, o la OC cuando el documento es una factura de OC (Egresos muestra la
 * OC, no su factura). Sin la 0151, vacío.
 */
export async function cargarPosiblesRepetidos(): Promise<Map<string, Repetido[]>> {
  const { data, error } = await supabase
    .from("gastos_posibles_repetidos")
    .select("compra_id, orden_id, otro_compra_id, otra_orden_id, otro_origen, otro_nombre, otro_documento, otro_total, otra_fecha, nivel")
    .limit(2000);
  const porFila = new Map<string, Repetido[]>();
  if (error) return porFila;
  for (const r of (data ?? []) as {
    compra_id: string; orden_id: string | null; otro_compra_id: string; otra_orden_id: string | null; otro_origen: OrigenGasto;
    otro_nombre: string | null; otro_documento: string | null; otro_total: number; otra_fecha: string; nivel: NivelParecido;
  }[]) {
    const fila = r.orden_id ?? r.compra_id;
    const lista = porFila.get(fila) ?? [];
    // Una rendición con dos boletas parecidas a lo mismo se anota una vez.
    if (!lista.some((x) => x.otroCompraId === r.otro_compra_id && x.otroDocumento === r.otro_documento)) {
      lista.push({
        otroCompraId: r.otro_compra_id, otraOrdenId: r.otra_orden_id, otroOrigen: r.otro_origen, otroNombre: r.otro_nombre ?? "",
        otroDocumento: r.otro_documento, otroTotal: Number(r.otro_total), otraFecha: r.otra_fecha, nivel: r.nivel,
      });
    }
    porFila.set(fila, lista);
  }
  return porFila;
}
