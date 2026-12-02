import "server-only";

import type Anthropic from "@anthropic-ai/sdk";
import type { SupabaseClient } from "@supabase/supabase-js";

/**
 * Lo que el asistente puede consultar. Todo es LECTURA y va con el token de la
 * persona: pasa por las mismas políticas RLS que la pantalla, así que nunca ve
 * más de lo que ella ve. No hay herramienta que escriba.
 *
 * Cada herramienta devuelve poco y ya resumido: lo que el modelo lee se paga
 * en tokens, y vuelve a pagarse en cada vuelta de la conversación.
 */

type Entrada = Record<string, unknown>;
type Herramienta = {
  definicion: Anthropic.Beta.BetaTool;
  ejecutar: (sb: SupabaseClient, e: Entrada) => Promise<unknown>;
};

const fecha = (v: unknown) => (typeof v === "string" && /^\d{4}-\d{2}-\d{2}$/.test(v) ? v : undefined);
const texto = (v: unknown, max = 80) => (typeof v === "string" && v.trim() ? v.trim().slice(0, max) : undefined);
/** Para `ilike` sin que el texto meta comodines ni rompa el filtro de PostgREST. */
const patron = (v: string) => `%${v.replace(/[%_*,()"\\]/g, " ")}%`;

function sumarPor<T>(filas: T[], clave: (f: T) => string, monto: (f: T) => number) {
  const m = new Map<string, number>();
  for (const f of filas) m.set(clave(f), (m.get(clave(f)) ?? 0) + monto(f));
  return [...m.entries()].sort((a, b) => b[1] - a[1]).map(([k, v]) => ({ clave: k, monto: v }));
}

type FilaProyeccion = {
  tipo: string; estado: string; atrasado: boolean; fecha: string | null; fecha_estimada: boolean;
  monto: number; orden_numero: string | null; fecha_emision: string | null; documento: string | null;
  cuota: number | null; proveedor: string | null; rut: string | null; contrato_id: string; contrato: string;
  plazo_dias: number | null; anexo_id: string | null; centro_costo: string | null;
};

