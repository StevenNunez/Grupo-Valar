"use client";

import { traerTodo } from "./paginar";
import { supabase } from "./supabase";

/**
 * Órdenes de compra que Valar emite a sus proveedores, y los ítems que las
 * componen.
 *
 * OJO: `ordenes_compra` (en `ingresos.ts`) son las que el MANDANTE nos emite y
 * autorizan lo que podemos cobrar. Estas son al revés. En obra las dos se
 * llaman "OC"; se distinguen por dónde viven: Ingresos o Egresos.
 */

export type EstadoOrden =
  | "borrador"
  | "emitida"
  | "parcial"
  | "recibida"
  | "cerrada"
  | "anulada";

/**
 * Los nombres dicen lo que falta, no solo lo que pasó: «Cerrada» se leía como
 * «terminada y pagada», y una OC recibida y facturada todavía puede deberse.
 * El pago no es un estado de la OC: vive en sus facturas (ver pagoDeOrden).
 */
export const estadosOrden: { id: EstadoOrden; titulo: string }[] = [
  { id: "borrador", titulo: "Borrador" },
  { id: "emitida", titulo: "Emitida · por recibir" },
  { id: "parcial", titulo: "Recibida en parte" },
  { id: "recibida", titulo: "Recibida · por facturar" },
  { id: "cerrada", titulo: "Recibida y facturada" },
  { id: "anulada", titulo: "Anulada" },
];

export const tituloEstadoOrden = (e: EstadoOrden) => estadosOrden.find((x) => x.id === e)?.titulo ?? e;

export type Orden = {
  /** El anexo al que se carga (0059); nulo = contrato base. */
  anexoId: string | null;
  id: string;
  contratoId: string;
  numero: string;
  /** A quién apunta en el maestro. Nulo en las órdenes anteriores al maestro. */
  proveedorId: string | null;
  proveedor: string;
  rutProveedor: string | null;
  direccionProveedor: string | null;
  ciudadProveedor: string | null;
  comunaProveedor: string | null;
  contacto: string | null;
  correoContacto: string | null;
  telefonoContacto: string | null;
  emisorNombre: string | null;
  emisorCorreo: string | null;
  emisorTelefono: string | null;
  proyecto: string | null;
  fechaEmision: string;
  fechaRequerida: string | null;
  lugarEntrega: string | null;
  condicionesPago: string | null;
  solicitadoPor: string | null;
  retira: string | null;
  estado: EstadoOrden;
  observaciones: string | null;
  /* Calculados por la vista a partir de los ítems. */
  items: number;
  itemsRecibidos: number;
  itemsFacturados: number;
  neto: number;
  total: number;
  reembolsable: number;
  /** Facturado neto de notas de crédito. */
  facturado: number;
  /* El ciclo (0051), en pesos netos. */
  recibido: number;
  /** Facturado y todavía no llega: es lo que retiene el pago y pide NC. */
  sinRecibir: number;
  recibidoSinFacturar: number;
  acreditado: number;
  cerrado: number;
  porRecibir: number;
  pagado: number;
  facturas: number;
  /** Lleva más de 5 días facturado algo que no llegó. */
  solicitarNc: boolean;
  /** Lo que cobraron las facturas reales de la OC (con IVA, neto de NC). */
  facturadoReal: number;
  /** Lo ya pagado de esas facturas, entero o en cuotas. */
  pagadoReal: number;
  /** El vencimiento más próximo de sus facturas por pagar (de Pagos), o nulo. */
  venceElPago: string | null;
  /** N.º de la cotización del proveedor en que se basa la OC (0104). */
  numeroCotizacion: string | null;
  /** Si es una OC de valor estimado, su período y si ya se liquidó con el EDP (0153). */
  estimado: EstimadoDeOrden | null;
};

/* ── OC de valor estimado: se liquida con el EDP final (0153) ─────────────── */

export type SituacionEstimada = "en_curso" | "por_liquidar" | "liquidada" | "borrador" | "anulada";

export type EstimadoDeOrden = {
  desde: string | null;
  hasta: string | null;
  liquidadaEn: string | null;
  edpReferencia: string | null;
  /** Neto de las líneas originales: lo que se pidió. */
  estimado: number;
  /** Neto vigente con los cierres y el mayor uso: lo que quedó al liquidar. */
  liquidado: number;
  situacion: SituacionEstimada;
  /** Días al fin del período (negativo = ya terminó). */
  dias: number | null;
};

export const situacionesEstimada: Record<SituacionEstimada, { titulo: string; tono: "neutro" | "info" | "aviso" | "critico" | "bueno" }> = {
  en_curso: { titulo: "Estimada · en curso", tono: "info" },
  por_liquidar: { titulo: "Estimada · por liquidar", tono: "critico" },
  liquidada: { titulo: "Liquidada con EDP", tono: "bueno" },
  borrador: { titulo: "Estimada (borrador)", tono: "neutro" },
  anulada: { titulo: "Estimada · anulada", tono: "neutro" },
};

/** Lo que va bajo el chip: «hasta el 31 dic · quedan 5 días» o «$X (−$Y frente a la OC)». */
export function detalleEstimado(e: EstimadoDeOrden, formatearFecha: (f: string) => string, pesos: (n: number) => string): string {
  if (e.situacion === "liquidada") {
    const dif = e.liquidado - e.estimado;
    return `${pesos(e.liquidado)} neto${dif === 0 ? " (igual a la OC)" : ` (${dif > 0 ? "+" : "−"}${pesos(Math.abs(dif))} frente a la OC)`}${e.edpReferencia ? ` · EDP ${e.edpReferencia}` : ""}`;
  }
  const periodo = `${e.desde ? `del ${formatearFecha(e.desde)} ` : ""}hasta el ${e.hasta ? formatearFecha(e.hasta) : "—"}`;
  if (e.dias == null || (e.situacion !== "en_curso" && e.situacion !== "por_liquidar")) return periodo;
  return `${periodo} · ${e.dias < 0 ? `terminó hace ${-e.dias} ${e.dias === -1 ? "día" : "días"}` : e.dias === 0 ? "termina hoy" : `quedan ${e.dias} ${e.dias === 1 ? "día" : "días"}`}`;
}

