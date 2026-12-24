import { formatearFecha, formatearPesos } from "./formato";
import { supabase } from "./supabase";

/**
 * Pagos por revisar: lo pagado de más y lo pagado sin factura.
 *
 * La cuenta la hace la base (vista `pagos_por_revisar`) y es por ORDEN COMPLETA:
 * todo lo pagado contra la suma de todas sus facturas más lo que falta por
 * facturar. Una OC puede tener muchas facturas, así que comparar una sola con
 * el pago daría alertas falsas.
 */

export type MotivoRevision = "devolucion" | "saldo_a_favor" | "nota_credito" | "correcto";

export type FacturaEnSii = { id: string; folio: string; fecha: string; total: number; citada: boolean };

export type PagoPorRevisar = {
  clave: string;
  tipo: "de_mas" | "sin_factura";
  /** Contra qué se comparó lo pagado de más. */
  contra: "orden" | "factura" | "sii" | null;
  /** La factura del SII no está registrada en la orden: puede ser de otra compra. */
  posible: boolean;
  ordenId: string | null;
  ordenNumero: string | null;
  documento: string | null;
  contrato: string;
  proveedor: string;
  pagado: number;
  comparado: number;
  /** Lo pagado de más, o lo pagado que sigue sin factura. */
  monto: number;
  facturas: number;
  facturado: number;
  porFacturar: number;
  fechaPago: string | null;
  dias: number | null;
  sii: FacturaEnSii[];
  resuelto: { motivo: MotivoRevision; nota: string; por: string | null; en: string } | null;
};

type Fila = {
  clave: string; tipo: PagoPorRevisar["tipo"]; contra: PagoPorRevisar["contra"]; posible: boolean;
  orden_id: string | null; orden_numero: string | null; documento: string | null;
  contrato_id: string; contrato: string | null; proveedor: string | null;
  pagado: number; comparado: number; monto: number; facturas: number; facturado: number; por_facturar: number;
  fecha_pago: string | null; dias: number | null; sii: FacturaEnSii[] | null;
  motivo: MotivoRevision | null; nota: string | null; resuelto_por_nombre: string | null; resuelto_en: string | null;
};

const deFila = (f: Fila): PagoPorRevisar => ({
  clave: f.clave, tipo: f.tipo, contra: f.contra, posible: f.posible,
  ordenId: f.orden_id, ordenNumero: f.orden_numero, documento: f.documento,
  contrato: f.contrato ?? f.contrato_id, proveedor: f.proveedor ?? "Proveedor sin nombre",
  pagado: Number(f.pagado), comparado: Number(f.comparado), monto: Number(f.monto),
  facturas: Number(f.facturas), facturado: Number(f.facturado), porFacturar: Number(f.por_facturar),
  fechaPago: f.fecha_pago, dias: f.dias, sii: f.sii ?? [],
  resuelto: f.resuelto_en && f.motivo ? { motivo: f.motivo, nota: f.nota ?? "", por: f.resuelto_por_nombre, en: f.resuelto_en } : null,
});

/** Sin la migración 0169 la vista no existe: no hay casos y nada se rompe. */
const faltaLaVista = (mensaje: string) => /pagos_por_revisar/.test(mensaje) && /does not exist|schema cache|could not find/i.test(mensaje);

/** Los casos, del más grande al más chico. Con `ordenId`, solo los de esa orden. */
export async function cargarPagosPorRevisar(ordenId?: string): Promise<PagoPorRevisar[]> {
  let q = supabase.from("pagos_por_revisar").select("*").order("monto", { ascending: false });
  if (ordenId) q = q.eq("orden_id", ordenId);
  const { data, error } = await q;
  if (error) {
    if (faltaLaVista(error.message)) return [];
    throw new Error(error.message);
  }
  return ((data ?? []) as Fila[]).map(deFila);
}

export async function resolverPagoPorRevisar(clave: string, motivo: MotivoRevision, nota: string) {
  const { error } = await supabase.rpc("resolver_pago_por_revisar", { p_clave: clave, p_motivo: motivo, p_nota: nota.trim() });
  if (error) throw new Error(error.message);
}

