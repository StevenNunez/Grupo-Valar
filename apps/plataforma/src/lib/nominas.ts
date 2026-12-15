"use client";

import { supabase } from "./supabase";
import { actualizar, crear, crearConId, eliminar } from "./crud";
import { montoAPagar, type CuentaPorPagar } from "./pagos";
import type { TipoCuentaBch } from "./nomina-bch";

/**
 * Nóminas de pago del Banco de Chile, las cuentas a las que se transfiere y
 * los fondos por rendir (0137). El RLS decide quién ve (pagos.ver), quién arma
 * (pagos.programar), quién marca pagado (pagos.marcar) y quién confirma
 * cuentas (pagos.cuentas). El TXT lo escribe el servidor.
 */

const rpc = async (fn: string, args: Record<string, unknown>) => {
  const { error } = await supabase.rpc(fn, args);
  if (error) throw new Error(error.message);
};

/* ── Cuentas bancarias ────────────────────────────────────────────────────── */

export type EstadoCuentaBancaria = "por_confirmar" | "confirmada" | "rechazada" | "reemplazada";

export type CuentaBancariaFila = {
  id: string;
  proveedorId: string | null;
  proveedor: string | null;
  titularRut: string;
  titularNombre: string;
  banco: string;
  tipoCuenta: TipoCuentaBch;
  numero: string;
  estado: EstadoCuentaBancaria;
  origen: string | null;
  confirmadaEn: string | null;
  confirmadaPor: string | null;
  motivo: string | null;
  /** A dónde se avisa el pago, anotado en la cuenta (0145). */
  correo: string | null;
  /** El de la ficha del proveedor (de pago o general), si la cuenta no tiene uno. */
  correoFicha: string | null;
  alertas: {
    otrosTitulares: string[];
    otrosProveedores: string[];
    cuentaAnterior: string | null;
    titularDistinto: boolean;
    nominasPagadas: number;
  };
};

export async function cargarCuentasBancarias(): Promise<CuentaBancariaFila[]> {
  const [{ data, error }, { data: alertas, error: e2 }] = await Promise.all([
    supabase
      .from("cuentas_bancarias")
      .select("id, proveedor_id, titular_rut, titular_nombre, banco, tipo_cuenta, numero, estado, origen, confirmada_en, confirmada_por, motivo, correo, proveedor:proveedores(razon_social, correo, correo_pago)")
      .order("titular_nombre"),
    supabase.from("cuentas_bancarias_alertas").select("*"),
  ]);
  if (error) throw new Error(error.message);
  if (e2) throw new Error(e2.message);

  // Quién confirmó: el nombre, no el id.
  const ids = [...new Set((data ?? []).map((c) => c.confirmada_por).filter(Boolean))] as string[];
  const nombres = new Map<string, string>();
  if (ids.length) {
    const { data: perfiles } = await supabase.from("perfiles").select("id, nombre").in("id", ids);
    for (const p of perfiles ?? []) nombres.set(p.id, p.nombre);
  }
  const porId = new Map((alertas ?? []).map((a) => [a.id as string, a]));

  return (data ?? []).map((c) => {
    const a = porId.get(c.id);
    const prov = (Array.isArray(c.proveedor) ? c.proveedor[0] : c.proveedor) as { razon_social: string; correo: string | null; correo_pago: string | null } | null;
    return {
      id: c.id,
      proveedorId: c.proveedor_id,
      proveedor: prov?.razon_social ?? null,
      titularRut: c.titular_rut,
      titularNombre: c.titular_nombre,
      banco: c.banco,
      tipoCuenta: c.tipo_cuenta,
      numero: c.numero,
      estado: c.estado,
      origen: c.origen,
      confirmadaEn: c.confirmada_en,
      confirmadaPor: c.confirmada_por ? (nombres.get(c.confirmada_por) ?? "—") : null,
      motivo: c.motivo,
      correo: (c.correo as string | null)?.trim() || null,
      correoFicha: prov?.correo_pago?.trim() || prov?.correo?.trim() || null,
      alertas: {
        otrosTitulares: (a?.otros_titulares as string[] | null) ?? [],
        otrosProveedores: (a?.otros_proveedores as string[] | null) ?? [],
        cuentaAnterior: (a?.cuenta_anterior as string | null) ?? null,
        titularDistinto: Boolean(a?.titular_distinto),
        nominasPagadas: Number(a?.nominas_pagadas ?? 0),
      },
    };
  });
}

