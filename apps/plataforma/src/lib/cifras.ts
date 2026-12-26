"use client";

import { anexoRaiz, cargarAnexos, etiquetaAnexo, type Anexo } from "./anexos";
import { cargarContratos } from "./contratos";
import { estaCerrado, type Contrato } from "./control-de-gestion";
import { diasDesde, diasHastaFecha } from "./formato";
import { todasLasFilas } from "./paginar";
import { supabase } from "./supabase";

/**
 * La cuenta única de Control de Gestión (0170).
 *
 * El Dashboard, Contratos y la ficha de cierre muestran estas cifras y ninguna
 * otra: si una pantalla sumara por su lado, tarde o temprano no calzarían.
 *
 *   venta vigente    monto base + adicionales. Se ingresa a mano en el contrato
 *   cobrado          estados de pago presentados (todos menos los rechazados)
 *   por cobrar       venta vigente − cobrado
 *   consumo          recursos humanos + compras + servicios + activos
 *   pagado           lo del consumo que ya se pagó
 *   por pagar        lo del consumo que falta pagar (pagado + por pagar = consumo)
 *   margen actual    cobrado − consumo
 *   queda            venta vigente − consumo: lo que deja el contrato cuando llegue
 *                    todo lo por cobrar. Cerrado, cobrado − consumo: ya no llega más
 *   utilidad         lo que queda. Se ve siempre; cobrar no la mueve, gastar sí. Los
 *                    activos son un dato aparte y suman solo si se marca: están a
 *                    valor de compra y al venderlos darían menos
 *
 * Todo neto de IVA. Una «unidad» es un contrato (sin lo de sus anexos) o un
 * anexo, que es un contrato más; sus adendas y adicionales van con él.
 */

export type Cifras = {
  cobrado: number;
  /** De lo cobrado (presentado), lo que el mandante ya pagó. */
  pagadoMandante: number;
  consumo: number;
  porPagar: number;
  /** Se le recupera al mandante: va aparte, no es consumo. */
  reembolsable: number;
  recursosHumanos: number;
  compras: number;
  servicios: number;
  activos: number;
  /** Dentro de recursos humanos. */
  finiquitos: number;
  finiquitosProyectados: number;
};

export const cifrasVacias = (): Cifras => ({
  cobrado: 0,
  pagadoMandante: 0,
  consumo: 0,
  porPagar: 0,
  reembolsable: 0,
  recursosHumanos: 0,
  compras: 0,
  servicios: 0,
  activos: 0,
  finiquitos: 0,
  finiquitosProyectados: 0,
});

export function sumarCifras(filas: Cifras[]): Cifras {
  const total = cifrasVacias();
  for (const f of filas) for (const k of Object.keys(total) as (keyof Cifras)[]) total[k] += f[k];
  return total;
}

/** Las cifras de una unidad en un mes ("2026-12-01"). */
export type FilaCifras = Cifras & { unidadId: string; periodo: string };

export type ActivosUnidad = {
  valor: number;
  cantidad: number;
  /** Activos que todavía no tienen valor cargado: no suman. */
  sinValor: number;
  /** Es un valor total anotado en el contrato, sin detalle. */
  anotado: boolean;
};

export type Unidad = {
  /** `<contrato>` o `<contrato>#<anexo>`. */
  id: string;
  contratoId: string;
  anexoId: string | null;
  nombre: string;
  /** Para un anexo, el nombre del contrato del que cuelga. */
  contrato: string;
  cliente: string;
  cerrado: boolean;
  /** Nulo: el contrato no lleva monto total (recurrente). */
  base: number | null;
  adicionales: number;
  cuantosAdicionales: number;
  ventaVigente: number | null;
  inicio: string | null;
  termino: string | null;
  activos: ActivosUnidad;
};

export type DatosCifras = { unidades: Unidad[]; filas: FilaCifras[] };
/** Con los contratos y anexos de los que salieron, para quien además los administra. */
export type DatosContratos = DatosCifras & { contratos: Contrato[]; anexos: Anexo[] };

