"use client";

import { siguienteIdDeCompra } from "./pagos";
import { supabase } from "./supabase";

/**
 * El ciclo de una OC: lo que llegó, lo que se facturó, lo que se acreditó con
 * nota de crédito y lo que se cerró sin llegar.
 *
 * Las cantidades las calcula la base (`items_avance`, migración 0051) y las
 * reglas viven allá: no se recibe más de lo pedido, no se factura más de lo
 * pedido, la NC no acredita más de lo que cobró su factura, y lo que llegó no
 * se puede cerrar. Acá solo se lee y se llama a las funciones que registran
 * cada documento entero.
 */

export type LineaCiclo = {
  id: string;
  descripcion: string;
  unidad: string;
  precioUnitario: number;
  pedida: number;
  recibida: number;
  facturada: number;
  acreditada: number;
  cerrada: number;
  /** Pedida − acreditada − cerrada: lo que sigue siendo costo. */
  vigente: number;
  facturadaNeta: number;
  /** Facturado y no llegó. */
  sinRecibir: number;
  recibidaSinFacturar: number;
  porRecibir: number;
  /** Del catálogo de Pagnol, si la línea salió de ahí: al recibirla se informa. */
  pagnolMaterialId: string | null;
};

export type RecepcionCiclo = {
  id: string;
  fecha: string;
  guia: string | null;
  recibidoPor: string | null;
  observaciones: string | null;
  /** La registró el pañolero en Pagnol (Fase 5): el stock ya está allá y no se informa de vuelta (0092). */
  desdePagnol: boolean;
  /** La recibió quien la pidió, por fuera de logística/pañol, con su motivo (0130). No entra stock a Pagnol. */
  fueraDeCiclo: boolean;
  motivoFueraDeCiclo: string | null;
  /** La dio por recibida una factura porque nadie registró la recepción (0163). No entra stock a Pagnol. */
  segunFactura: boolean;
  /** Con `segunFactura`: cuándo alguien confirmó que llegó. Nulo = por confirmar. */
  confirmadaEn: string | null;
  lineas: { itemId: string; cantidad: number }[];
  /** Lo que se le informó a Pagnol de esta recepción (0055). Null si no tenía líneas de Pagnol. */
  pagnol: { total: number; enviados: number; errores: string[] } | null;
};

export type NotaCreditoCiclo = {
  id: string;
  numero: string;
  fecha: string;
  neto: number;
  iva: number;
  lineas: { itemId: string; cantidad: number }[];
};

export type FacturaCiclo = {
  id: string;
  documento: string;
  fechaFactura: string | null;
  vencimiento: string | null;
  neto: number;
  iva: number;
  estadoPago: string;
  /** Plan de cuotas (0097): cuántas hay y cuántas ya se transfirieron. */
  cuotas: number;
  cuotasPagadas: number;
  lineas: { itemId: string; cantidad: number }[];
  notas: NotaCreditoCiclo[];
};

/** «No me llegó» (0163): alguien dijo que no llegó lo que una factura dio por recibido. */
export type ReclamoCiclo = {
  id: string;
  compraId: string;
  motivo: string;
  reclamadoPor: string | null;
  creadoEn: string;
  resueltoEn: string | null;
  resueltoPor: string | null;
  resolucion: string | null;
};

export type CicloOrden = {
  lineas: LineaCiclo[];
  recepciones: RecepcionCiclo[];
  facturas: FacturaCiclo[];
  reclamos: ReclamoCiclo[];
};

const n = (v: unknown) => Number(v ?? 0);

