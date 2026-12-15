"use client";

import { supabase } from "./supabase";
import { actualizar } from "./crud";
import { empresaActual } from "./sesion";
import { cuentasDeProveedores } from "./cuentas-de-proveedor";

/**
 * Cuentas por pagar: qué se le debe a cada proveedor y qué se paga esta semana.
 *
 * Es la planilla «Pago Proveedores» de Valar, con sus mismas reglas. La más
 * importante, la que decide todo lo demás: **sin factura registrada no se
 * paga**. Una OC emitida es plata comprometida y aparece en la lista, pero
 * bloqueada; lo que la desbloquea es que llegue la factura.
 *
 * El cálculo no vive acá sino en la vista `cuentas_por_pagar`
 * (`supabase/migraciones/0026_pago_a_proveedores.sql`): el vencimiento, el
 * estado y `apto_para_pago` salen de la base, para que la pantalla, un informe
 * o una consulta suelta digan siempre lo mismo.
 */

/* ── Parámetros ───────────────────────────────────────────────────────────── */

export type ParametrosPago = {
  plazoPagoDias: number;
  topeSemanal: number;
  diasAlertaVencimiento: number;
  diasMaximosSinFactura: number;
  /** 1 = lunes … 7 = domingo. En Valar, jueves. */
  diaPagoSemanal: number;
  /** Desde este total se ofrece pagar una factura en cuotas (0098). */
  umbralCuotas: number;
};

const PARAMETROS_POR_DEFECTO: ParametrosPago = {
  plazoPagoDias: 30,
  topeSemanal: 20_000_000,
  diasAlertaVencimiento: 7,
  diasMaximosSinFactura: 15,
  diaPagoSemanal: 4,
  umbralCuotas: 5_000_000,
};

export async function cargarParametrosPago(): Promise<ParametrosPago> {
  /* El filtro por empresa es obligatorio aunque el RLS ya recorte: el rol
     `soporte` ve TODAS las empresas, así que sin esto llegaría una fila por
     empresa y `maybeSingle()` se cae con "multiple rows returned". */
  const empresa = await empresaActual();

  let consulta = supabase.from("parametros_pago").select("*");
  if (empresa) consulta = consulta.eq("empresa_id", empresa);

  const { data, error } = await consulta.maybeSingle();

  if (error) throw new Error(error.message);
  if (!data) return PARAMETROS_POR_DEFECTO;

  return {
    plazoPagoDias: data.plazo_pago_dias,
    topeSemanal: data.tope_semanal,
    diasAlertaVencimiento: data.dias_alerta_vencimiento,
    diasMaximosSinFactura: data.dias_maximos_sin_factura,
    diaPagoSemanal: data.dia_pago_semanal,
    // Sin la migración 0098 la columna no existe: vale el de siempre.
    umbralCuotas: data.umbral_cuotas == null ? PARAMETROS_POR_DEFECTO.umbralCuotas : Number(data.umbral_cuotas),
  };
}

/** Guarda los parámetros de pago de la empresa (quien tiene «Cambiar parámetros»). */
export async function guardarParametrosPago(p: ParametrosPago) {
  const fila = {
    id: true,
    plazo_pago_dias: p.plazoPagoDias,
    tope_semanal: p.topeSemanal,
    dias_alerta_vencimiento: p.diasAlertaVencimiento,
    dias_maximos_sin_factura: p.diasMaximosSinFactura,
    dia_pago_semanal: p.diaPagoSemanal,
    umbral_cuotas: p.umbralCuotas,
  };
  const { data, error } = await supabase.from("parametros_pago").upsert(fila, { onConflict: "empresa_id,id" }).select("id");
  if (error) {
    throw new Error(/umbral_cuotas/.test(error.message) ? "Falta aplicar la migración 0098 en la base." : error.message);
  }
  // El RLS no avisa cuando no deja escribir: simplemente no cambia ninguna fila.
  if (!data?.length) throw new Error("Tu acceso no permite cambiar los parámetros.");
}

/* ── Una línea por pagar ──────────────────────────────────────────────────── */