type FilaEstimada = { id: string; desde: string | null; hasta: string | null; liquidada_en: string | null; edp_referencia: string | null; estimado: number; liquidado: number; situacion: SituacionEstimada; dias: number | null };

/** Las OC de valor estimado entre estas (o todas). Sin la 0153, ninguna: nada se rompe. */
export async function estimadasPorOrden(ids?: string[], soloPorLiquidar = false): Promise<Map<string, EstimadoDeOrden>> {
  const mapa = new Map<string, EstimadoDeOrden>();
  let q = supabase.from("ordenes_estimadas").select("id, desde, hasta, liquidada_en, edp_referencia, estimado, liquidado, situacion, dias");
  if (ids) q = q.in("id", ids);
  if (soloPorLiquidar) q = q.in("situacion", ["por_liquidar", "en_curso"]);
  const { data, error } = await q.limit(2000);
  if (error) return mapa;
  for (const r of (data ?? []) as FilaEstimada[]) {
    mapa.set(r.id, {
      desde: r.desde, hasta: r.hasta, liquidadaEn: r.liquidada_en, edpReferencia: r.edp_referencia,
      estimado: Number(r.estimado), liquidado: Number(r.liquidado), situacion: r.situacion, dias: r.dias == null ? null : Number(r.dias),
    });
  }
  return mapa;
}

/** Valor estimado y período de una orden, para editarla. Sin la 0153, no es estimada. */
export async function cargarEstimadoDeOrden(ordenId: string): Promise<{ estimado: boolean; desde: string; hasta: string }> {
  const { data, error } = await supabase
    .from("ordenes_compra_proveedor")
    .select("valor_estimado, periodo_desde, periodo_hasta")
    .eq("id", ordenId)
    .maybeSingle();
  const d = (error ? null : data) as { valor_estimado: boolean | null; periodo_desde: string | null; periodo_hasta: string | null } | null;
  return { estimado: Boolean(d?.valor_estimado), desde: d?.periodo_desde ?? "", hasta: d?.periodo_hasta ?? "" };
}

/** Liquida (o vuelve a liquidar) una OC estimada con lo que cobró el proveedor en su EDP final. */
export async function liquidarOrdenEstimada(ordenId: string, lineas: { itemId: string; cantidad: number }[], fecha: string, referencia: string) {
  const { error } = await supabase.rpc("liquidar_orden_estimada", {
    p_orden: ordenId,
    p_lineas: lineas.map((l) => ({ item_id: l.itemId, cantidad: l.cantidad })),
    p_fecha: fecha,
    p_referencia: referencia.trim() || null,
  });
  if (error) throw new Error(error.message);
}

type FilaOrden = {
  anexo_id?: string | null;
  id: string;
  contrato_id: string;
  numero: string;
  proveedor_id: string | null;
  proveedor: string;
  rut_proveedor: string | null;
  direccion_proveedor: string | null;
  ciudad_proveedor: string | null;
  comuna_proveedor: string | null;
  contacto: string | null;
  correo_contacto: string | null;
  telefono_contacto: string | null;
  emisor_nombre: string | null;
  emisor_correo: string | null;
  emisor_telefono: string | null;
  proyecto: string | null;
  fecha_emision: string;
  fecha_requerida: string | null;
  lugar_entrega: string | null;
  condiciones_pago: string | null;
  solicitado_por: string | null;
  retira: string | null;
  estado: EstadoOrden;
  observaciones: string | null;
  items: number;
  items_recibidos: number;
  items_facturados: number;
  neto: number;
  total: number;
  reembolsable: number;
  facturado: number;
  recibido: number;
  sin_recibir: number;
  recibido_sin_facturar: number;
  acreditado: number;
  cerrado: number;
  por_recibir: number;
  pagado: number;
  facturas: number;
  solicitar_nc: boolean;
};

function mapear(f: FilaOrden): Orden {
  return {
    anexoId: (f.anexo_id as string | null | undefined) ?? null,
    id: f.id,
    contratoId: f.contrato_id,
    numero: f.numero,
    proveedorId: f.proveedor_id,
    proveedor: f.proveedor,
    rutProveedor: f.rut_proveedor,
    direccionProveedor: f.direccion_proveedor,
    ciudadProveedor: f.ciudad_proveedor,
    comunaProveedor: f.comuna_proveedor,
    contacto: f.contacto,
    correoContacto: f.correo_contacto,
    telefonoContacto: f.telefono_contacto,
    emisorNombre: f.emisor_nombre,
    emisorCorreo: f.emisor_correo,
    emisorTelefono: f.emisor_telefono,
    proyecto: f.proyecto,
    fechaEmision: f.fecha_emision,
    fechaRequerida: f.fecha_requerida,
    lugarEntrega: f.lugar_entrega,
    condicionesPago: f.condiciones_pago,
    solicitadoPor: f.solicitado_por,
    retira: f.retira,
    estado: f.estado,
    observaciones: f.observaciones,
    items: f.items,
    itemsRecibidos: f.items_recibidos,
    itemsFacturados: f.items_facturados,
    neto: f.neto,
    total: f.total,
    reembolsable: f.reembolsable,
    facturado: f.facturado,
    recibido: f.recibido ?? 0,
    sinRecibir: f.sin_recibir ?? 0,
    recibidoSinFacturar: f.recibido_sin_facturar ?? 0,
    acreditado: f.acreditado ?? 0,
    cerrado: f.cerrado ?? 0,
    porRecibir: f.por_recibir ?? 0,
    pagado: f.pagado ?? 0,
    facturas: f.facturas ?? 0,
    solicitarNc: f.solicitar_nc ?? false,
    facturadoReal: 0,
    pagadoReal: 0,
    venceElPago: null,
    numeroCotizacion: null,
    estimado: null,
  };
}