export async function cargarCiclo(ordenId: string): Promise<CicloOrden> {
  const [items, avance, recepciones, facturas] = await Promise.all([
    supabase.from("items_compra").select("id, descripcion, unidad, precio_unitario, pagnol_material_id").eq("orden_id", ordenId).order("id"),
    supabase.from("items_avance").select("*").eq("orden_id", ordenId),
    supabase
      .from("recepciones")
      .select("id, fecha, guia_despacho, recibido_por, observaciones, origen, fuera_de_ciclo, motivo_fuera_de_ciclo, confirmada_en, recepcion_items(item_id, cantidad)")
      .eq("orden_id", ordenId)
      .order("fecha", { ascending: false }),
    supabase
      .from("compras")
      .select(
        "id, documento, fecha_factura, fecha_vencimiento, neto, iva, estado_pago, " +
          "factura_items(item_id, cantidad), notas_credito(id, numero, fecha, neto, iva, nota_credito_items(item_id, cantidad))",
      )
      .eq("orden_id", ordenId)
      .order("fecha_factura", { ascending: false }),
  ]);
  const fallo = items.error ?? avance.error ?? recepciones.error ?? facturas.error;
  if (fallo) throw new Error(fallo.message);

  /* Los reclamos «No me llegó». Sin la 0163/0164 aplicadas, la orden se ve igual, sin reclamos. */
  const reclamos = await supabase
    .from("reclamos_recepcion")
    .select("id, compra_id, motivo, reclamado_por_nombre, creado_en, resuelto_en, resuelto_por_nombre, resolucion")
    .eq("orden_id", ordenId)
    .order("creado_en", { ascending: false });

  const porId = new Map((avance.data ?? []).map((a) => [a.id as string, a]));

  /* Lo informado a Pagnol, por recepción. Si la tabla no existe todavía (0055
     sin aplicar) la pantalla sigue igual, sin el estado de Pagnol. */
  const idsRecepcion = (recepciones.data ?? []).map((r) => (r as { id: string }).id);
  const envios = idsRecepcion.length
    ? await supabase.from("pagnol_envios").select("recepcion_id, tipo, estado, error, external_ref").in("recepcion_id", idsRecepcion)
    : { data: [], error: null };
  const enviosPor = new Map<string, { tipo: string; estado: string; error: string | null; external_ref: string }[]>();
  for (const e of (envios.error ? [] : envios.data ?? []) as { recepcion_id: string; tipo: string; estado: string; error: string | null; external_ref: string }[]) {
    if (e.tipo !== "activo" && e.tipo !== "ingreso") continue;
    enviosPor.set(e.recepcion_id, [...(enviosPor.get(e.recepcion_id) ?? []), e]);
  }
  /* Las cuotas de cada factura. Sin la tabla (0097 sin aplicar) todo sale sin cuotas. */
  const idsFactura = (facturas.data ?? []).map((f) => (f as unknown as { id: string }).id);
  const cuotas = idsFactura.length
    ? await supabase.from("pagos_factura").select("compra_id, fecha_pago").in("compra_id", idsFactura)
    : { data: [], error: null };
  const cuotasPor = new Map<string, { total: number; pagadas: number }>();
  for (const q of (cuotas.error ? [] : cuotas.data ?? []) as { compra_id: string; fecha_pago: string | null }[]) {
    const c = cuotasPor.get(q.compra_id) ?? { total: 0, pagadas: 0 };
    c.total += 1;
    if (q.fecha_pago) c.pagadas += 1;
    cuotasPor.set(q.compra_id, c);
  }
  type Detalle = { item_id: string; cantidad: unknown }[] | null;
  const lineasDe = (d: Detalle) => (d ?? []).map((x) => ({ itemId: x.item_id, cantidad: n(x.cantidad) }));

  return {
    lineas: (items.data ?? []).map((i) => {
      const a = porId.get(i.id) ?? {};
      return {
        id: i.id,
        descripcion: i.descripcion,
        unidad: i.unidad,
        precioUnitario: n(i.precio_unitario),
        pedida: n(a.cantidad),
        recibida: n(a.recibida),
        facturada: n(a.facturada),
        acreditada: n(a.acreditada),
        cerrada: n(a.cerrada),
        vigente: n(a.vigente),
        facturadaNeta: n(a.facturada_neta),
        sinRecibir: n(a.sin_recibir),
        recibidaSinFacturar: n(a.recibida_sin_facturar),
        porRecibir: n(a.por_recibir),
        pagnolMaterialId: (i.pagnol_material_id as string | null) ?? null,
      };
    }),
    recepciones: ((recepciones.data ?? []) as unknown as {
      id: string; fecha: string; guia_despacho: string | null; recibido_por: string | null;
      observaciones: string | null; origen: string | null; recepcion_items: Detalle;
      fuera_de_ciclo: boolean | null; motivo_fuera_de_ciclo: string | null; confirmada_en: string | null;
    }[]).map((r) => ({
      id: r.id,
      desdePagnol: r.origen === "pagnol",
      segunFactura: r.origen === "factura",
      confirmadaEn: r.confirmada_en,
      fueraDeCiclo: r.fuera_de_ciclo === true,
      motivoFueraDeCiclo: r.motivo_fuera_de_ciclo,
      fecha: r.fecha,
      guia: r.guia_despacho,
      recibidoPor: r.recibido_por,
      observaciones: r.observaciones,
      lineas: lineasDe(r.recepcion_items),
      pagnol: enviosPor.has(r.id)
        ? {
            total: enviosPor.get(r.id)!.length,
            enviados: enviosPor.get(r.id)!.filter((e) => e.estado === "enviado").length,
            errores: [...new Set(enviosPor.get(r.id)!.filter((e) => e.estado === "error").map((e) => e.error ?? "Error sin detalle"))],
          }
        : null,
    })),
    facturas: ((facturas.data ?? []) as unknown as {
      id: string; documento: string | null; fecha_factura: string | null; fecha_vencimiento: string | null;
      neto: number; iva: number; estado_pago: string; factura_items: Detalle;
      notas_credito: { id: string; numero: string; fecha: string; neto: number; iva: number; nota_credito_items: Detalle }[] | null;
    }[]).map((c) => ({
      id: c.id,
      documento: c.documento ?? "",
      fechaFactura: c.fecha_factura,
      vencimiento: c.fecha_vencimiento,
      neto: n(c.neto),
      iva: n(c.iva),
      estadoPago: c.estado_pago,
      cuotas: cuotasPor.get(c.id)?.total ?? 0,
      cuotasPagadas: cuotasPor.get(c.id)?.pagadas ?? 0,
      lineas: lineasDe(c.factura_items),
      notas: (c.notas_credito ?? []).map((nc) => ({
        id: nc.id,
        numero: nc.numero,
        fecha: nc.fecha,
        neto: n(nc.neto),
        iva: n(nc.iva),
        lineas: lineasDe(nc.nota_credito_items),
      })),
    })),
    reclamos: ((reclamos.error ? [] : reclamos.data ?? []) as {
      id: string; compra_id: string; motivo: string; reclamado_por_nombre: string | null; creado_en: string;
      resuelto_en: string | null; resuelto_por_nombre: string | null; resolucion: string | null;
    }[]).map((r) => ({
      id: r.id,
      compraId: r.compra_id,
      motivo: r.motivo,
      reclamadoPor: r.reclamado_por_nombre,
      creadoEn: r.creado_en,
      resueltoEn: r.resuelto_en,
      resueltoPor: r.resuelto_por_nombre,
      resolucion: r.resolucion,
    })),
  };
}