/** El estado del documento, en el mismo orden con que se prioriza la semana. */
export type EstadoDocumento =
  | "vencido"
  | "por_vencer"
  | "pendiente"
  | "no_facturado"
  | "retenido"
  | "pagado"
  | "anulado";

export const nombreEstadoDocumento: Record<EstadoDocumento, string> = {
  vencido: "Vencido",
  por_vencer: "Por vencer",
  pendiente: "Pendiente",
  no_facturado: "Sin factura",
  retenido: "Retenido",
  pagado: "Pagado",
  anulado: "Anulado",
};

export type AlertaDocumental = "ok" | "falta_factura" | "factura_atrasada" | "pagado_sin_factura";

export const nombreAlerta: Record<AlertaDocumental, string> = {
  ok: "Documento completo",
  falta_factura: "Falta la factura",
  factura_atrasada: "Factura atrasada",
  pagado_sin_factura: "Pagado sin factura",
};

export type EstadoCuenta = "creada" | "nueva_cuenta" | "por_validar";

/* Sale del registro de Cuentas bancarias (ver `cuentas-de-proveedor.ts`). */
export const nombreEstadoCuenta: Record<EstadoCuenta, string> = {
  creada: "Cuenta confirmada",
  nueva_cuenta: "Sin cuenta registrada",
  por_validar: "Cuenta por confirmar",
};

export type CuentaPorPagar = {
  id: string;
  /** "factura" = documento del proveedor. "orden" = saldo de una OC sin facturar. "servicio" = Egresos → Servicios (0143). */
  origen: "factura" | "orden" | "servicio" | "oficina";
  compraId: string | null;
  /** El servicio, si la línea es uno: se paga entero, por su líquido, y solo por la nómina. */
  servicioId: string | null;
  /** "oficina": un egreso de Oficina Central (0146). Como un servicio: entero y solo por la nómina. */
  egresoOficinaId: string | null;
  ordenId: string | null;
  ordenNumero: string | null;
  contratoId: string;
  contrato: string;
  proveedorId: string | null;
  proveedor: string;
  rut: string | null;
  estadoCuenta: EstadoCuenta;
  banco: string | null;
  numeroCuenta: string | null;
  detalle: string;
  documento: string | null;
  fechaFactura: string | null;
  neto: number;
  iva: number;
  total: number;
  plazoDias: number;
  vencimiento: string | null;
  diasParaVencer: number | null;
  diasSinFacturar: number | null;
  estadoDocumento: EstadoDocumento;
  alertaDocumental: AlertaDocumental;
  aptoParaPago: boolean;
  fechaPagoProgramada: string | null;
  fechaPago: string | null;
  semanaPago: string | null;
  /** Lo ya transferido en cuotas (0097). */
  pagado: number;
  /** Lo que falta pagar: el total menos lo pagado. 0 si la factura está pagada. */
  saldo: number;
  /** Cuántas cuotas tiene el plan; 0 si se paga de una vez. */
  cuotas: number;
  /** La próxima cuota sin pagar: su monto y su número. */
  cuotaMonto: number | null;
  cuotaNumero: number | null;
  /**
   * De una OC al contado sin facturar (0144): lo que falta pagarle, con IVA.
   * Se paga por la nómina antes de la factura. Nulo si no es una OC al contado.
   */
  porAnticipar: number | null;
};

/**
 * Cuánto hay que transferir de esta línea cuando llega su semana de pago: la
 * próxima cuota si tiene plan, y si no, lo que falta de la factura.
 */
/**
 * Una orden emitida sin factura: cuándo el proveedor ya puede cobrar. Es la fecha
 * de emisión más los días de crédito (los mismos que usa el aviso diario, 0115).
 * Positivo = días de atraso; negativo = los que faltan. Nulo si no aplica.
 */
export function atrasoDeCobro(c: Pick<CuentaPorPagar, "origen" | "documento" | "diasSinFacturar" | "plazoDias">): number | null {
  if (c.origen !== "orden" || c.documento || c.diasSinFacturar == null) return null;
  return c.diasSinFacturar - c.plazoDias;
}