export async function crearCuentaBancaria(c: {
  proveedorId: string | null;
  titularRut: string;
  titularNombre: string;
  banco: string;
  tipoCuenta: TipoCuentaBch;
  numero: string;
  origen: string;
  correo?: string;
}) {
  return crearConId("cuentas_bancarias", {
    correo: c.correo?.trim() || null,
    proveedor_id: c.proveedorId,
    titular_rut: c.titularRut,
    titular_nombre: c.titularNombre,
    banco: c.banco,
    tipo_cuenta: c.tipoCuenta,
    numero: c.numero,
    origen: c.origen || null,
  });
}

/** El correo del aviso de pago se puede anotar o cambiar aunque la cuenta ya esté confirmada: no mueve plata. */
export async function cambiarCorreoDeCuenta(id: string, correo: string) {
  const limpio = correo.trim().toLowerCase();
  if (limpio && !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(limpio)) throw new Error("El correo no es válido.");
  const { error } = await supabase.from("cuentas_bancarias").update({ correo: limpio || null }).eq("id", id);
  if (error) throw new Error(error.message);
}

/**
 * Los datos bancarios que trae la ficha del proveedor (Abastecimiento). Son
 * texto libre, sin confirmar: sirven para PRE-LLENAR la cuenta de la nómina,
 * no para pagar directo.
 */
export async function fichaBancariaDeProveedor(proveedorId: string) {
  const { data, error } = await supabase
    .from("proveedores")
    .select("razon_social, rut, banco, tipo_cuenta, numero_cuenta")
    .eq("id", proveedorId)
    .maybeSingle();
  if (error) throw new Error(error.message);
  return data as { razon_social: string | null; rut: string | null; banco: string | null; tipo_cuenta: string | null; numero_cuenta: string | null } | null;
}

export const corregirNombreTitular = (id: string, nombre: string) =>
  actualizar("cuentas_bancarias", id, { titular_nombre: nombre });
export const eliminarCuentaBancaria = (id: string) => eliminar("cuentas_bancarias", id);
export const confirmarCuentaBancaria = (id: string, reemplaza = true) =>
  rpc("confirmar_cuenta_bancaria", { p_id: id, p_reemplaza: reemplaza });
export const rechazarCuentaBancaria = (id: string, motivo: string) =>
  rpc("rechazar_cuenta_bancaria", { p_id: id, p_motivo: motivo });

/* ── Convenio con el banco ────────────────────────────────────────────────── */

export type ConfigBch = {
  convenio: string;
  correoAviso: string | null;
  glosa: string;
  tope: number;
  esPrueba: boolean;
};

export async function cargarConfigBch(): Promise<ConfigBch | null> {
  const { data, error } = await supabase
    .from("config_nomina_bch")
    .select("convenio, correo_aviso, glosa, tope_transferencia, es_prueba")
    .maybeSingle();
  if (error) throw new Error(error.message);
  if (!data) return null;
  return {
    convenio: data.convenio,
    correoAviso: data.correo_aviso,
    glosa: data.glosa,
    tope: Number(data.tope_transferencia),
    esPrueba: data.es_prueba,
  };
}

export async function guardarConfigBch(c: Omit<ConfigBch, "esPrueba">) {
  const { data: empresa } = await supabase.rpc("empresa_actual");
  const { error } = await supabase.from("config_nomina_bch").upsert({
    empresa_id: empresa,
    convenio: c.convenio.trim(),
    correo_aviso: c.correoAviso?.trim() || null,
    glosa: c.glosa.trim(),
    tope_transferencia: c.tope,
  });
  if (error) throw new Error(error.message);
}