export type CantidadPorLinea = { item_id: string; cantidad: number }[];

/** Los mensajes de la base, en lo que se entiende frente a la pantalla. */
function traducir(mensaje: string) {
  if (/items_recibida_no_supera_pedida/.test(mensaje)) return "Se está recibiendo más de lo pedido en alguna línea.";
  if (/row-level security|permission denied/i.test(mensaje)) return "Tu acceso no permite registrar esto en este contrato.";
  if (/duplicate key/i.test(mensaje)) return "Ya existe un documento con ese número.";
  if (/corregir_factura_oc/.test(mensaje) && /exist|schema cache/i.test(mensaje)) return "Falta aplicar la migración 0101 en la base.";
  if (/recepcion_segun_factura|confirmada_en/.test(mensaje) && /exist|schema cache/i.test(mensaje)) return "Falta aplicar la migración 0163 en la base.";
  return mensaje;
}

async function llamar<T>(funcion: string, argumentos: Record<string, unknown>): Promise<T> {
  const { data, error } = await supabase.rpc(funcion, argumentos);
  if (error) throw new Error(traducir(error.message));
  return data as T;
}

export async function registrarRecepcion(datos: {
  ordenId: string;
  fecha: string;
  guia: string;
  recibidoPor: string;
  observaciones: string;
  lineas: CantidadPorLinea;
  /** Pañol de Pagnol donde entra. Solo cuando hay líneas del catálogo de Pagnol. */
  panolId?: string | null;
  /** Lo recibió quien lo pidió, por fuera del ciclo normal (0130). Exige el motivo. */
  fueraDeCiclo?: { motivo: string };
}) {
  const id = await llamar<string>("registrar_recepcion", {
    p_orden_id: datos.ordenId,
    p_fecha: datos.fecha,
    p_guia: datos.guia,
    p_recibido_por: datos.recibidoPor,
    p_observaciones: datos.observaciones,
    p_lineas: datos.lineas,
    p_fuera_de_ciclo: !!datos.fueraDeCiclo,
    p_motivo: datos.fueraDeCiclo?.motivo ?? null,
  });
  if (datos.panolId && !datos.fueraDeCiclo) {
    const { error } = await supabase.from("recepciones").update({ pagnol_panol_id: datos.panolId }).eq("id", id);
    if (error) throw new Error(traducir(error.message));
  }
  return id;
}