export const montoAPagar = (c: Pick<CuentaPorPagar, "cuotaMonto" | "saldo">) => c.cuotaMonto ?? c.saldo;

type FilaCuenta = {
  id: string;
  origen: "factura" | "orden" | "servicio" | "oficina";
  compra_id: string | null;
  /** Sin la 0146 no viene. */
  egreso_oficina_id?: string | null;
  /** Sin la 0143 no viene. */
  servicio_id?: string | null;
  orden_id: string | null;
  orden_numero: string | null;
  contrato_id: string;
  contrato: string;
  proveedor_id: string | null;
  proveedor: string;
  rut: string | null;
  estado_cuenta: EstadoCuenta;
  banco: string | null;
  numero_cuenta: string | null;
  detalle: string;
  documento: string | null;
  fecha_factura: string | null;
  neto: number;
  iva: number;
  total: number;
  plazo_dias: number;
  vencimiento: string | null;
  dias_para_vencer: number | null;
  dias_sin_facturar: number | null;
  estado_documento: EstadoDocumento;
  alerta_documental: AlertaDocumental;
  apto_para_pago: boolean;
  fecha_pago_programada: string | null;
  fecha_pago: string | null;
  semana_pago: string | null;
  pagado: number | null;
  saldo: number | null;
  cuotas: number | null;
  cuota_monto: number | null;
  cuota_numero: number | null;
  /** Sin la 0144 no viene. */
  por_anticipar?: number | null;
};

export async function cargarCuentasPorPagar(): Promise<CuentaPorPagar[]> {
  const [{ data, error }, registro] = await Promise.all([
    supabase
      .from("cuentas_por_pagar")
      .select("*")
      .order("vencimiento", { ascending: true, nullsFirst: false }),
    cuentasDeProveedores(),
  ]);

  if (error) throw new Error(error.message);

  /* La cuenta del proveedor sale del registro de Cuentas bancarias, no de la
     ficha (que ya no la guarda). Sin acceso al registro queda lo de la vista. */
  const cuentaDe = (f: FilaCuenta): Pick<CuentaPorPagar, "estadoCuenta" | "banco" | "numeroCuenta"> => {
    if (!registro || !f.proveedor_id) return { estadoCuenta: f.estado_cuenta, banco: f.banco, numeroCuenta: f.numero_cuenta };
    const c = registro.get(f.proveedor_id);
    if (!c) return { estadoCuenta: "nueva_cuenta", banco: null, numeroCuenta: null };
    return { estadoCuenta: c.estado === "confirmada" ? "creada" : "por_validar", banco: c.nombreBanco, numeroCuenta: c.numero };
  };

  return ((data ?? []) as FilaCuenta[]).map((f) => ({
    id: f.id,
    origen: f.origen,
    compraId: f.compra_id,
    servicioId: f.servicio_id ?? null,
    egresoOficinaId: f.egreso_oficina_id ?? null,
    ordenId: f.orden_id,
    ordenNumero: f.orden_numero,
    contratoId: f.contrato_id,
    contrato: f.contrato,
    proveedorId: f.proveedor_id,
    proveedor: f.proveedor,
    rut: f.rut,
    ...cuentaDe(f),
    detalle: f.detalle,
    documento: f.documento,
    fechaFactura: f.fecha_factura,
    neto: f.neto,
    iva: f.iva,
    total: f.total,
    plazoDias: f.plazo_dias,
    vencimiento: f.vencimiento,
    diasParaVencer: f.dias_para_vencer,
    diasSinFacturar: f.dias_sin_facturar,
    estadoDocumento: f.estado_documento,
    alertaDocumental: f.alerta_documental,
    aptoParaPago: f.apto_para_pago,
    fechaPagoProgramada: f.fecha_pago_programada,
    fechaPago: f.fecha_pago,
    semanaPago: f.semana_pago,
    pagado: Number(f.pagado ?? 0),
    // Sin la migración 0097 la vista no trae el saldo: vale el total, como antes.
    saldo: f.saldo == null ? (f.estado_documento === "pagado" ? 0 : Number(f.total)) : Number(f.saldo),
    cuotas: Number(f.cuotas ?? 0),
    cuotaMonto: f.cuota_monto == null ? null : Number(f.cuota_monto),
    cuotaNumero: f.cuota_numero == null ? null : Number(f.cuota_numero),
    porAnticipar: f.por_anticipar == null ? null : Number(f.por_anticipar),
  }));
}