/* ── Nóminas ──────────────────────────────────────────────────────────────── */

export type EstadoNomina = "borrador" | "generada" | "pagada" | "anulada";

export type Nomina = {
  id: string;
  nombre: string;
  fechaPago: string;
  estado: EstadoNomina;
  total: number | null;
  transferencias: number | null;
  archivoNombre: string | null;
  generadaEn: string | null;
  pagadaEn: string | null;
  referencia: string | null;
  motivoAnulacion: string | null;
  observaciones: string | null;
};

const COLUMNAS_NOMINA =
  "id, nombre, fecha_pago, estado, total, transferencias, archivo_nombre, generada_en, pagada_en, referencia, motivo_anulacion, observaciones";

type FilaNomina = {
  id: string; nombre: string; fecha_pago: string; estado: EstadoNomina; total: number | null; transferencias: number | null;
  archivo_nombre: string | null; generada_en: string | null; pagada_en: string | null; referencia: string | null;
  motivo_anulacion: string | null; observaciones: string | null;
};

const deFila = (n: FilaNomina): Nomina => ({
  id: n.id,
  nombre: n.nombre,
  fechaPago: n.fecha_pago,
  estado: n.estado,
  total: n.total,
  transferencias: n.transferencias,
  archivoNombre: n.archivo_nombre,
  generadaEn: n.generada_en,
  pagadaEn: n.pagada_en,
  referencia: n.referencia,
  motivoAnulacion: n.motivo_anulacion,
  observaciones: n.observaciones,
});

/** Las más recientes primero; las anuladas viejas no hacen falta. */
export async function cargarNominas(limite = 40): Promise<Nomina[]> {
  const { data, error } = await supabase
    .from("nominas_pago")
    .select(COLUMNAS_NOMINA)
    .order("fecha_pago", { ascending: false })
    .order("id", { ascending: false })
    .limit(limite);
  if (error) throw new Error(error.message);
  return ((data ?? []) as FilaNomina[]).map(deFila);
}

export async function crearNomina(nombre: string, fechaPago: string): Promise<string> {
  return crearConId("nominas_pago", { nombre, fecha_pago: fechaPago });
}

export const actualizarNomina = (id: string, c: { nombre: string; fechaPago: string }) =>
  actualizar("nominas_pago", id, { nombre: c.nombre, fecha_pago: c.fechaPago });
export const eliminarNomina = (id: string) => eliminar("nominas_pago", id);
export const reabrirNomina = (id: string) => rpc("reabrir_nomina", { p_id: id });
export const anularNomina = (id: string, motivo: string) => rpc("anular_nomina", { p_id: id, p_motivo: motivo });
export const marcarNominaPagada = (id: string, fecha: string, referencia: string) =>
  rpc("marcar_nomina_pagada", { p_id: id, p_fecha: fecha, p_referencia: referencia || null });

export type LineaDeNomina = {
  id: string;
  compraId: string | null;
  cuotaId: string | null;
  /** Un servicio de Egresos → Servicios (0143). */
  servicioId: string | null;
  /** Una OC al contado, pagada antes de su factura (0144). */
  ordenId: string | null;
  /** Un egreso de Oficina Central (0146). */
  egresoOficinaId: string | null;
  fondoId: string | null;
  cuentaId: string;
  monto: number;
  detalle: string | null;
  orden: number;
};

