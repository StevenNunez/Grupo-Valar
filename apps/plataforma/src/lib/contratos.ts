"use client";

import { supabase } from "./supabase";
import { todasLasFilas } from "./paginar";
import type { PlantillaEdp } from "./plantillas-edp";
import type { Condiciones } from "./condiciones";
import type {
  Contrato,
  EstadoContrato,
  FormaContrato,
  Modalidad,
  Moneda,
  Vigencia,
} from "./control-de-gestion";

/**
 * Contratos: la columna vertebral del módulo. Todo lo demás —estados de pago,
 * facturas, compras, personal— cuelga de un contrato, así que este es el
 * primer dato que hay que cargar.
 */

export const estadosContrato: { id: EstadoContrato; titulo: string }[] = [
  { id: "activo", titulo: "Activo" },
  { id: "cancelado", titulo: "Cancelado" },
  { id: "cerrado", titulo: "Cerrado" },
];

/**
 * Oficina Central dentro de Abastecimiento (0122). No es un contrato: es el
 * centro de costo interno contra el que se piden y se compran las cosas de la
 * casa matriz. Vive en `contratos` con este id fijo para que la cadena de
 * compra —solicitud, cotización, orden, recepción, factura, pago— funcione
 * igual, pero Control de Gestión no lo trata como contrato: sus órdenes caen
 * en los egresos de Oficina Central.
 */
export const CONTRATO_OFICINA = "OFICINA";

export const esOficina = (contratoId: string | null | undefined) => contratoId === CONTRATO_OFICINA;

/** Lo mínimo para llenar un selector de contrato en los formularios. */
export type ContratoBreve = {
  id: string;
  nombre: string;
  /** Alias interno (0074); vacío si no tiene. */
  nombreCorto: string;
  cliente: string;
  /** Dónde se presta el servicio. El personal del contrato la hereda. */
  faena: string;
  plantillaEdp: PlantillaEdp;
  /** Plantilla configurable: los campos que lleva su EDP. */
  camposEdp: string[];
};

/**
 * Los contratos para un selector. Oficina Central (0122) solo entra si se
 * pide: Abastecimiento compra para ella; Control de Gestión no la lista.
 */
export async function cargarContratosBreve({ conOficina = false } = {}): Promise<ContratoBreve[]> {
  const { data, error } = await supabase
    .from("contratos")
    .select("id, nombre, nombre_corto, cliente, faena, plantilla_edp, edp_campos")
    .order("id");

  if (error) throw new Error(error.message);
  /* Los contratos primero y Oficina Central al final: un formulario que parte
     con el primero de la lista sigue partiendo con un contrato. */
  const filas = (data ?? []).filter((fila) => conOficina || !esOficina(fila.id));
  filas.sort((a, b) => Number(esOficina(a.id)) - Number(esOficina(b.id)));
  return filas.map((fila) => ({
    id: fila.id,
    nombre: fila.nombre,
    nombreCorto: (fila.nombre_corto as string | null) ?? "",
    cliente: fila.cliente,
    faena: fila.faena ?? "",
    plantillaEdp: fila.plantilla_edp as PlantillaEdp,
    camposEdp: (fila.edp_campos as string[] | null) ?? [],
  }));
}

export type ResumenBorradoContratoDemo = {
  total: number;
  adjuntos: number;
  eliminado: boolean;
  estados_pago: number;
  facturas: number;
  ordenes_compra: number;
  compras: number;
  servicios: number;
  costos_personal: number;
  items_compra: number;
  ordenes_compra_proveedor: number;
  solped: number;
  solped_items: number;
  cotizaciones: number;
  cotizacion_items: number;
  aprobaciones: number;
  campos_contrato: number;
  anexos: number;
  categorias_costo: number;
};

/** La base comprueba empresa y permiso; p_eliminar=false solo muestra el alcance. */
export async function borrarContratoDemo(id: string, eliminar = false): Promise<ResumenBorradoContratoDemo> {
  const { data, error } = await supabase.rpc("borrar_contrato_demo", {
    p_contrato_id: id,
    p_eliminar: eliminar,
  });
  if (error) throw new Error(error.message);
  return data as ResumenBorradoContratoDemo;
}

/** Opciones listas para `CampoSeleccion`. */
export function opcionesDeContrato(contratos: ContratoBreve[]) {
  return contratos.map((c) => ({
    id: c.id,
    // Con alias se elige por el alias; sin él, como siempre.
    titulo: esOficina(c.id) ? c.nombre : c.nombreCorto || `${c.id} · ${c.nombre}`,
  }));
}

type EdpPagado = { contrato_id: string; monto_neto: number; monto_cobrado: number; retenciones: number };