/**
 * El N.º de cotización de cada OC. Va aparte de la vista de resumen (no lo
 * trae); si la consulta falla —p. ej. sin la migración 0104— las órdenes salen
 * sin él y nada se rompe.
 */
async function cotizacionesPorOrden(ids?: string[]): Promise<Map<string, string>> {
  const mapa = new Map<string, string>();
  type Fila = { id: string; numero_cotizacion: string | null };
  let filas: Fila[];
  try {
    filas = await traerTodo<Fila>((desde, hasta) => {
      let consulta = supabase
        .from("ordenes_compra_proveedor")
        .select("id, numero_cotizacion")
        .not("numero_cotizacion", "is", null)
        .order("id")
        .range(desde, hasta);
      if (ids) consulta = consulta.in("id", ids);
      return consulta as unknown as PromiseLike<{ data: Fila[] | null; error: { message: string } | null }>;
    });
  } catch (e) {
    console.warn("No se pudo leer el N.º de cotización de las órdenes:", e instanceof Error ? e.message : e);
    return mapa;
  }
  for (const f of filas) {
    if (f.numero_cotizacion?.trim()) mapa.set(f.id, f.numero_cotizacion.trim());
  }
  return mapa;
}

/**
 * Lo facturado y lo pagado de cada OC, sacado de sus facturas reales (las mismas
 * que ve Pagos): con IVA, neto de notas de crédito, y lo pagado entero o en
 * cuotas. La vista de resumen calcula a precio de la orden y no sabe de cuotas.
 * Si la consulta falla, las órdenes salen sin marca de pago y nada se rompe.
 */
type PagoDeOrden = { facturado: number; pagado: number; vence: string | null };

async function pagosPorOrden(ids?: string[]): Promise<Map<string, PagoDeOrden>> {
  const mapa = new Map<string, PagoDeOrden>();
  type Fila = {
    orden_id: string;
    total: number;
    pagado: number | null;
    estado_pago: string;
    notas_credito: { total: number }[] | null;
  };
  let filas: Fila[];
  try {
    filas = await traerTodo<Fila>((desde, hasta) => {
      let consulta = supabase
        .from("compras")
        .select("orden_id, total, pagado, estado_pago, notas_credito(total)")
        .not("orden_id", "is", null)
        .neq("estado_pago", "anulada")
        .order("id")
        .range(desde, hasta);
      if (ids) consulta = consulta.in("orden_id", ids);
      return consulta as unknown as PromiseLike<{ data: Fila[] | null; error: { message: string } | null }>;
    });
  } catch (e) {
    console.warn("No se pudo leer el pago de las órdenes:", e instanceof Error ? e.message : e);
    return mapa;
  }
  for (const c of filas) {
    const facturado = Number(c.total) - (c.notas_credito ?? []).reduce((t, nc) => t + Number(nc.total), 0);
    const pagado = c.estado_pago === "pagada" ? facturado : Math.min(Number(c.pagado ?? 0), facturado);
    const previo = mapa.get(c.orden_id) ?? { facturado: 0, pagado: 0, vence: null };
    mapa.set(c.orden_id, { ...previo, facturado: previo.facturado + facturado, pagado: previo.pagado + pagado });
  }
  // El vencimiento lo calcula Pagos (plazo de la OC o del proveedor): se lee de
  // ahí para que Órdenes diga lo mismo. Si falla, la marca sale sin fecha.
  try {
    const pendientes = [...mapa].filter(([, p]) => p.pagado < p.facturado).map(([id]) => id);
    if (pendientes.length > 0) {
      type Venc = { orden_id: string; vencimiento: string | null };
      const vencs = await traerTodo<Venc>((desde, hasta) => {
        // Sin los tipos de la vista: encadenar filtros sobre ella revienta al compilador.
        type Consulta = {
          eq(c: string, v: string): Consulta;
          in(c: string, v: string[]): Consulta;
          not(c: string, op: string, v: string | null): Consulta;
          order(c: string): Consulta;
          range(d: number, h: number): Consulta;
        };
        let consulta = (supabase.from("cuentas_por_pagar").select("orden_id, vencimiento") as unknown as Consulta)
          .eq("origen", "factura")
          .not("estado_pago", "in", "(pagada,anulada)")
          .not("vencimiento", "is", null)
          .order("id")
          .range(desde, hasta);
        if (ids) consulta = consulta.in("orden_id", pendientes);
        else consulta = consulta.not("orden_id", "is", null);
        return consulta as unknown as PromiseLike<{ data: Venc[] | null; error: { message: string } | null }>;
      });
      for (const v of vencs) {
        const p = mapa.get(v.orden_id);
        if (p && v.vencimiento && (!p.vence || v.vencimiento < p.vence)) p.vence = v.vencimiento;
      }
    }
  } catch (e) {
    console.warn("No se pudo leer el vencimiento de las órdenes:", e instanceof Error ? e.message : e);
  }
  return mapa;
}

/**
 * El pago de una OC, para la marca del estado. Nada si no hay facturas; "total"
 * cuando todo lo facturado está pagado; "parcial" con el porcentaje si no.
 */
export function pagoDeOrden(
  o: Orden,
): { tipo: "total" } | { tipo: "parcial"; pct: number; saldo: number; vence: string | null } | { tipo: "pendiente"; saldo: number; vence: string | null } | null {
  if (o.estado === "borrador" || o.estado === "anulada") return null;
  if (o.facturadoReal <= 0) return null;
  if (o.pagadoReal >= o.facturadoReal) return { tipo: "total" };
  const saldo = o.facturadoReal - o.pagadoReal;
  // Facturada y sin pagar: aunque la OC esté «Cerrada» (todo recibido y facturado), se debe.
  if (o.pagadoReal <= 0) return { tipo: "pendiente", saldo, vence: o.venceElPago };
  return { tipo: "parcial", pct: Math.floor((o.pagadoReal / o.facturadoReal) * 100), saldo, vence: o.venceElPago };
}