export async function cargarLineasDeNomina(nominaId: string): Promise<LineaDeNomina[]> {
  const { data, error } = await supabase
    .from("nominas_pago_lineas")
    .select("id, compra_id, cuota_id, servicio_id, orden_id, egreso_oficina_id, fondo_id, cuenta_id, monto, detalle, orden")
    .eq("nomina_id", nominaId)
    .order("orden")
    .order("creado_en");
  if (error) throw new Error(error.message);
  return (data ?? []).map((l) => ({
    id: l.id,
    compraId: l.compra_id,
    cuotaId: l.cuota_id,
    servicioId: l.servicio_id,
    ordenId: l.orden_id,
    egresoOficinaId: l.egreso_oficina_id,
    fondoId: l.fondo_id,
    cuentaId: l.cuenta_id,
    monto: Number(l.monto),
    detalle: l.detalle,
    orden: l.orden,
  }));
}

/**
 * Los correos que quedaron escritos en el archivo ya generado (líneas 03): a
 * esos avisa el banco cada abono. Pueden diferir del convenio si se cambió
 * después de generar.
 */
export async function correosDelArchivo(nominaId: string): Promise<string[]> {
  const { data, error } = await supabase.from("nominas_pago").select("archivo_txt").eq("id", nominaId).maybeSingle();
  if (error) throw new Error(error.message);
  const correos = new Set<string>();
  for (const l of (data?.archivo_txt ?? "").split(/\r?\n/)) {
    if (l.startsWith("03") && l.slice(26, 29) === "EMA") {
      const c = l.slice(29, 109).trim();
      if (c) correos.add(c);
    }
  }
  return [...correos];
}

/** Lo que ya está en alguna nómina viva (borrador o generada), para no ofrecerlo dos veces. */
export async function cargarComprasEnNominas(): Promise<Set<string>> {
  const { data, error } = await supabase
    .from("nominas_pago_lineas")
    .select("compra_id, cuota_id, servicio_id, orden_id, egreso_oficina_id, fondo_id, nomina:nominas_pago!inner(estado)")
    .in("nomina.estado", ["borrador", "generada"]);
  if (error) throw new Error(error.message);
  const s = new Set<string>();
  for (const l of data ?? []) {
    if (l.cuota_id) s.add(`cuota:${l.cuota_id}`);
    else if (l.compra_id) s.add(`compra:${l.compra_id}`);
    if (l.servicio_id) s.add(`servicio:${l.servicio_id}`);
    if (l.orden_id) s.add(`orden:${l.orden_id}`);
    if (l.egreso_oficina_id) s.add(`oficina:${l.egreso_oficina_id}`);
    if (l.fondo_id) s.add(`fondo:${l.fondo_id}`);
  }
  return s;
}

/** La próxima cuota sin pagar de una compra (si tiene plan de cuotas). */
async function proximaCuota(compraId: string): Promise<{ id: string; monto: number } | null> {
  const { data, error } = await supabase
    .from("pagos_factura")
    .select("id, monto")
    .eq("compra_id", compraId)
    .is("fecha_pago", null)
    .order("numero")
    .limit(1)
    .maybeSingle();
  if (error) throw new Error(error.message);
  return data ? { id: data.id, monto: Number(data.monto) } : null;
}

export function detalleDeCuenta(c: CuentaPorPagar) {
  // El documento de un servicio ya dice qué es («EDP 537», «BH 245»); el de una compra es una factura.
  const doc = c.documento ? (c.origen === "servicio" ? c.documento : `F ${c.documento}`)
    : c.ordenNumero ? c.ordenNumero
    // Un gasto de Oficina Central sin documento se reconoce por su detalle.
    : c.origen === "oficina" ? c.detalle
    : "Sin documento";
  return [doc, c.proveedor, c.contrato].filter(Boolean).join(" · ");
}