const sumarDias = (iso: string, n: number) => {
  const d = new Date(`${iso}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
};
/** Valar paga los jueves: cada pago cae en el primer jueves igual o posterior a su fecha. */
const juevesDePago = (iso: string) => sumarDias(iso, (4 - new Date(`${iso}T12:00:00Z`).getUTCDay() + 7) % 7);

const proyeccion: Herramienta = {
  definicion: {
    name: "proyeccion_de_pagos",
    description:
      "Cuánto se paga a proveedores en un período, a partir de las órdenes de compra. Junta facturas de OC (en su vencimiento), " +
      "cuotas (en su fecha programada) y el saldo de cada OC que todavía no tiene factura, con IVA, en una fecha ESTIMADA " +
      "(emisión + días de crédito del proveedor; el plazo real corre desde la factura), y los PAGOS MENSUALES fijos " +
      "(arriendos, servicios; tipo 'mensual', fecha estimada). Devuelve totales por tipo, por jueves de pago (Valar paga " +
      "los jueves), por centro de costo con sus 2 proveedores más altos y «otros», y el detalle. El centro de costo es el " +
      "anexo cuando hay uno (Carpas es un anexo de Misceláneos y va aparte) o el contrato. 'atrasado' = vencía antes del " +
      "período y sigue sin pagar. El filtro por emisión de OC no afecta a los pagos mensuales.",
    input_schema: {
      type: "object",
      properties: {
        desde: { type: "string", description: "Primer día del período de pago, AAAA-MM-DD." },
        hasta: { type: "string", description: "Último día del período de pago, AAAA-MM-DD." },
        emision_desde: { type: "string", description: "Solo OC emitidas desde esta fecha (AAAA-MM-DD). Opcional." },
        emision_hasta: { type: "string", description: "Solo OC emitidas hasta esta fecha (AAAA-MM-DD). Opcional." },
        incluir_sin_orden: { type: "boolean", description: "Sumar también compras directas sin OC. Por defecto no." },
        incluir_mensuales: { type: "boolean", description: "Sumar los pagos mensuales fijos. Por defecto sí." },
      },
      required: ["desde", "hasta"],
    },
  },
  async ejecutar(sb, e) {
    const desde = fecha(e.desde), hasta = fecha(e.hasta);
    if (!desde || !hasta) return { error: "desde y hasta deben ser fechas AAAA-MM-DD." };
    const { data, error } = await sb.rpc("proyeccion_de_pagos", {
      p_desde: desde,
      p_hasta: hasta,
      p_emision_desde: fecha(e.emision_desde) ?? null,
      p_emision_hasta: fecha(e.emision_hasta) ?? null,
      p_incluir_sin_orden: e.incluir_sin_orden === true,
      p_incluir_mensuales: e.incluir_mensuales !== false,
    });
    if (error) return { error: error.message };
    const filas = (data ?? []) as FilaProyeccion[];
    const enPeriodo = filas.filter((f) => !f.atrasado);
    const porPagar = enPeriodo.filter((f) => f.estado !== "pagado");
    const atrasado = filas.filter((f) => f.atrasado);
    const total = (a: FilaProyeccion[]) => a.reduce((s, f) => s + Number(f.monto), 0);
    const centro = (f: FilaProyeccion) => f.centro_costo ?? f.contrato;
    // Por centro de costo: los 2 proveedores más altos y el resto como «otros».
    const porCentro = sumarPor(porPagar, centro, (f) => Number(f.monto)).map(({ clave, monto }) => {
      const provs = sumarPor(porPagar.filter((f) => centro(f) === clave), (f) => f.proveedor ?? "sin proveedor", (f) => Number(f.monto));
      const otros = provs.slice(2);
      return {
        centro_costo: clave,
        total: monto,
        atrasado: total(atrasado.filter((f) => centro(f) === clave)),
        principales: provs.slice(0, 2),
        otros: { proveedores: otros.length, monto: otros.reduce((s, p) => s + p.monto, 0) },
      };
    });
    return {
      periodo: { desde, hasta, emision_desde: e.emision_desde ?? null, emision_hasta: e.emision_hasta ?? null },
      totales: {
        vence_en_el_periodo_por_pagar: total(porPagar),
        ya_pagado_en_el_periodo: total(enPeriodo.filter((f) => f.estado === "pagado")),
        de_eso_estimado_sin_factura: total(porPagar.filter((f) => f.fecha_estimada)),
        de_eso_pagos_mensuales: total(porPagar.filter((f) => f.tipo === "mensual")),
        atrasado_de_antes_sin_pagar: total(atrasado),
      },
      por_tipo_y_estado: sumarPor(enPeriodo, (f) => `${f.tipo} · ${f.estado}`, (f) => Number(f.monto)),
      por_jueves_de_pago: sumarPor(porPagar.filter((f) => f.fecha), (f) => juevesDePago(f.fecha as string), (f) => Number(f.monto))
        .sort((a, b) => a.clave.localeCompare(b.clave)),
      por_centro_de_costo: porCentro,
      por_proveedor_por_pagar: sumarPor(porPagar, (f) => f.proveedor ?? "sin proveedor", (f) => Number(f.monto)).slice(0, 40),
      columnas_detalle: ["tipo", "estado", "atrasado", "fecha", "estimada", "monto", "oc", "emision", "documento_o_concepto", "cuota", "proveedor", "centro_costo", "plazo_dias"],
      detalle: filas.slice(0, 250).map((f) => [
        f.tipo, f.estado, f.atrasado, f.fecha, f.fecha_estimada, Number(f.monto), f.orden_numero, f.fecha_emision,
        f.documento, f.cuota, f.proveedor, centro(f), f.plazo_dias,
      ]),
      filas: filas.length,
      detalle_recortado: filas.length > 250,
    };
  },
};

const ordenes: Herramienta = {
  definicion: {
    name: "buscar_ordenes_de_compra",
    description:
      "Lista órdenes de compra con su avance: neto vigente, total con IVA, recibido, facturado, pagado. " +
      "Filtra por texto (número u proveedor), contrato, estado y fecha de emisión. Máximo 60 por consulta, las más recientes primero.",
    input_schema: {
      type: "object",
      properties: {
        texto: { type: "string", description: "Parte del número de OC o del nombre del proveedor." },
        contrato_id: { type: "string" },
        estado: { type: "string", enum: ["borrador", "emitida", "parcial", "recibida", "cerrada", "anulada"] },
        emision_desde: { type: "string", description: "AAAA-MM-DD" },
        emision_hasta: { type: "string", description: "AAAA-MM-DD" },
      },
    },
  },
  async ejecutar(sb, e) {
    let q = sb
      .from("ordenes_proveedor_resumen")
      .select("numero, contrato_id, proveedor, fecha_emision, estado, condiciones_pago, neto, total, recibido, facturado, pagado, facturas")
      .order("fecha_emision", { ascending: false })
      .limit(60);
    const t = texto(e.texto);
    if (t) q = q.or(`numero.ilike."${patron(t)}",proveedor.ilike."${patron(t)}"`);
    const c = texto(e.contrato_id, 40);
    if (c) q = q.eq("contrato_id", c);
    const s = texto(e.estado, 20);
    if (s) q = q.eq("estado", s);
    const d = fecha(e.emision_desde), h = fecha(e.emision_hasta);
    if (d) q = q.gte("fecha_emision", d);
    if (h) q = q.lte("fecha_emision", h);
    const { data, error } = await q;
    return error ? { error: error.message } : { ordenes: data, cantidad: data?.length ?? 0 };
  },
};

const cuentas: Herramienta = {
  definicion: {
    name: "cuentas_por_pagar",
    description:
      "Las líneas de la pantalla Pagos: facturas (de OC o directas) y saldos de OC sin facturar, con vencimiento, saldo y estado " +
      "(no_facturado, pendiente, por_vencer, vencido, retenido, pagado). Filtra por proveedor, estado y rango de vencimiento. Máximo 100.",
    input_schema: {
      type: "object",
      properties: {
        proveedor: { type: "string" },
        estado_documento: { type: "string", enum: ["no_facturado", "pendiente", "por_vencer", "vencido", "retenido", "pagado"] },
        vence_desde: { type: "string", description: "AAAA-MM-DD" },
        vence_hasta: { type: "string", description: "AAAA-MM-DD" },
      },
    },
  },
  async ejecutar(sb, e) {
    let q = sb
      .from("cuentas_por_pagar")
      .select("origen, orden_numero, contrato_id, proveedor, documento, fecha_factura, periodo, total, saldo, plazo_dias, vencimiento, estado_documento, fecha_pago_programada, fecha_pago, cuotas, cuota_monto")
      .order("vencimiento", { ascending: true, nullsFirst: false })
      .limit(100);
    const p = texto(e.proveedor);
    if (p) q = q.ilike("proveedor", patron(p));
    const s = texto(e.estado_documento, 20);
    if (s) q = q.eq("estado_documento", s);
    const d = fecha(e.vence_desde), h = fecha(e.vence_hasta);
    if (d) q = q.gte("vencimiento", d);
    if (h) q = q.lte("vencimiento", h);
    const { data, error } = await q;
    return error ? { error: error.message } : { lineas: data, cantidad: data?.length ?? 0 };
  },
};

const deuda: Herramienta = {
  definicion: {
    name: "deuda_por_proveedor",
    description:
      "Cuánto se le debe hoy a cada proveedor (hoja «Flujo de Pagos»): pendiente total, exigible, vencido, por vencer, " +
      "retenido, bloqueado por falta de factura y programado. Ordenado de mayor a menor deuda, máximo 50.",
    input_schema: { type: "object", properties: { proveedor: { type: "string" } } },
  },
  async ejecutar(sb, e) {
    let q = sb
      .from("flujo_de_pagos")
      .select("proveedor, rut, lineas, pendiente_total, exigible, vencido, por_vencer, retenido, bloqueado, programado, vence_primero")
      .order("pendiente_total", { ascending: false })
      .limit(50);
    const p = texto(e.proveedor);
    if (p) q = q.ilike("proveedor", patron(p));
    const { data, error } = await q;
    return error ? { error: error.message } : { proveedores: data };
  },
};

const contratos: Herramienta = {
  definicion: {
    name: "listar_contratos",
    description: "Los contratos de la empresa (código, nombre, cliente, estado). Sirve para traducir un nombre a su código.",
    input_schema: { type: "object", properties: {} },
  },
  async ejecutar(sb) {
    const { data, error } = await sb.from("contratos").select("id, nombre, cliente, estado").order("id").limit(200);
    return error ? { error: error.message } : { contratos: data };
  },
};

const TODAS = [proyeccion, ordenes, cuentas, deuda, contratos];

/** Orden fijo: cambiarlo invalida la caché de prompt. */
export const DEFINICIONES: Anthropic.Beta.BetaTool[] = TODAS.map((h) => h.definicion);

export async function ejecutarHerramienta(sb: SupabaseClient, nombre: string, entrada: unknown) {
  const h = TODAS.find((x) => x.definicion.name === nombre);
  if (!h) return { error: `No existe la herramienta ${nombre}.` };
  const e = entrada && typeof entrada === "object" ? (entrada as Entrada) : {};
  try {
    return await h.ejecutar(sb, e);
  } catch (err) {
    return { error: err instanceof Error ? err.message : "La consulta falló." };
  }
}
