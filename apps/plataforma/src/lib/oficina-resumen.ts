"use client";

import { cargarFiniquitos } from "./finiquitos";
import { cargarEgresosOficina, cargarNominasOficina } from "./oficina-central";

/**
 * Lo que gasta Oficina Central cada mes, en una línea: va aparte de los
 * contratos y no se mezcla con su resultado.
 */
export type MesOficina = {
  periodo: string;
  operativos: number;
  personal: number;
  finiquitos: number;
  activos: number;
};

const primero = (fecha: string) => `${fecha.slice(0, 7)}-01`;

export async function cargarResumenOficina(): Promise<MesOficina[]> {
  const [egresos, nominas, finiquitos] = await Promise.all([
    cargarEgresosOficina(),
    /* Quien no ve sueldos recibe la lista vacía, no un error. */
    cargarNominasOficina().catch(() => []),
    cargarFiniquitos("oficina").catch(() => []),
  ]);
  const meses = new Map<string, MesOficina>();
  const de = (periodo: string) => {
    let m = meses.get(periodo);
    if (!m)
      meses.set(periodo, (m = { periodo, operativos: 0, personal: 0, finiquitos: 0, activos: 0 }));
    return m;
  };
  for (const e of egresos) de(primero(e.fecha))[e.esActivo ? "activos" : "operativos"] += e.neto;
  for (const n of nominas) de(primero(n.periodo)).personal += n.costo_total;
  for (const f of finiquitos) de(primero(f.periodo)).finiquitos += f.total;
  return [...meses.values()].sort((a, b) => a.periodo.localeCompare(b.periodo));
}

export function sumarOficina(meses: MesOficina[], mes: string | null): MesOficina {
  const total: MesOficina = {
    periodo: mes ?? "",
    operativos: 0,
    personal: 0,
    finiquitos: 0,
    activos: 0,
  };
  for (const m of meses) {
    if (mes && m.periodo !== mes) continue;
    total.operativos += m.operativos;
    total.personal += m.personal;
    total.finiquitos += m.finiquitos;
    total.activos += m.activos;
  }
  return total;
}
