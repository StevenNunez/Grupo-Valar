"use client";

import { supabase } from "./supabase";
import { cargarFiniquitos, type Finiquito } from "./finiquitos";
import { cargarCategorias, type Categoria } from "./categorias";
import { cargarContratosBreve, type ContratoBreve } from "./contratos";
import { actualizar } from "./crud";
import { cargarInformativos, type InformativosContrato } from "./informativos-contrato";
import { anexoRaiz, cargarAnexos, etiquetaAnexo, type Anexo } from "./anexos";
import { cargarCiclo, type Ciclo } from "./ingresos";
import { cargarEgresosTerceros, cargarPersonal, cargarServicios, type CostoPersonal, type EgresoTercero, type Servicio } from "./egresos";
import { boletasDeHonorarios, cuenta, filaInformeEgreso } from "./egresos-estado";
import type { FilaInforme } from "@/components/InformeEgresosImprimible";
import type { FiniquitoInforme, RegistroInforme } from "@/components/InformePersonalImprimible";
import { cargarTodosLosActivos, type ActivoFila } from "./activos";

/**
 * Cierre económico de un contrato.
 *
 *   ingresos     lo vendido (estados de pago netos), todos los meses
 *   costos       el costo ordinario acumulado, el mismo del Dashboard
 *   finiquitos   lo pagado al terminar la relación laboral con su gente
 *   resultado    ingresos − costos − finiquitos
 *
 * Los finiquitos NO entran al costo mensual: acá, y solo acá, se restan.
 * Los reembolsables se le cobran al mandante y van aparte.
 */

export type MesCierre = { periodo: string; venta: number; costo: number };

export type DatosCierre = {
  ingresos: number;
  costos: number;
  reembolsable: number;
  finiquitos: number;
  resultado: number;
  /** Sobre los ingresos. Nulo si no hubo ventas. */
  rentabilidadPct: number | null;
  meses: MesCierre[];
  listaFiniquitos: Finiquito[];
  contratos: ContratoBreve[];
  categorias: Categoria[];
  /** Por cobrar, activos y por pagar a proveedores: informativos, no entran al resultado. */
  informativos: InformativosContrato | null;
};

export async function cargarCierre(contratoId: string): Promise<DatosCierre> {
  const [resultado, finiquitos, contratos, categorias, informativos] = await Promise.all([
    supabase.from("resultado_por_anexo").select("periodo, venta, costo, reembolsable").eq("contrato_id", contratoId),
    cargarFiniquitos("contratos"),
    cargarContratosBreve(),
    cargarCategorias(),
    /* Un extra: si falla, la ficha sale igual sin ellos. */
    cargarInformativos().then((m) => m[contratoId] ?? null).catch(() => null),
  ]);
  if (resultado.error) throw new Error(resultado.error.message);

  const porMes = new Map<string, MesCierre>();
  let reembolsable = 0;
  for (const r of resultado.data ?? []) {
    reembolsable += Number(r.reembolsable ?? 0);
    if (!r.periodo) continue;
    const periodo = `${String(r.periodo).slice(0, 7)}-01`;
    const m = porMes.get(periodo) ?? { periodo, venta: 0, costo: 0 };
    m.venta += Number(r.venta ?? 0);
    m.costo += Number(r.costo ?? 0);
    porMes.set(periodo, m);
  }
  const meses = [...porMes.values()].sort((a, b) => a.periodo.localeCompare(b.periodo));
  const ingresos = meses.reduce((t, m) => t + m.venta, 0);
  const costos = meses.reduce((t, m) => t + m.costo, 0);

  const listaFiniquitos = finiquitos.filter((f) => f.contratoId === contratoId);
  const totalFiniquitos = listaFiniquitos.reduce((t, f) => t + f.total, 0);
  const res = ingresos - costos - totalFiniquitos;

  return {
    ingresos,
    costos,
    reembolsable,
    finiquitos: totalFiniquitos,
    resultado: res,
    rentabilidadPct: ingresos > 0 ? Math.round((res / ingresos) * 1000) / 10 : null,
    meses,
    listaFiniquitos,
    contratos,
    categorias,
    informativos,
  };
}

/** Pasa el contrato a la vista de cerrados. No toca ningún movimiento. */
export function cerrarContrato(id: string, fecha: string, observaciones: string) {
  return actualizar("contratos", id, {
    estado: "cerrado",
    cerrado_en: fecha,
    cierre_observaciones: observaciones.trim() || null,
  });
}

export function guardarObservacionesCierre(id: string, observaciones: string) {
  return actualizar("contratos", id, { cierre_observaciones: observaciones.trim() || null });
}

/** Vuelve a los vigentes: su vigencia se recalcula con las fechas. */
export function reabrirContrato(id: string) {
  return actualizar("contratos", id, { estado: "activo", cerrado_en: null });
}

