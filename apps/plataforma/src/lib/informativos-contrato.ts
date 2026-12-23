"use client";

import { todasLasFilas } from "./paginar";
import { supabase } from "./supabase";

/**
 * Tres datos informativos de cada contrato, que se muestran junto a las ventas
 * del Dashboard y en la ficha de cierre. Ninguno es gasto ni cambia un resultado.
 *
 *   porCobrar          estados de pago presentados, aprobados o facturados que aún no se pagan (neto)
 *   porPagar           facturas y servicios de proveedores sin pagar, con IVA, menos las cuotas ya transferidas
 *   activos            valor de compra (neto) de los activos propios comprados para el contrato. Sale de
 *                      `activos_vista`, la misma fuente que la pantalla Activos, para que las dos cuadren.
 *                      Si el contrato tiene un valor de referencia anotado (Salar de Atacama), manda ese
 */

export type InformativosContrato = {
  porCobrar: number;
  porPagar: number;
  activos: number;
  /** De dónde sale `activos`: el detalle de cada activo o el valor anotado en el contrato. */
  activosFuente: "detalle" | "referencia" | null;
  /** La parte de `activos` que es un valor total anotado en el contrato, sin detalle. */
  activosAnotados: number;
  /** Cuántos activos propios tiene y cuántos de ellos todavía no tienen valor (no suman). */
  activosCantidad: number;
  activosSinValor: number;
  /** No se pudieron leer: la tarjeta lo dice, en vez de mostrar un $0 que parece un dato. */
  activosSinLeer: boolean;
  /** Lo que se debe, por proveedor, de mayor a menor. */
  deudaPorProveedor: { proveedor: string; monto: number }[];
};

const vacio = (): InformativosContrato => ({ porCobrar: 0, porPagar: 0, activos: 0, activosFuente: null, activosAnotados: 0, activosCantidad: 0, activosSinValor: 0, activosSinLeer: false, deudaPorProveedor: [] });

export async function cargarInformativos(): Promise<Record<string, InformativosContrato>> {
  /* Completas, por tandas: con más de 1000 facturas pendientes o cuotas pagadas,
     PostgREST cortaría la lista sin avisar y "Por pagar" saldría mal. */
  const [edps, compras, servicios, cuotas, contratos, activos] = await Promise.all([
    todasLasFilas((d, h) =>
      supabase.from("estados_pago").select("contrato_id, monto_neto, monto_cobrado, estado").in("estado", ["presentado", "aprobado", "facturado"]).order("id").range(d, h),
    ),
    todasLasFilas((d, h) =>
      supabase.from("compras").select("id, contrato_id, proveedor, total, estado_pago").in("estado_pago", ["pendiente", "retenida"]).order("id").range(d, h),
    ),
    todasLasFilas((d, h) =>
      supabase.from("servicios").select("id, contrato_id, contratista, total, estado_pago").eq("estado_pago", "pendiente").order("id").range(d, h),
    ),
    todasLasFilas((d, h) => supabase.from("pagos_factura").select("id, compra_id, monto").not("fecha_pago", "is", null).order("id").range(d, h)),
    todasLasFilas((d, h) => supabase.from("contratos").select("id, valor_activos_referencia").order("id").range(d, h)),
    todasLasFilas((d, h) =>
      /* La vista y no la tabla `activos_valar`: lo comprado toma su valor de la compra, y la tabla
         solo guarda el que alguien escribió a mano. `suma_patrimonio` = propio, ni de baja ni extraviado. */
      supabase.from("activos_vista").select("clave, origen, valor").eq("suma_patrimonio", true).not("origen", "is", null).order("clave").range(d, h),
    ),
  ]);
  /* Los datos de EDP y de compras son la base: si fallan, se avisa. El resto es un extra
     (una migración sin aplicar no debe tumbar el Dashboard). */
  const fallo = edps.error ?? compras.error;
  if (fallo) throw new Error(fallo.message);

  const mapa = new Map<string, InformativosContrato>();
  const de = (id: string) => {
    let f = mapa.get(id);
    if (!f) mapa.set(id, (f = vacio()));
    return f;
  };

  const deber = (contratoId: string, proveedor: string, monto: number) => {
    const f = de(contratoId);
    f.porPagar += monto;
    const previo = f.deudaPorProveedor.find((x) => x.proveedor === proveedor);
    if (previo) previo.monto += monto;
    else f.deudaPorProveedor.push({ proveedor, monto });
  };

  for (const e of edps.data ?? []) {
    de(e.contrato_id as string).porCobrar += Math.max(0, Number(e.monto_neto ?? 0) - Number(e.monto_cobrado ?? 0));
  }

  /* Una factura en cuotas debe lo que falta, no el total: se resta lo ya transferido. */
  const pagado = new Map<string, number>();
  for (const q of cuotas.error ? [] : cuotas.data ?? []) {
    pagado.set(q.compra_id as string, (pagado.get(q.compra_id as string) ?? 0) + Number(q.monto ?? 0));
  }
  for (const c of compras.data ?? []) {
    const debe = Math.max(0, Number(c.total ?? 0) - (pagado.get(c.id as string) ?? 0));
    deber(c.contrato_id as string, (c.proveedor as string | null) ?? "Sin proveedor", debe);
  }
  for (const s of servicios.error ? [] : servicios.data ?? []) {
    deber(s.contrato_id as string, (s.contratista as string | null) ?? "Sin proveedor", Number(s.total ?? 0));
  }

  /* Activos: el detalle, salvo que el contrato tenga un valor total anotado. */
  for (const a of activos.error ? [] : activos.data ?? []) {
    const f = de(a.origen as string);
    const valor = Number(a.valor ?? 0);
    f.activosCantidad += 1;
    if (valor > 0) f.activos += valor;
    else f.activosSinValor += 1;
    f.activosFuente = "detalle";
  }
  for (const c of contratos.error ? [] : contratos.data ?? []) {
    const f = de(c.id as string);
    const referencia = Number(c.valor_activos_referencia ?? 0);
    if (referencia > 0) Object.assign(f, { activos: referencia, activosFuente: "referencia", activosAnotados: referencia, activosCantidad: 0, activosSinValor: 0 });
    else f.activosSinLeer = activos.error !== null;
  }

  /* Objeto plano, no Map: useConsulta lo guarda como JSON y un Map volvería vacío. */
  return Object.fromEntries(mapa);
}

/** La suma de varios contratos (lo que el Dashboard tiene a la vista). */
export function sumarInformativos(mapa: Record<string, InformativosContrato>, ids: Iterable<string>): InformativosContrato {
  const total = vacio();
  const fuentes = new Set<string>();
  for (const id of ids) {
    const f = mapa[id];
    if (!f) continue;
    total.porCobrar += f.porCobrar;
    total.porPagar += f.porPagar;
    total.activos += f.activos;
    total.activosAnotados += f.activosAnotados;
    total.activosCantidad += f.activosCantidad;
    total.activosSinValor += f.activosSinValor;
    total.activosSinLeer ||= f.activosSinLeer;
    for (const d of f.deudaPorProveedor) {
      const previo = total.deudaPorProveedor.find((x) => x.proveedor === d.proveedor);
      if (previo) previo.monto += d.monto;
      else total.deudaPorProveedor.push({ ...d });
    }
    if (f.activosFuente) fuentes.add(f.activosFuente);
  }
  total.deudaPorProveedor.sort((a, b) => b.monto - a.monto);
  total.activosFuente = fuentes.size === 0 ? null : fuentes.size === 1 ? ([...fuentes][0] as "detalle" | "referencia") : "detalle";
  return total;
}