export const idUnidad = (contratoId: string, anexoId: string | null) =>
  anexoId ? `${contratoId}#${anexoId}` : contratoId;

const sinActivos = (): ActivosUnidad => ({ valor: 0, cantidad: 0, sinValor: 0, anotado: false });

/**
 * Las unidades de unos contratos: cada contrato y cada uno de sus anexos
 * principales. Un adicional directo del contrato no es una unidad: ya está en
 * su monto vigente.
 */
export function armarUnidades(
  contratos: Contrato[],
  anexos: Anexo[],
  activos: Map<string, ActivosUnidad> = new Map(),
): Unidad[] {
  const unidades: Unidad[] = [];
  for (const c of contratos) {
    const nombre = c.nombreCorto || c.nombre;
    const suyos = anexos.filter((a) => a.contratoId === c.id);
    const raizDe = new Map(suyos.map((a) => [a.id, anexoRaiz(suyos, a.id)]));
    const principal = (id: string) => suyos.find((a) => a.id === id);
    const vigentes = suyos.filter((a) => a.estado === "vigente");
    unidades.push({
      id: c.id,
      contratoId: c.id,
      anexoId: null,
      nombre,
      contrato: nombre,
      cliente: c.cliente,
      cerrado: estaCerrado(c.vigencia),
      base: c.montoVigente === null ? null : c.montoVigente - c.montoAnexos,
      adicionales: c.montoAnexos,
      cuantosAdicionales: vigentes.filter((a) => principal(raizDe.get(a.id)!)?.sumaAlContrato)
        .length,
      ventaVigente: c.montoVigente,
      inicio: c.inicio,
      termino: c.terminoVigente,
      activos: activos.get(c.id) ?? sinActivos(),
    });

    for (const a of suyos) {
      if (raizDe.get(a.id) !== a.id || a.sumaAlContrato || a.estado === "anulado") continue;
      const colgados = vigentes.filter((x) => x.id !== a.id && raizDe.get(x.id) === a.id);
      // En negociación todavía no vende nada; su valor cuenta cuando queda vigente.
      const base = a.estado === "vigente" ? a.monto : 0;
      const adicionales = colgados.reduce((t, x) => t + x.monto, 0);
      const terminos = [a, ...colgados]
        .map((x) => x.nuevaFechaTermino)
        .filter((f): f is string => f !== null);
      const id = idUnidad(c.id, a.id);
      unidades.push({
        id,
        contratoId: c.id,
        anexoId: a.id,
        nombre: a.nombre?.trim() || etiquetaAnexo(a),
        contrato: nombre,
        cliente: c.cliente,
        // Se cierra solo, aparte de su contrato (0176). Si el contrato se canceló, no queda nada abierto.
        cerrado: a.cerradoEn !== null || c.vigencia === "cancelado",
        base,
        adicionales,
        cuantosAdicionales: colgados.length,
        ventaVigente: base + adicionales,
        inicio: a.inicio,
        termino: terminos.sort().at(-1) ?? null,
        activos: activos.get(id) ?? sinActivos(),
      });
    }
  }
  return unidades;
}

