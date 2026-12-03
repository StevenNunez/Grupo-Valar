import type { Tono } from "@/components/ui/Chip";
import { diasHastaFecha, formatearFecha } from "./formato";
import { tiposServicio, type EgresoTercero, type Servicio } from "./egresos";
import type { FilaInforme } from "@/components/InformeEgresosImprimible";

/**
 * En qué está cada egreso con terceros: si cuenta, si se debe, cuánto falta
 * pagar y el texto de su estado. Lo usan la pantalla de Compras y Servicios y
 * los informes (el de la pantalla y el del cierre del contrato), para que un
 * mismo gasto diga lo mismo en todas partes.
 */

/** Una compra o servicio anulado se ve en la lista, pero no suma ni resta. */
export const cuenta = (e: EgresoTercero) => e.estadoPago !== "anulada";

/**
 * Falta el documento del proveedor. Un reembolso se respalda con su rendición,
 * no con factura. En una OC, falta factura de lo que ya llegó.
 */
export const sinFactura = (e: EgresoTercero, boletas: Map<string, number>) =>
  cuenta(e) &&
  !e.rendidoPor &&
  // Una boleta de honorarios ya es el documento: no espera factura.
  !(e.origen === "servicio" && boletas.has(e.id)) &&
  (e.origen === "orden" ? e.netoRecibido > e.netoFacturado : e.origen === "compra" ? !e.documento : !e.vencimiento && !e.fechaFactura);

/** Neto que falta facturar: en una OC, lo recibido que el proveedor no ha facturado. */
export const netoSinFactura = (e: EgresoTercero, boletas: Map<string, number>) =>
  !sinFactura(e, boletas) ? 0 : e.origen === "orden" ? e.netoRecibido - e.netoFacturado : e.neto;

/**
 * Deuda con proveedores: lo que se debe y todavía no se pagó (los reembolsos
 * van aparte). Una OC se paga solo con factura: debe lo facturado y no pagado.
 */
export const debe = (e: EgresoTercero) =>
  cuenta(e) && !e.rendidoPor && (e.origen === "orden" ? e.totalFacturado > e.totalPagado : e.estadoPago !== "pagada");

/** Con IVA, lo que hay que pagar hoy de esa fila. */
export const montoPorPagar = (e: EgresoTercero) => (!debe(e) ? 0 : e.origen === "orden" ? e.totalFacturado - e.totalPagado : e.total - e.totalPagado);

/** Impago y con el plazo ya cumplido. */
export const vencido = (e: EgresoTercero) => debe(e) && !!e.vencimiento && diasHastaFecha(e.vencimiento) < 0;

/**
 * Dónde va el pago de un servicio: sin factura todavía, por vencer, vencido o
 * pagado. El gasto ya cuenta en su mes desde que se registra; esto controla
 * cuándo hay que pagarlo (el plazo corre desde la factura).
 */
export function pagoDe(e: EgresoTercero, esBoleta = false): { tono: Tono; texto: string } | null {
  if (e.rendidoPor) return null;
  if (e.estadoPago === "anulada") return { tono: "neutro", texto: "Anulada · no cuenta" };
  if (e.origen === "orden") {
    if (e.etapa === "pagada") return { tono: "bueno", texto: e.fechaPago ? `Pagada el ${formatearFecha(e.fechaPago)}` : "Pagada" };
    if (e.etapa === "emitida") return { tono: "neutro", texto: "Emitida · por recibir" };
    if (e.etapa === "recibida") return { tono: "info", texto: "Recibida · sin factura" };
    // Facturada (toda o en parte): el plazo de pago corre desde la factura.
    if (!debe(e)) return { tono: "info", texto: "Facturada en parte" };
    if (!e.vencimiento) return { tono: "aviso", texto: e.etapa === "parcial" ? "Facturada en parte · por pagar" : "Facturada · por pagar" };
    const diasOc = diasHastaFecha(e.vencimiento);
    if (diasOc < 0) return { tono: "critico", texto: `Pago vencido hace ${-diasOc} días` };
    if (diasOc === 0) return { tono: "aviso", texto: "Paga hoy" };
    if (diasOc <= 7) return { tono: "aviso", texto: `Paga en ${diasOc} días` };
    return { tono: "info", texto: `Paga el ${formatearFecha(e.vencimiento)}` };
  }
  if (e.estadoPago === "pagada") {
    return { tono: "bueno", texto: e.fechaPago ? `Pagado el ${formatearFecha(e.fechaPago)}` : "Pagado" };
  }
  // Una compra o una boleta de honorarios no esperan factura: solo el pago.
  if (e.origen === "compra" || (esBoleta && !e.vencimiento)) return { tono: "neutro", texto: "Pendiente de pago" };
  if (!e.vencimiento) {
    const dias = -diasHastaFecha(e.fecha);
    return { tono: dias > 30 ? "aviso" : "neutro", texto: "Factura pendiente" };
  }
  const dias = diasHastaFecha(e.vencimiento);
  if (dias < 0) return { tono: "critico", texto: `Pago vencido hace ${-dias} días` };
  if (dias === 0) return { tono: "aviso", texto: "Paga hoy" };
  if (dias <= 7) return { tono: "aviso", texto: `Paga en ${dias} días` };
  return { tono: "info", texto: `Paga el ${formatearFecha(e.vencimiento)}` };
}


export const nombreOrigen = { compra: "Compra", servicio: "Servicio", orden: "Orden de compra" } as const;

/** Los servicios con boleta de honorarios (0128), por id: su retención y su líquido se ven en la lista. */
export const boletasDeHonorarios = (servicios: Servicio[]) =>
  new Map(servicios.filter((s) => s.boletaHonorarios).map((s) => [s.id, s.retencion]));


/** Un egreso como fila de informe. `unidad` es el título del contrato o anexo. */
export function filaInformeEgreso(e: EgresoTercero, boletas: Map<string, number>, unidad: string): FilaInforme {
  return {
    id: e.id,
    documento: e.documento,
    origen: e.rendidoPor ? "Reembolso" : `${nombreOrigen[e.origen]}${e.clase ? ` · ${tiposServicio.find((t) => t.id === e.clase)?.titulo ?? e.clase}` : ""}`,
    fecha: e.fecha,
    periodo: e.periodo,
    proveedor: e.rendidoPor ? `Rindió ${e.rendidoPor}` : e.tercero,
    unidad,
    categoria: e.categoria,
    detalle: e.detalle,
    estado: e.rendidoPor
      ? e.estadoPago === "pagada" ? "Reembolso devuelto" : "Reembolso por devolver"
      : (pagoDe(e, boletas.has(e.id))?.texto ?? ""),
    neto: e.neto,
    iva: e.iva,
    total: e.total,
    pagado: e.origen === "orden" ? e.totalPagado : e.estadoPago === "pagada" ? e.total : e.totalPagado,
    porPagar: montoPorPagar(e),
  };
}