/* ── Lo mismo, por proveedor ──────────────────────────────────────────────── */

export type ProveedorPorPagar = {
  clave: string;
  proveedorId: string | null;
  proveedor: string;
  rut: string | null;
  estadoCuenta: EstadoCuenta;
  banco: string | null;
  numeroCuenta: string | null;
  lineas: number;
  pendienteTotal: number;
  /** Con factura registrada: es lo único que se puede transferir. */
  exigible: number;
  /** Sin factura: plata comprometida que todavía no se puede pagar. */
  bloqueado: number;
  vencido: number;
  porVencer: number;
  retenido: number;
  programado: number;
  vencePrimero: string | null;
};

export async function cargarFlujoDePagos(): Promise<ProveedorPorPagar[]> {
  const [{ data, error }, registro] = await Promise.all([
    supabase
      .from("flujo_de_pagos")
      .select("*")
      .order("pendiente_total", { ascending: false }),
    cuentasDeProveedores(),
  ]);

  if (error) throw new Error(error.message);
  // La cuenta, del registro de Cuentas bancarias (como en cargarCuentasPorPagar).
  const cuentaDe = (f: { proveedor_id: string | null; estado_cuenta: EstadoCuenta; banco: string | null; numero_cuenta: string | null }) => {
    if (!registro || !f.proveedor_id) return { estadoCuenta: f.estado_cuenta, banco: f.banco, numeroCuenta: f.numero_cuenta };
    const c = registro.get(f.proveedor_id);
    if (!c) return { estadoCuenta: "nueva_cuenta" as EstadoCuenta, banco: null, numeroCuenta: null };
    return { estadoCuenta: (c.estado === "confirmada" ? "creada" : "por_validar") as EstadoCuenta, banco: c.nombreBanco, numeroCuenta: c.numero };
  };

  return (data ?? []).map((f) => ({
    clave: f.clave,
    proveedorId: f.proveedor_id,
    proveedor: f.proveedor,
    rut: f.rut,
    ...cuentaDe(f),
    lineas: f.lineas,
    pendienteTotal: f.pendiente_total,
    exigible: f.exigible,
    bloqueado: f.bloqueado,
    vencido: f.vencido,
    porVencer: f.por_vencer,
    retenido: f.retenido,
    programado: f.programado,
    vencePrimero: f.vence_primero,
  }));
}

/* ── Lo que se puede hacer con una línea ──────────────────────────────────── */

/**
 * Registrar la factura contra una compra ya cargada. Es lo que desbloquea el
 * pago: mientras el número no esté, la línea no es pagable.
 */
export async function registrarFactura(
  compraId: string,
  datos: { documento: string; fechaFactura: string; vencimiento: string | null },
) {
  await actualizar("compras", compraId, {
    documento: datos.documento.trim(),
    fecha_factura: datos.fechaFactura,
    fecha_vencimiento: datos.vencimiento,
  });
}

/* La factura que llega contra una OC ya no se registra acá: se registra por
   líneas en el ciclo de la orden (lib/ciclo-oc.ts, migración 0051), porque
   puede cubrir solo una parte y una orden puede tener varias. */

/** "CO-MISC-2026-09", y con sufijo si el mes ya tiene una. */
export async function siguienteIdDeCompra(contratoId: string, periodo: string) {
  const base = `CO-${contratoId.replace(/^C-/, "")}-${periodo.slice(0, 7)}`;
  const { data, error } = await supabase.from("compras").select("id").like("id", `${base}%`);
  if (error) throw new Error(error.message);

  const usados = new Set((data ?? []).map((c) => c.id));
  if (!usados.has(base)) return base;

  let n = 2;
  while (usados.has(`${base}-${n}`)) n += 1;
  return `${base}-${n}`;
}

