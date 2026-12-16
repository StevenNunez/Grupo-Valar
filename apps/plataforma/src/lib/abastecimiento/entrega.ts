"use client";

import { supabase } from "../supabase";

/* ── La entrega a quien pidió (0166) ──────────────────────────────────────────
   Una compra tiene dos recepciones:
     1. Llega a Valar: Edinson lo retira, el proveedor lo deja en faena o el
        pañol lo recibe en Pagnol (eso vive en Órdenes / Por recibir / Pagnol).
     2. Le llega a quien lo pidió: esa persona confirma «Me llegó» o avisa
        «No me llegó» desde su solicitud.
   El solicitante no ve recepciones ni órdenes: todo sale de una función de la
   base (`entrega_de_solped`) que revisa que sea él o alguien de Abastecimiento. */

export type ItemEntrega = {
  id: string;
  linea: number;
  descripcion: string;
  unidad: string;
  pedido: number;
  comprado: number;
  /** Lo que llegó a Valar. */
  recibido: number;
  /** Lo que el mismo solicitante recibió (lo retiró él o confirmó la factura). */
  recibidoPorTi: number;
  /** Lo que confirmó que le entregaron. */
  entregado: number;
  porEntregar: number;
};

export type LlegadaEntrega = {
  ordenId: string;
  numero: string;
  proveedor: string;
  fecha: string;
  recibidoPor: string | null;
  origen: "valar" | "pagnol" | "factura";
  fueraDeCiclo: boolean;
  porConfirmar: boolean;
  lineas: { descripcion: string; unidad: string; cantidad: number }[];
};

export type OrdenEntrega = {
  id: string;
  numero: string;
  proveedor: string;
  estado: string;
  fechaEmision: string | null;
  fechaRequerida: string | null;
  retira: string | null;
};

export type MovimientoEntrega = {
  id: string;
  tipo: "entrega" | "reclamo";
  fecha: string;
  persona: string | null;
  observacion: string | null;
  origen: "solicitante" | "inicial";
  resueltoEn: string | null;
  resueltoPor: string | null;
  resolucion: string | null;
  lineas: { descripcion: string; unidad: string; cantidad: number }[];
};

export type Entrega = {
  esSolicitante: boolean;
  tieneSolicitante: boolean;
  puedeResolver: boolean;
  items: ItemEntrega[];
  llegadas: LlegadaEntrega[];
  ordenes: OrdenEntrega[];
  movimientos: MovimientoEntrega[];
  /** Suma de lo que falta confirmar. */
  porEntregar: number;
  reclamosAbiertos: MovimientoEntrega[];
};

type Linea = { descripcion: string; unidad: string; cantidad: number | string };

/** Antes de aplicar la 0166 la función no existe: el expediente sigue como estaba. */
const faltaLaFuncion = (e: { message: string; code?: string }) =>
  e.code === "PGRST202" || /entrega_de_solped/.test(e.message);