/* ── El informe de cierre: el detalle de cada parte ──────────────────────── */

/** Las partes que se pueden sumar al informe; el resumen general va siempre. */
export type ParteInforme = "edp" | "gastos" | "sueldos" | "activos";

export const partesInforme: { id: ParteInforme; titulo: string; descripcion: string }[] = [
  { id: "edp", titulo: "Estados de pago", descripcion: "Cada EDP con su orden del mandante, su factura y si ya se cobró." },
  { id: "gastos", titulo: "Pago Proveedores", descripcion: "Compras, órdenes y servicios por tipo, categoría, proveedor y mes, con cada documento." },
  { id: "sueldos", titulo: "Sueldos", descripcion: "Costo de personal mes a mes, horas extra, otros haberes y finiquitos." },
  { id: "activos", titulo: "Activos", descripcion: "Lo que se compró para el contrato: invertido, cuánto vale hoy y qué sigue en el contrato." },
];

export type DetalleCierre = {
  /** El nombre de cada unidad del contrato (la base y sus anexos). */
  nombreUnidad: (anexoId: string | null) => string;
  ciclos: Ciclo[];
  gastos: FilaInforme[];
  /** Gastos anulados: se dice cuántos quedaron fuera. */
  gastosAnulados: number;
  personal: RegistroInforme[];
  finiquitos: FiniquitoInforme[];
  /** Comprados para el contrato o que están en él (0148). */
  activos: ActivoFila[];
};

/** Los activos del contrato: los comprados para él y los que están hoy en él, sin repetir. */
async function activosDelContrato(contratoId: string): Promise<ActivoFila[]> {
  const base = { texto: "", propiedad: "todos" as const, donde: "todos", origen: "todos" };
  const [comprados, estan] = await Promise.all([
    cargarTodosLosActivos({ ...base, origen: contratoId }),
    cargarTodosLosActivos({ ...base, donde: contratoId }),
  ]);
  const unicos = new Map([...comprados, ...estan].map((a) => [a.clave, a]));
  return [...unicos.values()].sort((a, b) => (a.fecha ?? "").localeCompare(b.fecha ?? ""));
}

/** Trae solo lo que piden las partes elegidas. Los finiquitos vienen con la ficha. */
export async function cargarDetalleCierre(
  contratoId: string,
  partes: ParteInforme[],
  finiquitos: Finiquito[],
): Promise<DetalleCierre> {
  const quiere = (p: ParteInforme) => partes.includes(p);
  const [anexos, ciclos, egresos, servicios, personal, activos] = await Promise.all([
    cargarAnexos().catch(() => [] as Anexo[]),
    quiere("edp") ? cargarCiclo(contratoId) : Promise.resolve([] as Ciclo[]),
    quiere("gastos") ? cargarEgresosTerceros(contratoId) : Promise.resolve([] as EgresoTercero[]),
    quiere("gastos") ? cargarServicios(contratoId) : Promise.resolve([] as Servicio[]),
    quiere("sueldos") ? cargarPersonal(contratoId) : Promise.resolve([] as CostoPersonal[]),
    // Sin acceso a Activos (oficina_central.ver), la parte sale vacía en vez de romper el informe.
    quiere("activos") ? activosDelContrato(contratoId).catch(() => [] as ActivoFila[]) : Promise.resolve([] as ActivoFila[]),
  ]);

  const delContrato = anexos.filter((a) => a.contratoId === contratoId);
  const nombreUnidad = (anexoId: string | null) => {
    if (!anexoId) return "Contrato base";
    const raiz = delContrato.find((a) => a.id === anexoRaiz(delContrato, anexoId));
    return raiz ? raiz.nombre?.trim() || etiquetaAnexo(raiz) : anexoId;
  };

  const boletas = boletasDeHonorarios(servicios);
  const egresosDelContrato = egresos.filter((e) => e.contratoId === contratoId);
  const gastos = egresosDelContrato.filter(cuenta).map((e) => filaInformeEgreso(e, boletas, nombreUnidad(e.anexoId)));

  return {
    nombreUnidad,
    ciclos: ciclos
      .filter((c) => c.contratoId === contratoId)
      .sort((a, b) => a.periodo.localeCompare(b.periodo) || a.numero - b.numero || a.tipoEdp.localeCompare(b.tipoEdp)),
    gastos,
    gastosAnulados: egresosDelContrato.length - gastos.length,
    personal: personal
      .filter((p) => p.contratoId === contratoId)
      .map((p) => ({ ...p, unidad: nombreUnidad(p.anexoId) })),
    finiquitos: finiquitos
      .filter((f) => f.contratoId === contratoId)
      .map((f) => ({ ...f, unidad: nombreUnidad(f.anexoId) })),
    activos,
  };
}