export async function cargarOrdenes(): Promise<Orden[]> {
  // Todas, no solo las primeras 1000 que devuelve la API por defecto.
  const data = await traerTodo<FilaOrden>(
    (desde, hasta) =>
      supabase
        .from("ordenes_proveedor_resumen")
        .select("*")
        .order("fecha_emision", { ascending: false })
        .order("id")
        .range(desde, hasta) as unknown as PromiseLike<{ data: FilaOrden[] | null; error: { message: string } | null }>,
  );
  const ordenes = data.map(mapear);
  const [pagos, cotizaciones, estimadas] = await Promise.all([pagosPorOrden(), cotizacionesPorOrden(), estimadasPorOrden()]);
  for (const o of ordenes) {
    const p = pagos.get(o.id);
    if (p) {
      o.facturadoReal = p.facturado;
      o.pagadoReal = p.pagado;
      o.venceElPago = p.vence;
    }
    o.numeroCotizacion = cotizaciones.get(o.id) ?? null;
    o.estimado = estimadas.get(o.id) ?? null;
  }
  return ordenes;
}

/* ── La lista de Órdenes, por partes ──────────────────────────────────────────
   La pantalla abre con las más recientes y el resto se busca: filtros, buscador
   y orden se resuelven en la base, no sobre una lista completa en el navegador. */

export type OrdenDeLista = "numero-desc" | "numero-asc" | "fecha-desc" | "fecha-asc" | "monto-desc" | "monto-asc" | "proveedor";

/** En el filtro de anexo: lo cargado al contrato base, sin anexo. */
export const SOLO_CONTRATO_BASE = "__base";

export type FiltrosOrdenes = {
  /** Nulo = todos los estados. */
  estados: EstadoOrden[] | null;
  /** "AAAA-MM", o vacío. */
  mes: string;
  /** Id del contrato, o vacío para todos. */
  contrato: string;
  /** Id del anexo, `SOLO_CONTRATO_BASE` para lo que no va a ningún anexo, o vacío para todo (0059). */
  anexo: string;
  texto: string;
  orden: OrdenDeLista;
  /** Solo las OC de valor estimado aún sin liquidar (0153). */
  soloPorLiquidar?: boolean;
};

