import type { EgresoTercero } from "./egresos";
import { todasLasFilas } from "./paginar";
import { supabase } from "./supabase";

/**
 * En qué se gastó cada egreso, con las mismas partes del consumo que muestra el
 * Dashboard: compras, servicios y activos.
 *
 * No es lo mismo que cómo se cargó. Un arriendo de maquinaria comprado con orden
 * de compra es un servicio aunque su origen sea una OC, y una misma orden puede
 * llevar un poco de cada cosa. Por eso sale de las líneas de costo, que es de
 * donde salen las cifras del Dashboard, y no del origen de la fila.
 */
export type Gasto = "compras" | "servicios" | "activos" | "reembolsable";
export type Partes = Partial<Record<Gasto, number>>;

export const gastos: { id: Gasto; titulo: string }[] = [
  { id: "compras", titulo: "Compras" },
  { id: "servicios", titulo: "Servicios" },
  { id: "activos", titulo: "Activos" },
  { id: "reembolsable", titulo: "Reembolsable" },
];

/** Una OC sale en una fila por mes de costo; lo demás, en una por contrato. */
const claveOrden = (ordenId: string, periodo: string) => `orden:${ordenId}|${periodo.slice(0, 7)}`;
const claveDe = (e: Pick<EgresoTercero, "origen" | "id" | "ordenId" | "contratoId" | "periodo">) =>
  e.origen === "orden" ? claveOrden(e.ordenId ?? e.id, e.periodo) : `${e.origen}:${e.id}|${e.contratoId}`;

export type LineaCosto = {
  id: string;
  contrato_id: string;
  familia: string;
  periodo: string;
  tipo: string;
  neto: number;
  es_activo: boolean;
  origen: string;
  orden_id: string | null;
  compra_id: string | null;
};

/** `facturaDe`: la compra que cobra cada línea que no la trae anotada. */
export function agruparPartes(lineas: LineaCosto[], facturaDe: Map<string, string>): Map<string, Partes> {
  const mapa = new Map<string, Partes>();
  for (const l of lineas) {
    const clave =
      l.origen === "servicio" ? `servicio:${l.id}|${l.contrato_id}`
      : l.origen === "item" && l.orden_id ? claveOrden(l.orden_id, l.periodo)
      : `compra:${l.compra_id ?? facturaDe.get(l.id) ?? l.id}|${l.contrato_id}`;
    const gasto: Gasto =
      l.tipo === "reembolsable" ? "reembolsable" : l.es_activo ? "activos" : l.familia === "servicios" ? "servicios" : "compras";
    const partes = mapa.get(clave) ?? {};
    partes[gasto] = (partes[gasto] ?? 0) + Number(l.neto);
    mapa.set(clave, partes);
  }
  return mapa;
}

export async function cargarPartesDeEgresos(): Promise<Map<string, Partes>> {
  const [lineas, facturas] = await Promise.all([
    todasLasFilas<LineaCosto>((d, h) =>
      supabase
        .from("costos_unificados")
        .select("id, contrato_id, familia, periodo, tipo, neto, es_activo, origen, orden_id, compra_id")
        .in("origen", ["item", "compra", "servicio"])
        .order("origen").order("id").order("contrato_id")
        .range(d, h),
    ),
    todasLasFilas<{ item_id: string; compra_id: string }>((d, h) =>
      supabase
        .from("factura_items")
        .select("item_id, compra_id, items_compra!inner(orden_id)")
        .is("items_compra.orden_id", null)
        .order("item_id").order("compra_id")
        .range(d, h),
    ),
  ]);
  const error = lineas.error ?? facturas.error;
  if (error) throw new Error(error.message);
  return agruparPartes(lineas.data ?? [], new Map((facturas.data ?? []).map((f) => [f.item_id, f.compra_id])));
}

/** Las partes de una fila. Lo que no tiene líneas (una anulada) va por cómo se cargó. */
export function partesDe(e: EgresoTercero, mapa: Map<string, Partes>): Partes {
  const partes = mapa.get(claveDe(e));
  if (partes) return partes;
  const gasto: Gasto = e.tipo === "reembolsable" ? "reembolsable" : e.tipo === "activo" ? "activos" : e.origen === "servicio" ? "servicios" : "compras";
  return { [gasto]: e.neto };
}

/**
 * La fila con solo lo que tiene de ese gasto; nulo si no tiene nada. En una orden
 * con materiales y arriendo, mirar «Servicios» cuenta el arriendo y no la orden
 * entera; lo facturado y pagado se reparte en la misma proporción.
 */
export function soloGasto(e: EgresoTercero, mapa: Map<string, Partes>, gasto: Gasto): EgresoTercero | null {
  const partes = partesDe(e, mapa);
  const neto = partes[gasto];
  if (neto === undefined) return null;
  if (Object.keys(partes).length === 1 || e.neto === 0) return e;
  const f = neto / e.neto;
  const parte = (n: number) => Math.round(n * f);
  return {
    ...e,
    neto,
    iva: parte(e.iva),
    total: neto + parte(e.iva),
    netoRecibido: parte(e.netoRecibido),
    netoFacturado: parte(e.netoFacturado),
    totalFacturado: parte(e.totalFacturado),
    totalPagado: parte(e.totalPagado),
    netoEntero: e.neto,
  };
}

/** Las órdenes que tienen algo de ese gasto, por id. */
export function ordenesConGasto(mapa: Map<string, Partes>, gasto: Gasto): Set<string> {
  const ids = new Set<string>();
  for (const [clave, partes] of mapa) {
    if (clave.startsWith("orden:") && partes[gasto] !== undefined) ids.add(clave.slice(6, clave.lastIndexOf("|")));
  }
  return ids;
}