export async function reabrirPagoPorRevisar(clave: string) {
  const { error } = await supabase.rpc("reabrir_pago_por_revisar", { p_clave: clave });
  if (error) throw new Error(error.message);
}

/** Cómo se puede resolver cada tipo de caso. */
export function motivosDe(tipo: PagoPorRevisar["tipo"]): { id: MotivoRevision; titulo: string }[] {
  return tipo === "de_mas"
    ? [
        { id: "devolucion", titulo: "El proveedor devolvió la diferencia" },
        { id: "saldo_a_favor", titulo: "Queda como saldo a favor" },
        { id: "nota_credito", titulo: "Llegó una nota de crédito" },
        { id: "correcto", titulo: "Está correcto: no hay diferencia" },
      ]
    : [
        { id: "correcto", titulo: "Está correcto: no lleva factura" },
        { id: "devolucion", titulo: "El proveedor devolvió la plata" },
        { id: "saldo_a_favor", titulo: "Queda como saldo a favor" },
      ];
}

export const nombreMotivo: Record<MotivoRevision, string> = {
  devolucion: "Devolución",
  saldo_a_favor: "Saldo a favor",
  nota_credito: "Nota de crédito",
  correcto: "Está correcto",
};

const plural = (n: number, uno: string, varios: string) => (n === 1 ? uno : `${n} ${varios}`);
const hace = (dias: number | null) => (dias === null ? "" : dias === 0 ? " hoy" : ` hace ${dias} ${dias === 1 ? "día" : "días"}`);

export function tituloDelCaso(c: Pick<PagoPorRevisar, "tipo" | "posible">) {
  if (c.tipo === "sin_factura") return "Pagada sin factura";
  return c.posible ? "Posible pago de más" : "Pagado de más";
}

/** Qué pasó, en una frase y con los montos con que se comparó. */
export function explicarCaso(c: PagoPorRevisar): string {
  const pagado = formatearPesos(c.pagado);
  if (c.tipo === "sin_factura") {
    if (c.facturas === 0) return `Se pagaron ${formatearPesos(c.monto)}${hace(c.dias)} y no hay factura registrada.`;
    return `Pagado ${pagado}. ${c.facturas === 1 ? "Su factura es de" : `Sus ${c.facturas} facturas suman`} ${formatearPesos(c.facturado)}: faltan facturas por ${formatearPesos(c.monto)}, ya pagados${hace(c.dias)}.`;
  }
  if (c.contra === "orden") return `Se pagaron ${pagado} y la orden vale ${formatearPesos(c.comparado)}.`;
  if (c.contra === "factura") {
    const suma = `${c.facturas === 1 ? "su factura es de" : `sus ${c.facturas} facturas suman`} ${formatearPesos(c.facturado)}`;
    return `Se pagaron ${pagado} y ${suma}${c.porFacturar > 0 ? `, con ${formatearPesos(c.porFacturar)} por facturar` : ""}.`;
  }
  if (c.posible) {
    const varias = c.sii.length > 1 ? `, que suman ${formatearPesos(c.sii.reduce((t, f) => t + f.total, 0))}` : "";
    return `Se pagaron ${pagado}. En el SII hay ${plural(c.sii.length, "una factura", "facturas")} de este proveedor sin registrar${varias}: ${facturasDelSii(c.sii)}.`;
  }
  return `Se pagaron ${pagado} por la factura ${c.documento ?? ""} y en el SII es de ${formatearPesos(c.comparado)}.`;
}

/** «N° 1134 del 14-12-2026 por $3.748.500 · …», hasta tres. */
export function facturasDelSii(sii: FacturaEnSii[]): string {
  const vistas = sii.slice(0, 3).map((f) => `N° ${f.folio} del ${formatearFecha(f.fecha)} por ${formatearPesos(f.total)}`);
  return vistas.join(" · ") + (sii.length > 3 ? ` y ${sii.length - 3} más` : "");
}