/** Agendar (o sacar de) una fecha de pago semanal. */
export async function programarPago(compraId: string, fecha: string | null) {
  await actualizar("compras", compraId, { fecha_pago_programada: fecha });
}

/** Dar por transferida una factura. */
export async function marcarPagada(compraId: string, fecha: string) {
  await actualizar("compras", compraId, { estado_pago: "pagada", fecha_pago: fecha });
}

/** Corregir el día en que de verdad se transfirió una factura ya dada por pagada. */
export async function cambiarFechaDePago(compraId: string, fecha: string) {
  await actualizar("compras", compraId, { fecha_pago: fecha });
}

/* ── Pago en cuotas (0097) ────────────────────────────────────────────────── */

export type Cuota = {
  id: string;
  numero: number;
  monto: number;
  fechaProgramada: string | null;
  fechaPago: string | null;
  referencia: string;
  observaciones: string;
};

export async function cargarCuotas(compraId: string): Promise<Cuota[]> {
  const { data, error } = await supabase
    .from("pagos_factura")
    .select("id, numero, monto, fecha_programada, fecha_pago, referencia, observaciones")
    .eq("compra_id", compraId)
    .order("numero");
  if (error) {
    throw new Error(/pagos_factura/.test(error.message) && /exist|schema cache/i.test(error.message) ? "Falta aplicar la migración 0097 en la base." : error.message);
  }
  return (data ?? []).map((f) => ({
    id: f.id as string,
    numero: Number(f.numero),
    monto: Number(f.monto),
    fechaProgramada: (f.fecha_programada as string | null) ?? null,
    fechaPago: (f.fecha_pago as string | null) ?? null,
    referencia: (f.referencia as string | null) ?? "",
    observaciones: (f.observaciones as string | null) ?? "",
  }));
}

/** Agrega cuotas al plan de una factura. Ya hechas (con fecha de pago) sirven para anotar lo que se pagó antes. */
export async function agregarCuotas(
  compraId: string,
  cuotas: { numero: number; monto: number; fechaProgramada: string | null; fechaPago?: string | null; referencia?: string }[],
) {
  const { error } = await supabase.from("pagos_factura").insert(
    cuotas.map((c) => ({
      compra_id: compraId,
      numero: c.numero,
      monto: c.monto,
      fecha_programada: c.fechaProgramada,
      fecha_pago: c.fechaPago ?? null,
      referencia: c.referencia?.trim() || null,
    })),
  );
  if (error) throw new Error(error.message);
}

export async function cambiarCuota(
  id: string,
  datos: Partial<{ monto: number; fechaProgramada: string | null; fechaPago: string | null; referencia: string; observaciones: string }>,
) {
  const fila: Record<string, unknown> = {};
  if (datos.monto !== undefined) fila.monto = datos.monto;
  if (datos.fechaProgramada !== undefined) fila.fecha_programada = datos.fechaProgramada;
  if (datos.fechaPago !== undefined) fila.fecha_pago = datos.fechaPago;
  if (datos.referencia !== undefined) fila.referencia = datos.referencia.trim() || null;
  if (datos.observaciones !== undefined) fila.observaciones = datos.observaciones.trim() || null;
  const { error } = await supabase.from("pagos_factura").update(fila).eq("id", id);
  if (error) throw new Error(error.message);
}

export async function quitarCuota(id: string) {
  const { error } = await supabase.from("pagos_factura").delete().eq("id", id);
  if (error) throw new Error(error.message);
}

/** Da por transferida la próxima cuota sin pagar de la factura (la de fecha más cercana). */
export async function pagarProximaCuota(compraId: string, fecha: string, referencia?: string) {
  const cuotas = await cargarCuotas(compraId);
  const proxima = cuotas
    .filter((c) => !c.fechaPago)
    .sort((a, b) => (a.fechaProgramada ?? "9999").localeCompare(b.fechaProgramada ?? "9999") || a.numero - b.numero)[0];
  if (!proxima) throw new Error("No quedan cuotas por pagar en esa factura.");
  await cambiarCuota(proxima.id, { fechaPago: fecha, ...(referencia ? { referencia } : {}) });
}