/** Trae las cifras de un contrato y sus anexos, o las de todos. */
export async function cargarCifras(contratoId?: string): Promise<DatosContratos> {
  const [contratos, anexos, mensuales, activos] = await Promise.all([
    cargarContratos(contratoId),
    cargarAnexos(contratoId),
    todasLasFilas((d, h) => {
      const q = supabase.from("cifras_mensuales").select("*");
      return (contratoId ? q.eq("contrato_id", contratoId) : q)
        .order("contrato_id")
        .order("periodo")
        .order("anexo_id", { nullsFirst: true })
        .range(d, h);
    }),
    /* Un extra: quien no ve Activos recibe la lista vacía, y un fallo no tumba el resto. */
    supabase
      .from("activos_por_unidad")
      .select("contrato_id, anexo_id, valor, cantidad, sin_valor, anotado"),
  ]);
  if (mensuales.error) throw new Error(mensuales.error.message);

  const deUnidad = new Map<string, ActivosUnidad>();
  for (const a of activos.error ? [] : (activos.data ?? [])) {
    deUnidad.set(idUnidad(a.contrato_id as string, (a.anexo_id as string | null) ?? null), {
      valor: Number(a.valor ?? 0),
      cantidad: Number(a.cantidad ?? 0),
      sinValor: Number(a.sin_valor ?? 0),
      anotado: a.anotado === true,
    });
  }

  const n = (f: Record<string, unknown>, k: string) => Number(f[k] ?? 0);
  const filas = (mensuales.data ?? []).map((f) => ({
    unidadId: idUnidad(f.contrato_id as string, (f.anexo_id as string | null) ?? null),
    periodo: ((f.periodo as string | null) ?? "").slice(0, 10),
    cobrado: n(f, "cobrado"),
    pagadoMandante: n(f, "pagado_mandante"),
    consumo: n(f, "consumo"),
    porPagar: n(f, "por_pagar"),
    reembolsable: n(f, "reembolsable"),
    recursosHumanos: n(f, "recursos_humanos"),
    compras: n(f, "compras"),
    servicios: n(f, "servicios"),
    activos: n(f, "activos"),
    finiquitos: n(f, "finiquitos"),
    finiquitosProyectados: n(f, "finiquitos_proyectados"),
  }));
  return { unidades: armarUnidades(contratos, anexos, deUnidad), filas, contratos, anexos };
}

/* ── Una unidad (o varias), lista para mostrar ────────────────────────────── */

export type Resultado = Cifras & {
  /** Siempre a la fecha. Nulo si ninguna unidad lleva monto total. */
  ventaVigente: number | null;
  base: number;
  adicionales: number;
  /** Siempre a la fecha: venta vigente − todo lo cobrado. */
  porCobrar: number | null;
  /** Lo por cobrar de lo que sigue abierto. A un contrato cerrado ya no le llega nada. */
  porLlegar: number;
  /** Siempre a la fecha: todo lo que se debe, aunque se mire un mes. */
  porPagarTotal: number;
  pagado: number;
  margen: number;
  /** Sobre lo cobrado. Nulo si todavía no se cobra nada. */
  margenPct: number | null;
  activosCapitalizados: ActivosUnidad;
};

/**
 * El resultado de unas unidades, a la fecha o de un mes. Al mirar un mes, lo
 * cobrado y lo consumido son de ese mes; la venta vigente, lo por cobrar y lo
 * por pagar siguen a la fecha (no son de ningún mes en particular).
 */
export function resultadoDe(
  unidades: Unidad[],
  filas: FilaCifras[],
  mes: string | null = null,
): Resultado {
  const ids = new Set(unidades.map((u) => u.id));
  const todas = filas.filter((f) => ids.has(f.unidadId));
  const c = sumarCifras(mes ? todas.filter((f) => f.periodo === mes) : todas);

  /* Lo por cobrar se mide solo donde hay monto total: a un contrato recurrente
     no se le puede restar lo cobrado de una venta que no existe. */
  const conMonto = unidades.filter((u) => u.ventaVigente !== null);
  const idsConMonto = new Set(conMonto.map((u) => u.id));
  const ventaVigente =
    conMonto.length > 0 ? conMonto.reduce((t, u) => t + (u.ventaVigente ?? 0), 0) : null;
  const cobradoConMonto = todas
    .filter((f) => idsConMonto.has(f.unidadId))
    .reduce((t, f) => t + f.cobrado, 0);

  const abiertas = new Set(conMonto.filter((u) => !u.cerrado).map((u) => u.id));
  const porLlegar =
    conMonto.reduce((t, u) => t + (u.cerrado ? 0 : (u.ventaVigente ?? 0)), 0) -
    todas.reduce((t, f) => t + (abiertas.has(f.unidadId) ? f.cobrado : 0), 0);

  const activos = sinActivos();
  for (const u of unidades) {
    activos.valor += u.activos.valor;
    activos.cantidad += u.activos.cantidad;
    activos.sinValor += u.activos.sinValor;
    activos.anotado ||= u.activos.anotado;
  }

  const margen = c.cobrado - c.consumo;
  return {
    ...c,
    ventaVigente,
    base: conMonto.reduce((t, u) => t + (u.base ?? 0), 0),
    adicionales: conMonto.reduce((t, u) => t + u.adicionales, 0),
    porCobrar: ventaVigente === null ? null : ventaVigente - cobradoConMonto,
    porLlegar,
    porPagarTotal: todas.reduce((t, f) => t + f.porPagar, 0),
    pagado: c.consumo - c.porPagar,
    margen,
    margenPct: c.cobrado > 0 ? (margen / c.cobrado) * 100 : null,
    activosCapitalizados: activos,
  };
}

