"use client";

import { cargarFiniquitos, type Finiquito } from "./finiquitos";
import { cargarCategorias, type Categoria } from "./categorias";
import { cargarContratosBreve, type ContratoBreve } from "./contratos";
import { actualizar } from "./crud";
import { cargarCifras, resultadoDe, utilidadFinal, type Resultado } from "./cifras";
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
 * Las mismas cifras del Dashboard y de Contratos (`lib/cifras`), del contrato
 * con todos sus anexos y de todos los meses:
 *
 *   resultado    cobrado − consumo. Los finiquitos ya están dentro del consumo
 *   utilidad     resultado + los activos que quedaron, a valor de compra
 *
 * Los reembolsables se le cobran al mandante y van aparte.
 */

export type MesCierre = { periodo: string; venta: number; costo: number };

export type DatosCierre = {
  cifras: Resultado;
  /** Cobrado menos consumo. */
  resultado: number;
  /** El resultado más los activos a valor de compra. */
  utilidad: number;
  /** El resultado sobre lo cobrado. Nulo si no se cobró nada. */
  rentabilidadPct: number | null;
  meses: MesCierre[];
  listaFiniquitos: Finiquito[];
  contratos: ContratoBreve[];
  categorias: Categoria[];
};

export async function cargarCierre(contratoId: string): Promise<DatosCierre> {
  const [{ unidades, filas }, finiquitos, contratos, categorias] = await Promise.all([
    cargarCifras(contratoId),
    cargarFiniquitos("contratos"),
    cargarContratosBreve(),
    cargarCategorias(),
  ]);
  const cifras = resultadoDe(unidades, filas);

  const porMes = new Map<string, MesCierre>();
  for (const f of filas) {
    if (!f.periodo) continue;
    const m = porMes.get(f.periodo) ?? { periodo: f.periodo, venta: 0, costo: 0 };
    m.venta += f.cobrado;
    m.costo += f.consumo;
    porMes.set(f.periodo, m);
  }

  return {
    cifras,
    resultado: cifras.margen,
    utilidad: utilidadFinal(cifras),
    rentabilidadPct: cifras.margenPct === null ? null : Math.round(cifras.margenPct * 10) / 10,
    meses: [...porMes.values()].sort((a, b) => a.periodo.localeCompare(b.periodo)),
    listaFiniquitos: finiquitos.filter((f) => f.contratoId === contratoId),
    contratos,
    categorias,
  };
}

/** Pasa el contrato a la vista de cerrados. No toca ningún movimiento; sus activos se ven en Oficina Central (0172). */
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
  { id: "edp", titulo: "Estados de pago", descripcion: "Cada estado de pago, su monto y si el mandante ya lo pagó." },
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
  // Lo que ya estaba de antes (0173) no es del contrato: se ve en Activos, no en su cierre.
  const unicos = new Map([...comprados, ...estan].filter((a) => !a.previo).map((a) => [a.clave, a]));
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