export async function registrarFacturaOC(datos: {
  ordenId: string;
  contratoId: string;
  documento: string;
  fechaFactura: string;
  vencimiento: string | null;
  neto: number;
  iva: number;
  lineas: CantidadPorLinea;
}) {
  // El código de la compra sigue la serie de siempre: CO-<contrato>-<mes>[-n].
  const id = await siguienteIdDeCompra(datos.contratoId, `${datos.fechaFactura.slice(0, 7)}-01`);
  return llamar<string>("registrar_factura_oc", {
    p_id: id,
    p_orden_id: datos.ordenId,
    p_documento: datos.documento,
    p_fecha_factura: datos.fechaFactura,
    p_vencimiento: datos.vencimiento,
    p_neto: datos.neto,
    p_iva: datos.iva,
    p_lineas: datos.lineas,
  });
}

/** «Sí, llegó»: quien pidió (o quien recibe en el contrato) confirma una recepción según factura (0163). */
export async function confirmarRecepcionSegunFactura(recepcionId: string) {
  await llamar<null>("confirmar_recepcion_segun_factura", { p_recepcion: recepcionId });
}

/** «No me llegó»: deshace la recepción según factura, la factura vuelve a quedar retenida y se avisa a quien hizo la OC (0163). */
export async function reclamarRecepcionSegunFactura(recepcionId: string, motivo: string) {
  return llamar<string>("reclamar_recepcion_segun_factura", { p_recepcion: recepcionId, p_motivo: motivo });
}

/** Cierra un reclamo «No me llegó» contando qué pasó; avisa a quien reclamó (0164). */
export async function resolverReclamoRecepcion(reclamoId: string, resolucion: string) {
  return llamar<string>("resolver_reclamo_recepcion", { p_reclamo: reclamoId, p_resolucion: resolucion });
}

/** Cambia las líneas, el N° y el monto de una factura ya registrada (0101), en la misma fila y con sus adjuntos. */
export async function corregirFacturaOC(datos: {
  compraId: string;
  documento: string;
  fechaFactura: string;
  vencimiento: string | null;
  neto: number;
  iva: number;
  lineas: CantidadPorLinea;
}) {
  return llamar<string>("corregir_factura_oc", {
    p_compra_id: datos.compraId,
    p_documento: datos.documento,
    p_fecha_factura: datos.fechaFactura,
    p_vencimiento: datos.vencimiento,
    p_neto: datos.neto,
    p_iva: datos.iva,
    p_lineas: datos.lineas,
  });
}

export function registrarNotaCredito(datos: {
  compraId: string;
  numero: string;
  fecha: string;
  neto: number;
  iva: number;
  observaciones: string;
  lineas: CantidadPorLinea;
}) {
  return llamar<string>("registrar_nota_credito", {
    p_compra_id: datos.compraId,
    p_numero: datos.numero,
    p_fecha: datos.fecha,
    p_neto: datos.neto,
    p_iva: datos.iva,
    p_observaciones: datos.observaciones,
    p_lineas: datos.lineas,
  });
}

/** Cerrar lo que no va a llegar: se suma a lo ya cerrado de cada línea. */
export async function cerrarSaldo(cierres: { linea: LineaCiclo; cantidad: number }[]) {
  for (const { linea, cantidad } of cierres) {
    if (cantidad <= 0) continue;
    const { error } = await supabase
      .from("items_compra")
      .update({ cantidad_cerrada: linea.cerrada + cantidad })
      .eq("id", linea.id);
    if (error) throw new Error(traducir(error.message));
  }
}

/** Lo que se puede cerrar de una línea: lo pedido que ni llegó ni está facturado. */
export const cerrable = (l: LineaCiclo) => Math.max(0, l.vigente - Math.max(l.recibida, l.facturadaNeta));
/** Lo que todavía se puede facturar de una línea. */
export const facturable = (l: LineaCiclo) => Math.max(0, l.vigente - l.facturadaNeta);