/** Lo que deja el contrato: su venta menos lo gastado. Con cifras de todos los meses, no de uno. */
export const quedaDe = (r: Pick<Resultado, "margen" | "porLlegar">) => r.margen + r.porLlegar;

/** Lo que queda y, solo si se pide, más los activos a valor de compra. */
export const utilidadDe = (
  r: Pick<Resultado, "margen" | "porLlegar" | "activosCapitalizados">,
  conActivos: boolean,
) => quedaDe(r) + (conActivos ? r.activosCapitalizados.valor : 0);

/**
 * Qué parte de lo que entra es utilidad: de la venta vigente o, en un contrato
 * cerrado o sin monto total, de lo cobrado. Nulo si no entra nada.
 */
export function textoUtilidadPct(
  r: Pick<Resultado, "cobrado" | "porLlegar">,
  utilidad: number,
  cerrado: boolean,
): string | null {
  const entra = r.cobrado + r.porLlegar;
  if (entra <= 0) return null;
  const pct = (utilidad / entra) * 100;
  const texto = pct.toLocaleString("es-CL", { minimumFractionDigits: 1, maximumFractionDigits: 1 });
  return `${texto}% de ${cerrado || r.porLlegar === 0 ? "lo cobrado" : "la venta"}`;
}

/** Verde si se gana, rojo si se pierde. */
export const tonoUtilidad = (utilidad: number) =>
  utilidad > 0 ? "text-exito" : utilidad < 0 ? "text-peligro" : "text-ink";

/** Mientras algo siga abierto cuenta con lo que falta cobrar; con todo cerrado, es la final. */
export const tituloUtilidad = (cerrado: boolean) => (cerrado ? "Utilidad final" : "Utilidad con todo cobrado");

/** Cuántos días lleva y cuántos dura. Nulos si falta una fecha. */
export function plazoDe(
  u: Pick<Unidad, "inicio" | "termino">,
  referencia = new Date(),
): { transcurridos: number | null; total: number | null } {
  if (!u.inicio) return { transcurridos: null, total: null };
  const lleva = -diasHastaFecha(u.inicio, referencia);
  const total = u.termino ? diasHastaFecha(u.termino, referencia) + lleva : null;
  return { transcurridos: Math.max(0, lleva), total };
}

/** Las cuatro partes del consumo, siempre en el mismo orden. */
export const partesDelConsumo: {
  id: "recursosHumanos" | "compras" | "servicios" | "activos";
  titulo: string;
}[] = [
  { id: "recursosHumanos", titulo: "Recursos humanos" },
  { id: "compras", titulo: "Compras" },
  { id: "servicios", titulo: "Servicios" },
  { id: "activos", titulo: "Activos" },
];

/** "185 de 243 días" · "Terminó hace 12 días". */
export function textoPlazo(u: Pick<Unidad, "inicio" | "termino">): string {
  const { transcurridos, total } = plazoDe(u);
  const pasado = u.termino ? diasDesde(u.termino) : 0;
  if (transcurridos === null)
    return pasado > 0
      ? `Terminó hace ${pasado} ${pasado === 1 ? "día" : "días"}`
      : "Sin fecha de inicio";
  if (total === null) return `${transcurridos} días, sin fecha de término`;
  return pasado > 0
    ? `${total} días de plazo · terminó hace ${pasado}`
    : `${transcurridos} de ${total} días`;
}