export async function agregarPagoANomina(nominaId: string, c: CuentaPorPagar, cuentaId: string, orden: number) {
  /* Una OC sin factura: al contado (0144) o a crédito por vencer o vencida
     (0161). Se paga lo que falta de su total con IVA, antes de la factura. Al
     marcar la nómina pagada queda como anticipo y, cuando llega la factura, se
     le aplica sola. */
  if (c.origen === "orden") {
    if (!c.ordenId || !c.porAnticipar) throw new Error("Esa orden todavía no vence: se paga con su factura o cuando esté por vencer.");
    await crear("nominas_pago_lineas", {
      nomina_id: nominaId,
      orden_id: c.ordenId,
      cuenta_id: cuentaId,
      monto: c.porAnticipar,
      detalle: [`${c.ordenNumero ?? "OC"} ${c.plazoDias === 0 ? "al contado" : "sin factura"}`, c.proveedor, c.contrato].filter(Boolean).join(" · "),
      orden,
    });
    return;
  }
  // Un servicio se paga entero, por su líquido: la base no acepta abonos (0143).
  if (c.servicioId) {
    await crear("nominas_pago_lineas", {
      nomina_id: nominaId,
      servicio_id: c.servicioId,
      cuenta_id: cuentaId,
      monto: c.saldo,
      detalle: detalleDeCuenta(c),
      orden,
    });
    return;
  }
  // Un egreso de Oficina Central, igual: entero, por su líquido (0146).
  if (c.egresoOficinaId) {
    await crear("nominas_pago_lineas", {
      nomina_id: nominaId,
      egreso_oficina_id: c.egresoOficinaId,
      cuenta_id: cuentaId,
      monto: c.saldo,
      detalle: detalleDeCuenta(c),
      orden,
    });
    return;
  }
  if (!c.compraId) throw new Error("Esa línea todavía no tiene compra registrada: no se puede pagar.");
  const cuota = c.cuotas > 0 ? await proximaCuota(c.compraId) : null;
  await crear("nominas_pago_lineas", {
    nomina_id: nominaId,
    compra_id: c.compraId,
    cuota_id: cuota?.id ?? null,
    cuenta_id: cuentaId,
    monto: cuota?.monto ?? montoAPagar(c),
    detalle: detalleDeCuenta(c) + (cuota ? ` · cuota ${c.cuotaNumero ?? ""}`.trimEnd() : ""),
    orden,
  });
}

export async function agregarFondoANomina(nominaId: string, f: FondoPorRendir, cuentaId: string, orden: number) {
  await crear("nominas_pago_lineas", {
    nomina_id: nominaId,
    fondo_id: f.id,
    cuenta_id: cuentaId,
    monto: f.monto,
    detalle: `${f.concepto} · ${f.personaNombre} · ${f.contrato ?? f.contratoId}`,
    orden,
  });
}

export const cambiarMontoDeLinea = (id: string, monto: number) => actualizar("nominas_pago_lineas", id, { monto });
export const cambiarCuentaDeLinea = (id: string, cuentaId: string) => actualizar("nominas_pago_lineas", id, { cuenta_id: cuentaId });
export const quitarLineaDeNomina = (id: string) => eliminar("nominas_pago_lineas", id);

/* ── El archivo (lo escribe el servidor) ──────────────────────────────────── */

export type ResultadoGenerar =
  | { ok: true; nombre: string }
  | { ok: false; error: string; problemas?: { fila: number | null; mensaje: string }[] };

async function token() {
  const { data } = await supabase.auth.getSession();
  return data.session?.access_token ?? null;
}

function descargar(blob: Blob, nombre: string) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = nombre;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

const nombreDe = (r: Response, porDefecto: string) =>
  r.headers.get("content-disposition")?.match(/filename="([^"]+)"/)?.[1] ?? porDefecto;

export async function generarArchivoNomina(id: string): Promise<ResultadoGenerar> {
  const t = await token();
  if (!t) return { ok: false, error: "La sesión expiró. Vuelve a ingresar." };
  try {
    const r = await fetch(`/api/nominas/${encodeURIComponent(id)}/generar/`, {
      method: "POST",
      headers: { Authorization: `Bearer ${t}` },
    });
    if (!r.ok) return (await r.json()) as ResultadoGenerar;
    const nombre = nombreDe(r, "Pago Nomina BCH.txt");
    descargar(await r.blob(), nombre);
    return { ok: true, nombre };
  } catch {
    return { ok: false, error: "No se pudo conectar con la plataforma para generar el archivo." };
  }
}