/**
 * Cuánto se le ha cobrado de verdad al mandante en cada contrato, neto.
 *
 * Cuenta solo los EDP pagados, por su `monto_cobrado`. Los EDP que se marcaron
 * pagados antes de la plataforma (o sin factura) quedaron con `monto_cobrado`
 * en 0; para ellos vale lo mismo que pone el trigger al pagar una factura
 * (0067): el neto menos las retenciones.
 */
export function cobradoPorContrato(filas: EdpPagado[]): Map<string, number> {
  const total = new Map<string, number>();
  for (const e of filas) {
    const cobrado = Number(e.monto_cobrado) > 0
      ? Number(e.monto_cobrado)
      : Math.max(Number(e.monto_neto) - Number(e.retenciones ?? 0), 0);
    total.set(e.contrato_id, (total.get(e.contrato_id) ?? 0) + cobrado);
  }
  return total;
}

/**
 * Contratos con su costo real deducido y su vigencia.
 *
 * Lee `contratos_detalle`, que monta sobre `contratos_resumen` y le suma lo que
 * mueven los anexos: un contrato muta, y el monto que rige hoy no es el que
 * se firmó.
 */
export async function cargarContratos(): Promise<Contrato[]> {
  const [detalle, configuracion, pagados] = await Promise.all([
    supabase.from("contratos_detalle").select("*").order("termino"),
    supabase.from("contratos").select("id, nombre_corto, plantilla_edp, edp_campos, condiciones, moneda, monto_uf"),
    /* Lo cobrado sale de los EDP pagados. Si falla, el contrato sale igual con cobrado 0. */
    todasLasFilas<EdpPagado>((d, h) =>
      supabase
        .from("estados_pago")
        .select("contrato_id, monto_neto, monto_cobrado, retenciones")
        .eq("estado", "pagado")
        .order("id")
        .range(d, h),
    ),
  ]);
  const cobrado = cobradoPorContrato(pagados.data ?? []);

  const error = detalle.error ?? configuracion.error;
  if (error) throw new Error(error.message);
  const plantillas = new Map((configuracion.data ?? []).map((fila) => [fila.id, fila.plantilla_edp as PlantillaEdp]));
  const config = new Map((configuracion.data ?? []).map((fila) => [fila.id as string, fila]));

  type Fila = {
    id: string; nombre: string; cliente: string; faena: string;
    avance: number; presupuesto: number; costo_real: number;
    costo_compras: number; costo_servicios: number;
    costo_reembolsable: number; costo_personal: number;
    facturado: number; estado: EstadoContrato; termino: string;
    modalidad: Modalidad;
    tipo: FormaContrato;
    inicio: string | null;
    vigencia: Vigencia;
    dias_restantes: number;
    dias_plazo_total: number | null;
    anexos: number; monto_anexos: number; dias_anexos: number;
    monto_vigente: number | null; termino_vigente: string;
    cerrado_en: string | null; cierre_observaciones: string | null;
  };

  // Oficina Central (0122) no es un contrato: no va en la lista ni en sus cifras.
  return ((detalle.data ?? []) as Fila[]).filter((c) => !esOficina(c.id)).map((c) => ({
    id: c.id,
    plantillaEdp: plantillas.get(c.id) ?? "general",
    camposEdp: (config.get(c.id)?.edp_campos as string[] | null) ?? [],
    condiciones: (config.get(c.id)?.condiciones as Condiciones | null) ?? {},
    moneda: ((config.get(c.id)?.moneda as Moneda | null) ?? "CLP"),
    montoUf: config.get(c.id)?.monto_uf == null ? null : Number(config.get(c.id)?.monto_uf),
    nombre: c.nombre,
    nombreCorto: (config.get(c.id)?.nombre_corto as string | null) ?? "",
    cliente: c.cliente,
    faena: c.faena,
    avance: c.avance,
    presupuesto: c.presupuesto,
    costoReal: c.costo_real,
    costoCompras: c.costo_compras,
    costoServicios: c.costo_servicios,
    costoReembolsable: c.costo_reembolsable,
    costoPersonal: c.costo_personal,
    facturado: c.facturado,
    cobrado: cobrado.get(c.id) ?? 0,
    estado: c.estado,
    termino: c.termino,
    modalidad: c.modalidad,
    forma: c.tipo,
    inicio: c.inicio ?? null,
    vigencia: c.vigencia,
    diasRestantes: Number(c.dias_restantes ?? 0),
    diasPlazoTotal: c.dias_plazo_total === null ? null : Number(c.dias_plazo_total),
    anexos: Number(c.anexos ?? 0),
    montoAnexos: Number(c.monto_anexos ?? 0),
    diasAnexos: Number(c.dias_anexos ?? 0),
    montoVigente: c.monto_vigente === null ? null : Number(c.monto_vigente),
    terminoVigente: c.termino_vigente ?? c.termino,
    cerradoEn: c.cerrado_en ?? null,
    cierreObservaciones: c.cierre_observaciones ?? "",
  }));
}