/** Retener o soltar: la factura existe, pero hay una razón para no pagarla. */
export async function cambiarEstadoPago(
  compraId: string,
  estado: "pendiente" | "pagada" | "retenida" | "anulada",
) {
  await actualizar("compras", compraId, {
    estado_pago: estado,
    ...(estado === "pendiente" ? { fecha_pago: null } : {}),
  });
}

/* ── Las semanas de pago ──────────────────────────────────────────────────── */

/**
 * Las próximas fechas de pago, en el día de la semana que Valar transfiere.
 *
 * Se calculan y no se guardan: una lista de fechas escrita a mano se queda
 * atrás sola, y en la planilla eso significaba cambiar un parámetro cada lunes.
 */
export function proximasFechasDePago(diaSemana: number, cuantas = 6, desde = new Date()) {
  const hoy = new Date(desde.getFullYear(), desde.getMonth(), desde.getDate());
  // getDay() da 0 para domingo; el parámetro usa 1 = lunes … 7 = domingo.
  const actual = hoy.getDay() === 0 ? 7 : hoy.getDay();
  const faltan = (diaSemana - actual + 7) % 7;

  return Array.from({ length: cuantas }, (_, i) => {
    const f = new Date(hoy);
    f.setDate(hoy.getDate() + faltan + i * 7);
    return iso(f);
  });
}

function iso(f: Date) {
  return `${f.getFullYear()}-${String(f.getMonth() + 1).padStart(2, "0")}-${String(
    f.getDate(),
  ).padStart(2, "0")}`;
}

/**
 * La nómina para el banco: una línea por proveedor con lo que se le transfiere.
 *
 * El formato es el de la planilla «Cuentas Proveedores», que es el que el banco
 * acepta: el RUT viene partido en número y dígito verificador.
 */
export type LineaNomina = {
  rut: string;
  dv: string;
  beneficiario: string;
  banco: string;
  numeroCuenta: string;
  monto: number;
  descripcion: string;
  listo: boolean;
};

export function armarNomina(lineas: CuentaPorPagar[]): LineaNomina[] {
  const porProveedor = new Map<string, CuentaPorPagar[]>();
  for (const l of lineas) {
    const clave = l.proveedorId ?? l.proveedor;
    porProveedor.set(clave, [...(porProveedor.get(clave) ?? []), l]);
  }

  return [...porProveedor.values()].map((grupo) => {
    const primera = grupo[0];
    const [rut, dv] = partirRut(primera.rut);
    return {
      rut,
      dv,
      beneficiario: primera.proveedor,
      banco: primera.banco ?? "",
      numeroCuenta: primera.numeroCuenta ?? "",
      /* Lo que se transfiere esta semana: la cuota que toca o lo que falta de la
         factura. Antes sumaba el total, y una factura en cuotas (o con un abono)
         salía en la nómina del banco por el monto completo. */
      monto: grupo.reduce((t, l) => t + montoAPagar(l), 0),
      // Lo que el proveedor va a leer en su cartola para reconocer el abono.
      descripcion: grupo
        .map((l) => l.documento ?? l.ordenNumero ?? "")
        .filter(Boolean)
        .join(", "),
      listo:
        primera.estadoCuenta === "creada" &&
        Boolean(primera.numeroCuenta) &&
        Boolean(primera.rut),
    };
  });
}

/** "76.175.835-7" → ["76175835", "7"]. Sin RUT devuelve dos vacíos. */
export function partirRut(rut: string | null): [string, string] {
  if (!rut) return ["", ""];
  const limpio = rut.replace(/[^0-9kK]/g, "").toUpperCase();
  if (limpio.length < 2) return [limpio, ""];
  return [limpio.slice(0, -1), limpio.slice(-1)];
}
