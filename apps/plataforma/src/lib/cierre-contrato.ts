"use client";

import { cargarFiniquitos, type Finiquito } from "./finiquitos";
import { cargarCategorias, type Categoria } from "./categorias";
import { cargarContratosBreve, type ContratoBreve } from "./contratos";
import { actualizar } from "./crud";
import { cargarCifras, idUnidad, resultadoDe, type Resultado } from "./cifras";
import { cargarAnexos, etiquetaAnexo, unidadDeAnexo, type Anexo } from "./anexos";
import { estaCerrado, type Contrato } from "./control-de-gestion";
import { cargarCiclo, type Ciclo } from "./ingresos";
import { cargarEgresosTerceros, cargarPersonal, cargarServicios, type CostoPersonal, type EgresoTercero, type Servicio } from "./egresos";
import { boletasDeHonorarios, cuenta, filaInformeEgreso } from "./egresos-estado";
import type { FilaInforme } from "@/components/InformeEgresosImprimible";
import type { FiniquitoInforme, RegistroInforme } from "@/components/InformePersonalImprimible";
import { cargarTodosLosActivos, type ActivoFila } from "./activos";

/**
 * Cierre económico de un contrato, o de un anexo.
 *
 * Las mismas cifras del Dashboard y de Contratos (`lib/cifras`), de todos los
 * meses. Un anexo se mide y se cierra como un contrato independiente (0176): ni
 * la ficha del contrato trae lo del anexo, ni al revés.
 *
 *   resultado    cobrado − consumo. Los finiquitos ya están dentro del consumo
 *   activos      los que quedaron, a valor de compra: un dato aparte
 *
 * Los reembolsables se le cobran al mandante y van aparte.
 */

/** Lo que se cierra: un contrato sin lo de sus anexos, o uno de sus anexos. */
export type TitularCierre = {
  contratoId: string;
  anexoId: string | null;
  /** Cómo se nombra en pantalla y en el informe. */
  nombre: string;
  /** La línea de abajo: el código y, en un anexo, de qué contrato es. */
  codigo: string;
  cliente: string;
  /** "contrato" o "anexo", para los textos. */
  que: "contrato" | "anexo";
  cerrado: boolean;
  /** Cerrado a mano: se puede reabrir (un contrato cancelado no). */
  reabrible: boolean;
  cerradoEn: string | null;
  observaciones: string;
};

export const titularContrato = (c: Contrato): TitularCierre => ({
  contratoId: c.id,
  anexoId: null,
  nombre: c.nombreCorto || c.nombre,
  codigo: c.id,
  cliente: c.cliente,
  que: "contrato",
  cerrado: estaCerrado(c.vigencia),
  reabrible: c.vigencia === "cerrado",
  cerradoEn: c.cerradoEn,
  observaciones: c.cierreObservaciones,
});

export const titularAnexo = (c: Contrato, a: Anexo): TitularCierre => ({
  contratoId: c.id,
  anexoId: a.id,
  nombre: a.nombre?.trim() || etiquetaAnexo(a),
  codigo: `Anexo N° ${a.numero} de ${c.nombreCorto || c.nombre} · ${c.id}`,
  cliente: c.cliente,
  que: "anexo",
  cerrado: a.cerradoEn !== null || c.vigencia === "cancelado",
  reabrible: a.cerradoEn !== null && c.vigencia !== "cancelado",
  cerradoEn: a.cerradoEn,
  observaciones: a.cierreObservaciones,
});

export type MesCierre = { periodo: string; venta: number; costo: number };

export type DatosCierre = {
  cifras: Resultado;
  /** Cobrado menos consumo. */
  resultado: number;
  /** El resultado más los activos a valor de compra: solo como dato. */
  conActivos: number;
  /** El resultado sobre lo cobrado. Nulo si no se cobró nada. */
  rentabilidadPct: number | null;
  meses: MesCierre[];
  listaFiniquitos: Finiquito[];
  contratos: ContratoBreve[];
  categorias: Categoria[];
};

export async function cargarCierre({ contratoId, anexoId }: TitularCierre): Promise<DatosCierre> {
  const [{ unidades: todas, filas: movimientos, anexos }, finiquitos, contratos, categorias] = await Promise.all([
    cargarCifras(contratoId),
    cargarFiniquitos("contratos"),
    cargarContratosBreve(),
    cargarCategorias(),
  ]);
  const suya = idUnidad(contratoId, anexoId);
  const unidades = todas.filter((u) => u.id === suya);
  const filas = movimientos.filter((f) => f.unidadId === suya);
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
    // Al cerrar ya no llega nada más: cuenta lo cobrado, no lo que falta por cobrar.
    conActivos: cifras.margen + cifras.activosCapitalizados.valor,
    rentabilidadPct: cifras.margenPct === null ? null : Math.round(cifras.margenPct * 10) / 10,
    meses: [...porMes.values()].sort((a, b) => a.periodo.localeCompare(b.periodo)),
    listaFiniquitos: finiquitos.filter((f) => f.contratoId === contratoId && unidadDeAnexo(anexos, f.anexoId) === anexoId),
    contratos,
    categorias,
  };
}