export async function descargarArchivoNomina(id: string): Promise<void> {
  const t = await token();
  if (!t) throw new Error("La sesión expiró. Vuelve a ingresar.");
  const r = await fetch(`/api/nominas/${encodeURIComponent(id)}/archivo/`, { headers: { Authorization: `Bearer ${t}` } });
  if (!r.ok) throw new Error(await r.text());
  descargar(await r.blob(), nombreDe(r, "Pago Nomina BCH.txt"));
}

/* ── Aviso de pago al proveedor (0139) ────────────────────────────────────── */

export type AvisoDeProveedor = {
  /** El id del proveedor, o «RUT:12345678-9» para una persona (0145). */
  clave: string;
  proveedorId: string | null;
  nombre: string;
  rut: string | null;
  correo: string | null;
  monto: number;
  documentos: { texto: string; monto: number }[];
  transferencias: number[];
  avisado: { en: string; para: string; cc: string[]; por: string | null } | null;
};

export type ResultadoAviso = { proveedorId: string; nombre: string; ok: boolean; para?: string; error?: string };

async function llamarAvisos(id: string, metodo: "GET" | "POST", cuerpo?: unknown) {
  const t = await token();
  if (!t) throw new Error("La sesión expiró. Vuelve a ingresar.");
  const r = await fetch(`/api/nominas/${encodeURIComponent(id)}/avisos/`, {
    method: metodo,
    headers: { Authorization: `Bearer ${t}`, ...(cuerpo ? { "Content-Type": "application/json" } : {}) },
    body: cuerpo ? JSON.stringify(cuerpo) : undefined,
  });
  const json = (await r.json().catch(() => ({ ok: false, error: "La plataforma no respondió bien." }))) as { ok: boolean; error?: string };
  if (!r.ok || !json.ok) throw new Error(json.error ?? "No se pudo completar el aviso.");
  return json;
}

/** A quién se le avisa el pago de la nómina y a quién ya se le avisó. */
export async function cargarAvisosDeNomina(id: string): Promise<AvisoDeProveedor[]> {
  return ((await llamarAvisos(id, "GET")) as unknown as { proveedores: AvisoDeProveedor[] }).proveedores;
}

/**
 * Manda el aviso de pago a los que faltan. Sin opciones: a todos, a su correo
 * de siempre. Con `destinatarios`: solo a esos, al correo escrito (si no tenían
 * uno, queda guardado). `cc`: personas de la empresa que van con copia.
 */
export async function avisarPagoAProveedores(
  id: string,
  opciones?: { destinatarios?: { clave: string; para: string }[]; cc?: string[] },
): Promise<ResultadoAviso[]> {
  return ((await llamarAvisos(id, "POST", opciones ?? {})) as unknown as { resultados: ResultadoAviso[] }).resultados;
}

/* ── Fondos por rendir ────────────────────────────────────────────────────── */

export type EstadoFondo = "por_entregar" | "entregado" | "rendido_en_parte" | "rendido" | "cerrado";

export type FondoPorRendir = {
  id: string;
  contratoId: string;
  contrato: string | null;
  anexoId: string | null;
  personaRut: string;
  personaNombre: string;
  concepto: string;
  monto: number;
  entregadoEn: string | null;
  cerradoEn: string | null;
  notaCierre: string | null;
  rendido: number;
  saldo: number;
  rendiciones: number;
  estado: EstadoFondo;
  /** Avisa cuando el saldo baja de este % de lo entregado (0152; 15 por defecto). */
  avisoPct: number;
  /** El fondo que este repone, y el que repuso a este (0152). */
  reponeA: string | null;
  repuestoPor: string | null;
  /** Abierto, sin reponer y con menos del avisoPct por gastar (0152). */
  porAgotarse: boolean;
  /** caja_chica: plata por rendir. reembolso: el pago de lo que la persona rindió de más; no se rinde (0159). */
  tipo: "caja_chica" | "reembolso";
  /** Del reembolso: la rendición que paga (0159). */
  rendicionId: string | null;
  /** Caja chica entregada desde otra (Esteban → Melina): para la de origen cuenta como rendida (0159). */
  desdeFondo: string | null;
  /** Reembolsos de las rendiciones de esta caja chica: suman al saldo (0159). */
  reembolsado: number;
};