/** Saca lo que rompería la sintaxis de `.or()` de PostgREST. */
const limpiarBusqueda = (t: string) => t.replace(/[,()*%\\"]/g, " ").replace(/\s+/g, " ").trim();

/** Primer día del mes siguiente, para el rango [mes, siguiente). */
function mesSiguiente(aaaamm: string): string {
  const [a, m] = aaaamm.split("-").map(Number);
  return m === 12 ? `${a + 1}-01-01` : `${a}-${String(m + 1).padStart(2, "0")}-01`;
}

export async function cargarPaginaOrdenes(f: FiltrosOrdenes, desde: number, cuantos: number): Promise<Orden[]> {
  let q = supabase.from("ordenes_proveedor_resumen").select("*");

  if (f.estados) q = q.in("estado", f.estados);
  if (f.contrato) q = q.eq("contrato_id", f.contrato);
  if (f.anexo === SOLO_CONTRATO_BASE) q = q.is("anexo_id", null);
  else if (f.anexo) q = q.eq("anexo_id", f.anexo);
  if (f.mes) q = q.gte("fecha_emision", `${f.mes}-01`).lt("fecha_emision", mesSiguiente(f.mes));
  if (f.soloPorLiquidar) {
    const ids = [...(await estimadasPorOrden(undefined, true)).keys()];
    if (ids.length === 0) return [];
    q = q.in("id", ids);
  }

  const texto = limpiarBusqueda(f.texto);
  if (texto) {
    const condiciones = ["numero", "proveedor", "rut_proveedor", "proyecto", "contrato_id"].map((c) => `${c}.ilike.*${texto}*`);
    // El N.º de cotización no está en la vista: se buscan primero las órdenes que lo tienen.
    const { data: porCotizacion, error } = await supabase
      .from("ordenes_compra_proveedor")
      .select("id")
      .ilike("numero_cotizacion", `%${texto}%`)
      .limit(200);
    if (!error && porCotizacion?.length) condiciones.push(`id.in.(${porCotizacion.map((o) => o.id).join(",")})`);
    q = q.or(condiciones.join(","));
  }

  switch (f.orden) {
    case "numero-desc": q = q.order("numero", { ascending: false }); break;
    case "numero-asc": q = q.order("numero", { ascending: true }); break;
    case "fecha-asc": q = q.order("fecha_emision", { ascending: true }); break;
    case "monto-desc": q = q.order("total", { ascending: false }); break;
    case "monto-asc": q = q.order("total", { ascending: true }); break;
    case "proveedor": q = q.order("proveedor", { ascending: true }); break;
    default: q = q.order("fecha_emision", { ascending: false });
  }
  // Desempate fijo: sin él, las páginas siguientes pueden repetir o saltarse filas.
  const { data, error } = await q.order("id").range(desde, desde + cuantos - 1);
  if (error) throw new Error(error.message);

  const ordenes = ((data ?? []) as FilaOrden[]).map(mapear);
  if (ordenes.length > 0) {
    const ids = ordenes.map((o) => o.id);
    const [pagos, cotizaciones, estimadas] = await Promise.all([pagosPorOrden(ids), cotizacionesPorOrden(ids), estimadasPorOrden(ids)]);
    for (const o of ordenes) {
      const p = pagos.get(o.id);
      if (p) {
        o.facturadoReal = p.facturado;
        o.pagadoReal = p.pagado;
        o.venceElPago = p.vence;
      }
      o.numeroCotizacion = cotizaciones.get(o.id) ?? null;
      o.estimado = estimadas.get(o.id) ?? null;
    }
  }
  return ordenes;
}

export type ResumenOrdenes = {
  cantidad: number;
  neto: number;
  abiertas: number;
  /** Comprometido en órdenes abiertas que el proveedor aún no facturó. */
  porFacturar: number;
  reembolsable: number;
  ultimoNumero: string | null;
  /** Los meses con órdenes, del más reciente al más antiguo ("AAAA-MM"). */
  meses: string[];
};

/**
 * Las cifras de arriba de la pantalla, sobre TODAS las órdenes (la lista solo
 * trae las más recientes). Pide pocas columnas y de a tandas.
 */
export async function cargarResumenOrdenes(): Promise<ResumenOrdenes> {
  type Fila = { numero: string; estado: EstadoOrden; fecha_emision: string; neto: number; facturado: number; reembolsable: number };
  const filas = await traerTodo<Fila>(
    (desde, hasta) =>
      supabase
        .from("ordenes_proveedor_resumen")
        .select("numero, estado, fecha_emision, neto, facturado, reembolsable")
        .order("id")
        .range(desde, hasta) as unknown as PromiseLike<{ data: Fila[] | null; error: { message: string } | null }>,
  );
  const correlativo = (n: string) => Number(/(\d+)\D*$/.exec(n ?? "")?.[1] ?? 0);
  let neto = 0, abiertas = 0, porFacturar = 0, reembolsable = 0;
  let ultimo: Fila | null = null;
  for (const o of filas) {
    neto += Number(o.neto);
    reembolsable += Number(o.reembolsable);
    if (o.estado === "emitida" || o.estado === "parcial") {
      abiertas++;
      porFacturar += Number(o.neto) - Number(o.facturado);
    }
    if (!ultimo || correlativo(o.numero) > correlativo(ultimo.numero)) ultimo = o;
  }
  return {
    cantidad: filas.length,
    neto,
    abiertas,
    porFacturar,
    reembolsable,
    ultimoNumero: ultimo?.numero ?? null,
    meses: [...new Set(filas.map((o) => o.fecha_emision.slice(0, 7)))].sort().reverse(),
  };
}

/** Una sola orden, con su avance. */
export async function cargarOrden(id: string): Promise<Orden> {
  const { data, error } = await supabase.from("ordenes_proveedor_resumen").select("*").eq("id", id).single();
  if (error) throw new Error(error.message);
  const orden = mapear(data as FilaOrden);
  const [pagos, cotizaciones, estimadas] = await Promise.all([pagosPorOrden([id]), cotizacionesPorOrden([id]), estimadasPorOrden([id])]);
  const p = pagos.get(id);
  if (p) {
    orden.facturadoReal = p.facturado;
    orden.pagadoReal = p.pagado;
    orden.venceElPago = p.vence;
  }
  orden.numeroCotizacion = cotizaciones.get(id) ?? null;
  orden.estimado = estimadas.get(id) ?? null;
  return orden;
}

/**
 * Las órdenes de una solicitud que todavía esperan que llegue algo. Para el
 * expediente de la solicitud: quien la pidió da por recibido lo que retiró él
 * mismo sin pasar por la pantalla de Órdenes (0130). Se buscan por la solicitud
 * de la orden y por las líneas que vienen de sus ítems.
 */
export async function cargarOrdenesPorRecibirDeSolped(solpedId: string, solpedItemIds: string[]): Promise<Orden[]> {
  const [porSolped, porItems] = await Promise.all([
    supabase.from("ordenes_compra_proveedor").select("id").eq("solped_id", solpedId),
    solpedItemIds.length
      ? supabase.from("items_compra").select("orden_id").in("solped_item_id", solpedItemIds).not("orden_id", "is", null)
      : Promise.resolve({ data: [] as { orden_id: string }[], error: null }),
  ]);
  const fallo = porSolped.error ?? porItems.error;
  if (fallo) throw new Error(fallo.message);
  const ids = [...new Set([
    ...(porSolped.data ?? []).map((o) => o.id as string),
    ...((porItems.data ?? []) as { orden_id: string }[]).map((i) => i.orden_id),
  ])];
  if (ids.length === 0) return [];
  const { data, error } = await supabase.from("ordenes_proveedor_resumen").select("*").in("id", ids).order("numero");
  if (error) throw new Error(error.message);
  return ((data ?? []) as FilaOrden[])
    .map(mapear)
    .filter((o) => o.estado !== "borrador" && o.estado !== "anulada" && o.itemsRecibidos < o.items);
}

/* ── Por recibir (15-12-2026) ─────────────────────────────────────────────
   Lo que alguien tiene que dar por recibido: quien retira en tienda (Edinson,
   Jean…) y quien pidió. Las órdenes vivas con algo pendiente, las más nuevas
   primero, y las recepciones que dio por hechas una factura (0163). */

const LIMITE_POR_RECIBIR = 80;

/** Órdenes enviadas (o recibidas en parte) que esperan algo. Con `texto`, busca por N° o proveedor en la base. */
export async function cargarOrdenesPorRecibir(texto = ""): Promise<{ ordenes: Orden[]; hayMas: boolean }> {
  let q = supabase
    .from("ordenes_proveedor_resumen")
    .select("*")
    .in("estado", ["emitida", "parcial"])
    .order("fecha_emision", { ascending: false })
    .order("numero", { ascending: false })
    .limit(LIMITE_POR_RECIBIR + 1);
  const t = texto.trim().replace(/[%,()]/g, " ").trim();
  if (t) q = q.or(`numero.ilike.%${t}%,proveedor.ilike.%${t}%,retira.ilike.%${t}%,solicitado_por.ilike.%${t}%`);
  const { data, error } = await q;
  if (error) throw new Error(error.message);
  const ordenes = ((data ?? []) as FilaOrden[]).map(mapear).filter((o) => o.itemsRecibidos < o.items);
  return { ordenes: ordenes.slice(0, LIMITE_POR_RECIBIR), hayMas: (data ?? []).length > LIMITE_POR_RECIBIR };
}

export type RecepcionPorConfirmar = {
  id: string;
  ordenId: string;
  numero: string;
  proveedor: string;
  contratoId: string;
  retira: string | null;
  solicitadoPor: string | null;
  fecha: string;
  observaciones: string | null;
  lineas: { descripcion: string; unidad: string; cantidad: number }[];
};

/** Lo que una factura dio por recibido y nadie ha confirmado todavía (0163). */
export async function cargarRecepcionesPorConfirmar(): Promise<RecepcionPorConfirmar[]> {
  const { data, error } = await supabase
    .from("recepciones")
    .select("id, orden_id, fecha, observaciones, ordenes_compra_proveedor(numero, proveedor, contrato_id, retira, solicitado_por), recepcion_items(cantidad, items_compra(descripcion, unidad))")
    .eq("origen", "factura")
    .is("confirmada_en", null)
    .order("fecha", { ascending: false })
    .limit(200);
  if (error) throw new Error(error.message);
  type Fila = {
    id: string; orden_id: string; fecha: string; observaciones: string | null;
    ordenes_compra_proveedor: { numero: string; proveedor: string; contrato_id: string; retira: string | null; solicitado_por: string | null } | null;
    recepcion_items: { cantidad: number; items_compra: { descripcion: string; unidad: string } | null }[] | null;
  };
  return ((data ?? []) as unknown as Fila[]).map((r) => ({
    id: r.id,
    ordenId: r.orden_id,
    numero: r.ordenes_compra_proveedor?.numero ?? r.orden_id,
    proveedor: r.ordenes_compra_proveedor?.proveedor ?? "",
    contratoId: r.ordenes_compra_proveedor?.contrato_id ?? "",
    retira: r.ordenes_compra_proveedor?.retira ?? null,
    solicitadoPor: r.ordenes_compra_proveedor?.solicitado_por ?? null,
    fecha: r.fecha,
    observaciones: r.observaciones,
    lineas: (r.recepcion_items ?? []).map((x) => ({
      descripcion: x.items_compra?.descripcion ?? "",
      unidad: x.items_compra?.unidad ?? "",
      cantidad: Number(x.cantidad ?? 0),
    })),
  }));
}

/** La recepción que se acaba de registrar en esta orden, para subirle la foto de la guía o la factura. */
export async function ultimaRecepcionDeOrden(ordenId: string): Promise<string | null> {
  const { data, error } = await supabase
    .from("recepciones").select("id").eq("orden_id", ordenId)
    .order("creado_en", { ascending: false }).limit(1);
  if (error) return null;
  return ((data ?? [])[0] as { id: string } | undefined)?.id ?? null;
}

/**
 * El teléfono con que esta persona firmó su última orden. El perfil no guarda
 * teléfono, y teclearlo en cada OC es la forma de terminar con uno distinto en
 * cada una; se propone el último y se corrige si cambió.
 */
export async function ultimoTelefonoDeEmisor(correo: string): Promise<string> {
  const { data, error } = await supabase
    .from("ordenes_compra_proveedor")
    .select("emisor_telefono")
    .eq("emisor_correo", correo)
    .not("emisor_telefono", "is", null)
    .neq("emisor_telefono", "")
    .order("fecha_emision", { ascending: false })
    .limit(1);
  if (error) return "";
  return ((data ?? [])[0] as { emisor_telefono: string } | undefined)?.emisor_telefono ?? "";
}

/* ── Ítems ────────────────────────────────────────────────────────────────── */

export type Etapa = "pendiente" | "parcial" | "recibido" | "facturado" | "pagado";

export const etapas: Record<Etapa, { titulo: string; tono: "neutro" | "info" | "aviso" | "bueno" }> = {
  pendiente: { titulo: "Pendiente", tono: "neutro" },
  parcial: { titulo: "Parcial", tono: "aviso" },
  recibido: { titulo: "Recibido", tono: "info" },
  facturado: { titulo: "Facturado", tono: "info" },
  pagado: { titulo: "Pagado", tono: "bueno" },
};

export type Item = {
  id: string;
  contratoId: string;
  ordenId: string | null;
  compraId: string | null;
  categoriaId: string | null;
  categoria: string;
  familia: string;
  ordenNumero: string | null;
  facturaNumero: string | null;
  descripcion: string;
  cantidad: number;
  unidad: string;
  precioUnitario: number;
  neto: number;
  iva: number;
  total: number;
  tipo: "ordinario" | "reembolsable";
  estadoRecepcion: "pendiente" | "parcial" | "recibido";
  cantidadRecibida: number;
  fechaRecepcion: string | null;
  fecha: string;
  etapa: Etapa;
};

type FilaItem = {
  id: string;
  contrato_id: string;
  orden_id: string | null;
  compra_id: string | null;
  categoria_id: string | null;
  categoria: string;
  familia: string;
  orden_numero: string | null;
  factura_numero: string | null;
  descripcion: string;
  cantidad: number;
  unidad: string;
  precio_unitario: number;
  neto: number;
  iva: number;
  total: number;
  tipo: "ordinario" | "reembolsable";
  estado_recepcion: "pendiente" | "parcial" | "recibido";
  cantidad_recibida: number;
  fecha_recepcion: string | null;
  fecha: string;
  etapa: Etapa;
};

function mapearItem(f: FilaItem): Item {
  return {
    id: f.id,
    contratoId: f.contrato_id,
    ordenId: f.orden_id,
    compraId: f.compra_id,
    categoriaId: f.categoria_id,
    categoria: f.categoria,
    familia: f.familia,
    ordenNumero: f.orden_numero,
    facturaNumero: f.factura_numero,
    descripcion: f.descripcion,
    cantidad: Number(f.cantidad),
    unidad: f.unidad,
    precioUnitario: f.precio_unitario,
    neto: f.neto,
    iva: f.iva,
    total: f.total,
    tipo: f.tipo,
    estadoRecepcion: f.estado_recepcion,
    cantidadRecibida: Number(f.cantidad_recibida),
    fechaRecepcion: f.fecha_recepcion,
    fecha: f.fecha,
    etapa: f.etapa,
  };
}

export async function cargarItemsDeOrden(ordenId: string): Promise<Item[]> {
  const { data, error } = await supabase
    .from("items_detalle")
    .select("*")
    .eq("orden_id", ordenId)
    .order("id");

  if (error) throw new Error(error.message);
  return ((data ?? []) as FilaItem[]).map(mapearItem);
}

/** Todos los ítems de un contrato, con o sin orden. */
export async function cargarItems(): Promise<Item[]> {
  const { data, error } = await supabase
    .from("items_detalle")
    .select("*")
    .order("fecha", { ascending: false })
    .limit(500);

  if (error) throw new Error(error.message);
  return ((data ?? []) as FilaItem[]).map(mapearItem);
}

/* ── Las líneas tal como se pidieron ──────────────────────────────────────── */

/**
 * Las líneas de la orden desde la tabla, para editarla. `items_detalle` ya no
 * sirve para esto: desde la 0051 su cantidad es lo VIGENTE (descontadas NC y
 * cierres), y guardar eso como cantidad pedida borraría la historia.
 */
export async function cargarLineasDeOrden(ordenId: string) {
  const { data, error } = await supabase
    .from("items_compra")
    .select("id, descripcion, unidad, cantidad, precio_unitario, iva, tipo, categoria_id, pagnol_material_id")
    .eq("orden_id", ordenId)
    .order("id");
  if (error) throw new Error(error.message);
  return (data ?? []).map((f) => ({
    id: f.id as string,
    descripcion: f.descripcion as string,
    unidad: f.unidad as string,
    cantidad: Number(f.cantidad),
    precioUnitario: Number(f.precio_unitario),
    iva: Number(f.iva ?? 0),
    tipo: f.tipo as "ordinario" | "reembolsable",
    categoriaId: (f.categoria_id as string | null) ?? null,
    pagnolMaterialId: (f.pagnol_material_id as string | null) ?? null,
  }));
}

/* ── Descuento de la orden (0102) ─────────────────────────────────────────── */

/**
 * Precio que se paga: la lista menos el descuento, a peso entero. Es el que
 * se guarda como `precio_unitario`, así todo lo que cuelga de la orden (neto, IVA,
 * facturas, costo) cuadra con su total sin saber que hubo descuento.
 */
export const precioConDescuento = (lista: number, porcentaje: number) =>
  porcentaje > 0 ? Math.round(lista * (1 - porcentaje / 100) * 10000) / 10000 : lista;

export type DescuentoDeOrden = {
  porcentaje: number;
  /** Precio de lista por línea (id del ítem). Vacío si la orden no tiene descuento. */
  listas: Map<string, number>;
  /** Número de la cotización del proveedor (0104). Vacío si no se anotó. */
  cotizacion: string;
};

/** El descuento de una orden y los precios de lista. Sin la 0102 aplicada, ninguno. */
export async function cargarDescuentoDeOrden(ordenId: string): Promise<DescuentoDeOrden> {
  const [orden, items] = await Promise.all([
    supabase.from("ordenes_compra_proveedor").select("descuento_porcentaje, numero_cotizacion").eq("id", ordenId).maybeSingle(),
    supabase.from("items_compra").select("id, precio_lista").eq("orden_id", ordenId),
  ]);
  if (orden.error || items.error) return { porcentaje: 0, listas: new Map(), cotizacion: "" };
  const listas = new Map<string, number>();
  for (const i of items.data ?? []) if (i.precio_lista != null) listas.set(i.id as string, Number(i.precio_lista));
  return {
    porcentaje: Number(orden.data?.descuento_porcentaje ?? 0),
    listas,
    cotizacion: (orden.data?.numero_cotizacion as string | null | undefined) ?? "",
  };
}

/* ── Orden de Oficina Central (0122) ──────────────────────────────────────── */

/**
 * El centro de costo de una orden de Oficina Central y la categoría de oficina
 * de cada línea (por id del ítem). Solo se pide para esas órdenes; si la
 * consulta falla, centro «general» y sin categorías.
 */
export async function cargarOficinaDeOrden(ordenId: string): Promise<{ centro: string; categorias: Map<string, string> }> {
  const [orden, items] = await Promise.all([
    supabase.from("ordenes_compra_proveedor").select("centro_costo").eq("id", ordenId).maybeSingle(),
    supabase.from("items_compra").select("id, categoria_oficina").eq("orden_id", ordenId),
  ]);
  const categorias = new Map<string, string>();
  if (!items.error) {
    for (const i of (items.data ?? []) as { id: string; categoria_oficina: string | null }[]) {
      if (i.categoria_oficina) categorias.set(i.id, i.categoria_oficina);
    }
  }
  const centro = orden.error ? null : (orden.data as { centro_costo?: string | null } | null)?.centro_costo;
  return { centro: centro ?? "general", categorias };
}

/* ── Orden cotizada en UF (0114) ──────────────────────────────────────────── */

export type OrdenEnUf = {
  moneda: "CLP" | "UF";
  /** Pesos por UF con que se convirtió. 0 si la orden es en pesos. */
  valorUf: number;
  /** Precio unitario en UF por línea (id del ítem). Vacío si es en pesos. */
  preciosUf: Map<string, number>;
};

/** La moneda de una orden y sus precios en UF. Sin la 0114 aplicada, siempre pesos. */
export async function cargarOrdenEnUf(ordenId: string): Promise<OrdenEnUf> {
  const [orden, items] = await Promise.all([
    supabase.from("ordenes_compra_proveedor").select("moneda, valor_uf").eq("id", ordenId).maybeSingle(),
    supabase.from("items_compra").select("id, precio_uf").eq("orden_id", ordenId),
  ]);
  if (orden.error || items.error || orden.data?.moneda !== "UF") {
    return { moneda: "CLP", valorUf: 0, preciosUf: new Map() };
  }
  const preciosUf = new Map<string, number>();
  for (const i of items.data ?? []) if (i.precio_uf != null) preciosUf.set(i.id as string, Number(i.precio_uf));
  return { moneda: "UF", valorUf: Number(orden.data.valor_uf ?? 0), preciosUf };
}

/** Vive en formato.ts: la usa también la página pública /oc/, que se arma en el servidor. */
export { formatearPrecioUf } from "./formato";

/** Pesos por unidad a partir del precio en UF y la UF del día (hasta 4 decimales, como el precio unitario). */
export const ufAPrecio = (precioUf: number, valorUf: number) => Math.round(precioUf * valorUf * 10000) / 10000;

/* ── Envío al proveedor (0069) ────────────────────────────────────────────── */

/**
 * Cada vez que la OC se le mandó al proveedor, y qué hizo él con el enlace.
 * La escribe el servidor al enviar y la página del proveedor al confirmar.
 */
export type EnvioOrden = {
  id: string;
  ordenId: string;
  enviadaEn: string;
  enviadaPor: string | null;
  para: string;
  cc: string[];
  vistaEn: string | null;
  vistas: number;
  confirmadaEn: string | null;
  confirmadaPor: string | null;
  fechaEntrega: string | null;
  comentario: string | null;
};

/** Todos, del más nuevo al más viejo. Sin la 0069 aplicada, ninguno. */
export async function cargarEnvios(): Promise<EnvioOrden[]> {
  type Fila = {
    id: string; orden_id: string; enviada_en: string; enviada_por_nombre: string | null; para: string;
    cc: string[] | null; vista_en: string | null; vistas: number | null; confirmada_en: string | null;
    confirmada_por: string | null; fecha_entrega: string | null; comentario: string | null;
  };
  let data: Fila[];
  try {
    data = await traerTodo<Fila>(
      (desde, hasta) =>
        supabase
          .from("ordenes_envios")
          .select("id, orden_id, enviada_en, enviada_por_nombre, para, cc, vista_en, vistas, confirmada_en, confirmada_por, fecha_entrega, comentario")
          .order("enviada_en", { ascending: false })
          .order("id")
          .range(desde, hasta) as unknown as PromiseLike<{ data: Fila[] | null; error: { message: string } | null }>,
    );
  } catch (e) {
    console.warn("No se pudieron leer los envíos de OC:", e instanceof Error ? e.message : e);
    return [];
  }
  return data.map((e) => ({
    id: e.id,
    ordenId: e.orden_id,
    enviadaEn: e.enviada_en,
    enviadaPor: e.enviada_por_nombre,
    para: e.para,
    cc: e.cc ?? [],
    vistaEn: e.vista_en,
    vistas: e.vistas ?? 0,
    confirmadaEn: e.confirmada_en,
    confirmadaPor: e.confirmada_por,
    fechaEntrega: e.fecha_entrega,
    comentario: e.comentario,
  }));
}

/* Las llamadas al servidor llevan el token de la sesión: las rutas de /api/
   son públicas y es lo que les dice quién pide. Nunca lanzan: devuelven el
   error escrito para la pantalla. */

async function token() {
  const { data } = await supabase.auth.getSession();
  return data.session?.access_token ?? null;
}

type Respuesta<T> = { ok: true; datos: T } | { ok: false; error: string };

export type Destinatario = { nombre: string; correo: string; cargo: string };

export async function cargarDestinatarios(
  para: "orden" | "cotizacion" | "pagos" = "orden",
): Promise<Respuesta<Destinatario[]>> {
  const t = await token();
  if (!t) return { ok: false, error: "La sesión expiró. Vuelve a ingresar." };
  try {
    const r = await fetch(`/api/ordenes/destinatarios/${para === "orden" ? "" : `?para=${para}`}`, {
      headers: { Authorization: `Bearer ${t}` },
    });
    return (await r.json()) as Respuesta<Destinatario[]>;
  } catch {
    return { ok: false, error: "No se pudo cargar la lista de personas de Valar." };
  }
}

export async function enviarOrdenAlProveedor(
  ordenId: string,
  datos: { para: string; cc: string[]; asunto: string; mensaje: string },
): Promise<{ ok: true; pagnol?: { ok: boolean; error?: string; avisos?: string[] } | null } | { ok: false; error: string }> {
  const t = await token();
  if (!t) return { ok: false, error: "La sesión expiró. Vuelve a ingresar." };
  try {
    const r = await fetch(`/api/ordenes/${encodeURIComponent(ordenId)}/enviar/`, {
      method: "POST",
      headers: { Authorization: `Bearer ${t}`, "Content-Type": "application/json" },
      body: JSON.stringify(datos),
    });
    return (await r.json()) as { ok: true; pagnol?: { ok: boolean; error?: string; avisos?: string[] } | null } | { ok: false; error: string };
  } catch {
    return { ok: false, error: "No se pudo conectar con el servidor. Revisa la conexión." };
  }
}

export type FirmasImpresas = { emite: string | null; autoriza: string | null; autorizaNombre: string | null };

/** Las firmas dibujadas para la hoja impresa. Sin ellas la hoja sale con la raya en blanco, como antes. */
export async function cargarFirmasDeOrden(ordenId: string): Promise<FirmasImpresas | null> {
  const t = await token();
  if (!t) return null;
  try {
    const r = await fetch(`/api/ordenes/${encodeURIComponent(ordenId)}/firmas/`, { headers: { Authorization: `Bearer ${t}` } });
    const j = (await r.json()) as Respuesta<FirmasImpresas>;
    return j.ok ? j.datos : null;
  } catch {
    return null;
  }
}

/** El PDF que va adjunto, para revisarlo antes de enviar. Se abre en otra pestaña. */
export async function abrirPdfDeOrden(ordenId: string): Promise<string | null> {
  const t = await token();
  if (!t) return "La sesión expiró. Vuelve a ingresar.";
  // La pestaña se abre ANTES del fetch: después, el navegador la bloquea por no venir de un clic.
  const ventana = window.open("", "_blank");
  try {
    const r = await fetch(`/api/ordenes/${encodeURIComponent(ordenId)}/pdf/`, {
      headers: { Authorization: `Bearer ${t}` },
    });
    if (!r.ok) throw new Error(await r.text());
    const url = URL.createObjectURL(await r.blob());
    if (ventana) ventana.location.href = url;
    else window.location.href = url;
    return null;
  } catch (e) {
    ventana?.close();
    return e instanceof Error ? e.message : "No se pudo generar el PDF.";
  }
}