/** Un anexo se cierra con su fecha y un contrato, además, con su estado: así ninguno arrastra al otro. */
const guardar = (t: TitularCierre, delContrato: Record<string, unknown>, deAmbos: Record<string, unknown>) =>
  t.anexoId ? actualizar("anexos", t.anexoId, deAmbos) : actualizar("contratos", t.contratoId, { ...delContrato, ...deAmbos });

/** Lo pasa a la vista de cerrados. No toca ningún movimiento; sus activos se ven en Oficina Central (0172, 0176). */
export const cerrar = (t: TitularCierre, fecha: string, observaciones: string) =>
  guardar(t, { estado: "cerrado" }, { cerrado_en: fecha, cierre_observaciones: observaciones.trim() || null });

export const guardarObservacionesCierre = (t: TitularCierre, observaciones: string) =>
  guardar(t, {}, { cierre_observaciones: observaciones.trim() || null });

/** Vuelve a los vigentes: la vigencia se recalcula con las fechas. */
export const reabrir = (t: TitularCierre) => guardar(t, { estado: "activo" }, { cerrado_en: null });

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
  ciclos: Ciclo[];
  gastos: FilaInforme[];
  /** Gastos anulados: se dice cuántos quedaron fuera. */
  gastosAnulados: number;
  personal: RegistroInforme[];
  finiquitos: FiniquitoInforme[];
  /** Comprados para él, o que están en él (0148). */
  activos: ActivoFila[];
};

/**
 * Los comprados para él y, si es el contrato, los que están hoy en él, sin
 * repetir. Lo comprado para un anexo con cierre propio va en el del anexo.
 */
async function activosDe({ contratoId, anexoId }: TitularCierre): Promise<ActivoFila[]> {
  const base = { texto: "", propiedad: "todos" as const, donde: "todos", origen: "todos" };
  const [comprados, estan] = await Promise.all([
    cargarTodosLosActivos({ ...base, origen: contratoId }),
    anexoId ? Promise.resolve([] as ActivoFila[]) : cargarTodosLosActivos({ ...base, donde: contratoId }),
  ]);
  // Lo que ya estaba de antes (0173) no es del contrato: se ve en Activos, no en su cierre.
  const unicos = new Map([...comprados, ...estan].filter((a) => !a.previo && (a.origen === contratoId ? a.anexoOrigen : null) === anexoId).map((a) => [a.clave, a]));
  return [...unicos.values()].sort((a, b) => (a.fecha ?? "").localeCompare(b.fecha ?? ""));
}

/** Trae solo lo que piden las partes elegidas. Los finiquitos vienen con la ficha. */
export async function cargarDetalleCierre(
  titular: TitularCierre,
  partes: ParteInforme[],
  finiquitos: Finiquito[],
): Promise<DetalleCierre> {
  const { contratoId, anexoId } = titular;
  const quiere = (p: ParteInforme) => partes.includes(p);
  const [anexos, ciclos, egresos, servicios, personal, activos] = await Promise.all([
    // Si fallara, lo de los anexos se colaría en el contrato: mejor que el informe avise.
    cargarAnexos(contratoId),
    quiere("edp") ? cargarCiclo(contratoId) : Promise.resolve([] as Ciclo[]),
    quiere("gastos") ? cargarEgresosTerceros(contratoId) : Promise.resolve([] as EgresoTercero[]),
    quiere("gastos") ? cargarServicios(contratoId) : Promise.resolve([] as Servicio[]),
    quiere("sueldos") ? cargarPersonal(contratoId) : Promise.resolve([] as CostoPersonal[]),
    // Sin acceso a Activos (oficina_central.ver), la parte sale vacía en vez de romper el informe.
    quiere("activos") ? activosDe(titular).catch(() => [] as ActivoFila[]) : Promise.resolve([] as ActivoFila[]),
  ]);

  const esSuyo = (f: { contratoId: string | null; anexoId: string | null }) =>
    f.contratoId === contratoId && unidadDeAnexo(anexos, f.anexoId) === anexoId;
  const unidad = titular.nombre;

  const boletas = boletasDeHonorarios(servicios);
  const suyos = egresos.filter(esSuyo);
  const gastos = suyos.filter(cuenta).map((e) => filaInformeEgreso(e, boletas, unidad));

  return {
    ciclos: ciclos
      .filter(esSuyo)
      .sort((a, b) => a.periodo.localeCompare(b.periodo) || a.numero - b.numero || a.tipoEdp.localeCompare(b.tipoEdp)),
    gastos,
    gastosAnulados: suyos.length - gastos.length,
    personal: personal
      .filter(esSuyo)
      .map((p) => ({ ...p, unidad })),
    finiquitos: finiquitos
      .filter(esSuyo)
      .map((f) => ({ ...f, unidad })),
    activos,
  };
}