export async function cargarEntrega(solpedId: string): Promise<Entrega | null> {
  const { data, error } = await supabase.rpc("entrega_de_solped", { p_solped: solpedId });
  if (error) {
    if (faltaLaFuncion(error)) return null;
    throw new Error(error.message);
  }
  const d = data as {
    es_solicitante: boolean;
    tiene_solicitante: boolean;
    puede_resolver: boolean;
    items: {
      id: string; linea: number; descripcion: string; unidad: string; pedido: number; comprado: number;
      recibido: number; recibido_por_ti: number; entregado: number; por_entregar: number;
    }[];
    llegadas: {
      orden_id: string; numero: string; proveedor: string; fecha: string; recibido_por: string | null;
      origen: LlegadaEntrega["origen"]; fuera_de_ciclo: boolean | null; por_confirmar: boolean | null; lineas: Linea[];
    }[];
    ordenes: {
      id: string; numero: string; proveedor: string; estado: string;
      fecha_emision: string | null; fecha_requerida: string | null; retira: string | null;
    }[];
    entregas: {
      id: string; tipo: MovimientoEntrega["tipo"]; fecha: string; persona: string | null; observacion: string | null;
      origen: MovimientoEntrega["origen"]; resuelto_en: string | null; resuelto_por: string | null;
      resolucion: string | null; lineas: Linea[];
    }[];
  };

  const lineas = (ls: Linea[]) => (ls ?? []).map((l) => ({ ...l, cantidad: Number(l.cantidad) }));
  const items = (d.items ?? []).map((i) => ({
    id: i.id,
    linea: Number(i.linea),
    descripcion: i.descripcion,
    unidad: i.unidad,
    pedido: Number(i.pedido),
    comprado: Number(i.comprado),
    recibido: Number(i.recibido),
    recibidoPorTi: Number(i.recibido_por_ti),
    entregado: Number(i.entregado),
    porEntregar: Number(i.por_entregar),
  }));
  const movimientos = (d.entregas ?? []).map((e) => ({
    id: e.id,
    tipo: e.tipo,
    fecha: e.fecha,
    persona: e.persona,
    observacion: e.observacion,
    origen: e.origen,
    resueltoEn: e.resuelto_en,
    resueltoPor: e.resuelto_por,
    resolucion: e.resolucion,
    lineas: lineas(e.lineas),
  }));

  return {
    esSolicitante: d.es_solicitante,
    tieneSolicitante: d.tiene_solicitante,
    puedeResolver: d.puede_resolver,
    items,
    llegadas: (d.llegadas ?? []).map((l) => ({
      ordenId: l.orden_id,
      numero: l.numero,
      proveedor: l.proveedor,
      fecha: l.fecha,
      recibidoPor: l.recibido_por,
      origen: l.origen,
      fueraDeCiclo: !!l.fuera_de_ciclo,
      porConfirmar: !!l.por_confirmar,
      lineas: lineas(l.lineas),
    })),
    ordenes: (d.ordenes ?? []).map((o) => ({
      id: o.id,
      numero: o.numero,
      proveedor: o.proveedor,
      estado: o.estado,
      fechaEmision: o.fecha_emision,
      fechaRequerida: o.fecha_requerida,
      retira: o.retira,
    })),
    movimientos,
    porEntregar: items.reduce((s, i) => s + i.porEntregar, 0),
    reclamosAbiertos: movimientos.filter((m) => m.tipo === "reclamo" && !m.resueltoEn),
  };
}

/** «Me llegó». Sin líneas = todo lo que está por entregar. */
export async function confirmarEntrega(
  solpedId: string,
  lineas: { item: string; cantidad: number }[] | null,
  observacion: string,
) {
  const { error } = await supabase.rpc("confirmar_entrega_solped", {
    p_solped: solpedId,
    p_lineas: lineas && lineas.length > 0 ? lineas : null,
    p_observacion: observacion.trim() || null,
  });
  if (error) throw new Error(error.message);
}

/** «No me llegó»: avisa a quien retira y a quien hizo la OC. */
export async function reclamarEntrega(solpedId: string, motivo: string) {
  const texto = motivo.trim();
  if (texto.length < 5) throw new Error("Cuenta qué no te llegó (al menos 5 caracteres).");
  const { error } = await supabase.rpc("reclamar_entrega_solped", { p_solped: solpedId, p_motivo: texto });
  if (error) throw new Error(error.message);
}

/** Abastecimiento cuenta cómo se resolvió el reclamo; se le avisa a quien reclamó. */
export async function resolverReclamoEntrega(reclamoId: string, resolucion: string) {
  const texto = resolucion.trim();
  if (texto.length < 5) throw new Error("Cuenta cómo se resolvió (al menos 5 caracteres).");
  const { error } = await supabase.rpc("resolver_reclamo_entrega", { p_reclamo: reclamoId, p_resolucion: texto });
  if (error) throw new Error(error.message);
}
