"use client";

import type { PlantillaEdp } from "./plantillas-edp";
import type { Condiciones } from "./condiciones";


/**
 * Datos del Dashboard.
 *
 * Ninguno se escribe a mano: salen de dos vistas que suman lo que se carga en
 * Ingresos y Egresos.
 *
 *   facturacion_mensual  ←  facturas emitidas
 *   contratos_resumen    ←  contratos + compras + servicios + personal
 *
 * Por eso el Dashboard no tiene "sus" números: si un total no cuadra, el dato
 * que hay que corregir está en la vista donde se carga, no acá.
 */

export type Periodo = "trimestre" | "semestre" | "anio";

export const periodos: { id: Periodo; titulo: string }[] = [
  { id: "trimestre", titulo: "Últimos 3 meses" },
  { id: "semestre", titulo: "Últimos 6 meses" },
  { id: "anio", titulo: "Todo el año" },
];

/** Cuántos meses toma cada período del final de la serie. */
export function mesesDelPeriodo(periodo: Periodo, disponibles: number) {
  if (periodo === "trimestre") return Math.min(3, disponibles);
  if (periodo === "semestre") return Math.min(6, disponibles);
  return disponibles;
}

/** Lo que el calendario no sabe: si se canceló antes de tiempo. Ver la 0047. */
export type EstadoContrato = "activo" | "cancelado" | "cerrado";

export type Contrato = {
  id: string;
  plantillaEdp: PlantillaEdp;
  /** Plantilla configurable: los campos que lleva su EDP. */
  camposEdp: string[];
  /** Lo propio de su forma de contratación (lib/condiciones.ts). Montos netos. */
  condiciones: Condiciones;
  /** En qué moneda se pactan sus tarifas. */
  moneda: Moneda;
  /** Contratos en UF: el total pactado en UF. `presupuesto` es eso en pesos a la UF de hoy (0061). */
  montoUf: number | null;
  nombre: string;
  /** Alias interno para desplegables y filtros (0074). Vacío si no tiene. */
  nombreCorto: string;
  cliente: string;
  faena: string;
  /** Avance físico informado, 0–100. */
  avance: number;
  presupuesto: number;
  /** Compras ordinarias + costo de personal. Deducido, no almacenado. */
  costoReal: number;
  costoCompras: number;
  costoServicios: number;
  /** Se le recupera al mandante, así que va aparte del costo real. */
  costoReembolsable: number;
  costoPersonal: number;
  facturado: number;
  /** Ingreso efectivamente cobrado: estados de pago pagados, neto. Lo que entró, no lo emitido. */
  cobrado: number;
  estado: EstadoContrato;
  termino: string;
  /** Puntual o permanente. */
  modalidad: Modalidad;
  /** Cómo se cobra, dentro de la modalidad. */
  forma: FormaContrato;
  /** Deducida de la fecha de término vigente, no se escribe. */
  vigencia: Vigencia;
  diasRestantes: number;
  /** Cuánto dura en total, si el inicio está cargado. */
  diasPlazoTotal: number | null;
  inicio: string | null;
  /** Cuántos anexos vigentes tiene. Un contrato muta. */
  anexos: number;
  montoAnexos: number;
  diasAnexos: number;
  /** Presupuesto más anexos. Nulo cuando el contrato no lleva monto total. */
  montoVigente: number | null;
  /** El término después de las extensiones de plazo. */
  terminoVigente: string;
  /** Cuándo se cerró a mano (0083). Nulo si sigue abierto. */
  cerradoEn: string | null;
  cierreObservaciones: string;
};

/**
 * La modalidad va en dos niveles, y son dos preguntas distintas.
 *
 *   Modalidad → ¿es puntual o es permanente?  spot · largo plazo
 *   Forma     → ¿cómo se cobra?               suma alzada · precios unitarios ·
 *                                             administración delegada · arriendo
 *
 * Un contrato a largo plazo puede cobrarse a precios unitarios y uno spot a
 * suma alzada: por eso no caben en un solo campo.
 */
export type Modalidad = "spot" | "largo_plazo";

export type Moneda = "CLP" | "UF";
export const monedas: { id: Moneda; titulo: string; ayuda: string }[] = [
  { id: "CLP", titulo: "Pesos", ayuda: "Tarifas y montos en pesos." },
  { id: "UF", titulo: "UF", ayuda: "Tarifas en UF; cada EDP se convierte con la UF del período." },
];

export const modalidades: { id: Modalidad; titulo: string; ayuda: string }[] = [
  { id: "largo_plazo", titulo: "Largo plazo", ayuda: "Permanente: se factura mes a mes mientras dure." },
  { id: "spot", titulo: "Spot", ayuda: "Puntual, por una vez." },
];

export type FormaContrato =
  | "suma_alzada"
  | "precios_unitarios"
  | "administracion_delegada"
  | "arriendo";

export const formasContrato: { id: FormaContrato; titulo: string; ayuda: string }[] = [
  { id: "suma_alzada", titulo: "Suma alzada", ayuda: "Precio fijo por el total, sin importar lo que cueste." },
  { id: "precios_unitarios", titulo: "Precios unitarios", ayuda: "Se paga lo ejecutado, a un precio por unidad o por hora." },
  { id: "administracion_delegada", titulo: "Administración delegada", ayuda: "Costo más honorario." },
  { id: "arriendo", titulo: "Arriendo", ayuda: "Equipos por período." },
];

/** La vigencia no se teclea: sale de la fecha de término que rige hoy. */
export type Vigencia = "vigente" | "por-vencer" | "por-comenzar" | "vencido" | "cerrado" | "cancelado";

/**
 * Orden de las listas: vigente → por vencer → por comenzar → terminado → cerrado → cancelado.
 * «vencido» = terminó su plazo pero sigue abierto: todavía se cobra y llegan
 * gastos. Recién sale de la operación cuando alguien lo cierra.
 */
export const ordenVigencia: Record<Vigencia, number> = {
  vigente: 0, "por-vencer": 1, "por-comenzar": 2, vencido: 3, cerrado: 4, cancelado: 5,
};

/** Los que ya salieron de la operación y viven en la vista de cerrados. */
export const estaCerrado = (v: Vigencia) => v === "cerrado" || v === "cancelado";

/** Ya pasó su fecha de término y nadie lo ha cerrado: vive en «Terminados · por cerrar». */
export const estaPorCerrar = (v: Vigencia) => v === "vencido";

export const vigencias: Record<Vigencia, string> = {
  vigente: "Vigente",
  "por-vencer": "Por vencer",
  "por-comenzar": "Por comenzar",
  vencido: "Terminado · por cerrar",
  cerrado: "Cerrado",
  cancelado: "Cancelado",
};

export type MesFacturado = {
  /** Día 1 del mes, en ISO. */
  periodo: string;
  /** "Ene", "Feb"… para el eje del gráfico. */
  etiqueta: string;
  monto: number;
  documentos: number;
};

export type Seguridad = {
  diasSinAccidentes: number;
  hhAcumuladas: number;
  ultimaAuditoria: string | null;
};