export async function cargarFondos(): Promise<FondoPorRendir[]> {
  const { data, error } = await supabase
    .from("fondos_por_rendir_saldo")
    .select("*")
    .order("creado_en", { ascending: false })
    .limit(100);
  if (error) throw new Error(error.message);
  return (data ?? []).map((f) => {
    return {
      id: f.id,
      contratoId: f.contrato_id,
      // El nombre lo pone la pantalla, que ya tiene los contratos.
      contrato: null,
      anexoId: f.anexo_id,
      personaRut: f.persona_rut,
      personaNombre: f.persona_nombre,
      concepto: f.concepto,
      monto: Number(f.monto),
      entregadoEn: f.entregado_en,
      cerradoEn: f.cerrado_en,
      notaCierre: f.nota_cierre,
      rendido: Number(f.rendido),
      saldo: Number(f.saldo),
      rendiciones: Number(f.rendiciones),
      estado: f.estado,
      // Sin la 0152 estas columnas no vienen: no avisa nada.
      avisoPct: f.aviso_pct == null ? 15 : Number(f.aviso_pct),
      reponeA: f.repone_a ?? null,
      repuestoPor: f.repuesto_por ?? null,
      porAgotarse: Boolean(f.por_agotarse),
      // Sin la 0159 estas columnas no vienen: todo es caja chica.
      tipo: f.tipo === "reembolso" ? "reembolso" : "caja_chica",
      rendicionId: f.rendicion_id ?? null,
      desdeFondo: f.desde_fondo ?? null,
      reembolsado: Number(f.reembolsado ?? 0),
    };
  });
}

export async function crearFondo(f: {
  contratoId: string;
  personaRut: string;
  personaNombre: string;
  concepto: string;
  monto: number;
  /** % de aviso por agotarse (0152). Sin indicar, el de la base (15). */
  avisoPct?: number;
  /** Al reponer: el fondo que se repone (0152). */
  reponeA?: string | null;
  /** Sale de otra caja chica, no del banco: queda entregada ese día (0159). */
  desdeFondo?: { id: string; fecha: string } | null;
}) {
  return crearConId("fondos_por_rendir", {
    contrato_id: f.contratoId,
    persona_rut: f.personaRut,
    persona_nombre: f.personaNombre,
    concepto: f.concepto,
    monto: f.monto,
    ...(f.avisoPct != null ? { aviso_pct: f.avisoPct } : {}),
    ...(f.reponeA ? { repone_a: f.reponeA } : {}),
    ...(f.desdeFondo ? { desde_fondo: f.desdeFondo.id, entregado_en: f.desdeFondo.fecha } : {}),
  });
}

/** Entregado en efectivo o por fuera de una nómina. */
export const marcarFondoEntregado = (id: string, fecha: string) =>
  actualizar("fondos_por_rendir", id, { entregado_en: fecha });
export const cerrarFondo = (id: string, fecha: string, nota: string) =>
  actualizar("fondos_por_rendir", id, { cerrado_en: fecha, nota_cierre: nota || null });
export const eliminarFondo = (id: string) => eliminar("fondos_por_rendir", id);

/** La rendición (una compra con sus boletas) queda contra el fondo: nace pagada. */
export async function enlazarRendicion(compraId: string, fondoId: string) {
  const { error } = await supabase.from("compras").update({ fondo_id: fondoId }).eq("id", compraId);
  if (error) throw new Error(error.message);
}
