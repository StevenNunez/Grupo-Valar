"use client";

import { traerTodo } from "./paginar";
import { supabase } from "./supabase";
import type { EstadoOrden } from "./ordenes";
import { armarZip, nombreSeguro, type ArchivoZip } from "./zip";

/**
 * Informe de órdenes de compra: cuántas OC emitió cada persona, por cuánto y en
 * qué —por contrato y por categoría—, en el período que se elija.
 *
 * «Quién la emitió» es quien la creó en la plataforma (`creado_por`), no el
 * nombre que se escribe como emisor en el PDF: es lo que no se puede editar a
 * mano. Los montos son los de la OC tal como se emitió, ítem por ítem (neto y
 * su IVA), en pesos; una OC en UF ya guarda sus precios convertidos.
 */

export type FiltrosInforme = {
  /** AAAA-MM-DD, ambos incluidos. */
  desde: string;
  hasta: string;
  /** Id de la persona que la creó, o vacío para todas. */
  emisor: string;
  /** Id del contrato (o `OFICINA`), o vacío para todos. */
  contrato: string;
  /** Parte del nombre o del RUT del proveedor. */
  proveedor: string;
  estados: EstadoOrden[];
};

/** Lo que cuenta como OC hecha: ni los borradores ni las anuladas. */
export const ESTADOS_EMITIDOS: EstadoOrden[] = ["emitida", "parcial", "recibida", "cerrada"];

export type LineaInforme = {
  itemId: string;
  descripcion: string;
  cantidad: number;
  unidad: string;
  precioUnitario: number;
  categoria: string;
  neto: number;
  iva: number;
};

export type OrdenInforme = {
  id: string;
  numero: string;
  fecha: string;
  proveedor: string;
  rutProveedor: string;
  contratoId: string;
  estado: EstadoOrden;
  condicionesPago: string;
  emisorId: string | null;
  /** Nombre de quien la creó; si no se sabe, el emisor escrito en la OC. */
  emisor: string;
  neto: number;
  iva: number;
  total: number;
  lineas: LineaInforme[];
};

export type Persona = { id: string; nombre: string };

const TROZO = 150;

export async function cargarPersonas(): Promise<Persona[]> {
  const { data, error } = await supabase.from("perfiles").select("id, nombre").order("nombre");
  if (error) throw new Error(error.message);
  return ((data ?? []) as { id: string; nombre: string | null }[])
    .filter((p) => p.nombre)
    .map((p) => ({ id: p.id, nombre: p.nombre as string }));
}

/** Saca lo que rompería el filtro de PostgREST. */
const limpiar = (t: string) => t.replace(/[,()*%\\"]/g, " ").replace(/\s+/g, " ").trim();

type FilaOrden = {
  id: string; numero: string; fecha_emision: string; proveedor: string; rut_proveedor: string | null;
  contrato_id: string; estado: EstadoOrden; condiciones_pago: string | null;
  creado_por: string | null; emisor_nombre: string | null;
};

type FilaItem = {
  id: string; orden_id: string; descripcion: string; cantidad: number; unidad: string | null;
  precio_unitario: number; neto: number | null; iva: number | null;
  categoria_id: string | null; categoria_oficina: string | null;
};

export async function cargarInformeOrdenes(f: FiltrosInforme): Promise<OrdenInforme[]> {
  if (f.estados.length === 0) return [];
  const proveedor = limpiar(f.proveedor);

  const ordenes = await traerTodo<FilaOrden>((d, h) => {
    let q = supabase
      .from("ordenes_compra_proveedor")
      .select("id, numero, fecha_emision, proveedor, rut_proveedor, contrato_id, estado, condiciones_pago, creado_por, emisor_nombre")
      .gte("fecha_emision", f.desde)
      .lte("fecha_emision", f.hasta)
      .in("estado", f.estados);
    if (f.emisor) q = q.eq("creado_por", f.emisor);
    if (f.contrato) q = q.eq("contrato_id", f.contrato);
    if (proveedor) q = q.or(`proveedor.ilike.*${proveedor}*,rut_proveedor.ilike.*${proveedor}*`);
    return q.order("fecha_emision").order("numero").order("id").range(d, h) as unknown as PromiseLike<{
      data: FilaOrden[] | null;
      error: { message: string } | null;
    }>;
  });
  if (ordenes.length === 0) return [];

  // Los ítems, de a trozos: una URL con mil ids no pasa.
  const ids = ordenes.map((o) => o.id);
  const items: FilaItem[] = [];
  for (let i = 0; i < ids.length; i += TROZO) {
    const trozo = ids.slice(i, i + TROZO);
    items.push(
      ...(await traerTodo<FilaItem>(
        (d, h) =>
          supabase
            .from("items_compra")
            .select("id, orden_id, descripcion, cantidad, unidad, precio_unitario, neto, iva, categoria_id, categoria_oficina")
            .in("orden_id", trozo)
            .order("id")
            .range(d, h) as unknown as PromiseLike<{ data: FilaItem[] | null; error: { message: string } | null }>,
      )),
    );
  }

  const idsCategoria = [...new Set(items.map((i) => i.categoria_id).filter((x): x is string => !!x))];
  const idsPersona = [...new Set(ordenes.map((o) => o.creado_por).filter((x): x is string => !!x))];
  const [categorias, oficina, personas] = await Promise.all([
    idsCategoria.length
      ? supabase.from("categorias_costo").select("id, nombre").in("id", idsCategoria)
      : Promise.resolve({ data: [], error: null }),
    // Las categorías de Oficina Central (0110) son un extra: sin ellas sale el código.
    supabase.from("categorias_oficina").select("id, titulo"),
    idsPersona.length
      ? supabase.from("perfiles").select("id, nombre").in("id", idsPersona)
      : Promise.resolve({ data: [], error: null }),
  ]);
  const nombreCategoria = new Map(((categorias.data ?? []) as { id: string; nombre: string }[]).map((c) => [c.id, c.nombre]));
  const nombreOficina = new Map(((oficina.data ?? []) as { id: string; titulo: string }[]).map((c) => [c.id, c.titulo]));
  const nombrePersona = new Map(((personas.data ?? []) as { id: string; nombre: string | null }[]).map((p) => [p.id, p.nombre ?? ""]));

  const lineasPorOrden = new Map<string, LineaInforme[]>();
  for (const i of items) {
    const cantidad = Number(i.cantidad);
    const neto = i.neto === null ? Math.round(cantidad * Number(i.precio_unitario)) : Number(i.neto);
    const categoria = i.categoria_oficina
      ? nombreOficina.get(i.categoria_oficina) ?? i.categoria_oficina
      : (i.categoria_id && nombreCategoria.get(i.categoria_id)) || "Sin categoría";
    const lista = lineasPorOrden.get(i.orden_id) ?? [];
    lista.push({
      itemId: i.id,
      descripcion: i.descripcion,
      cantidad,
      unidad: i.unidad ?? "",
      precioUnitario: Number(i.precio_unitario),
      categoria,
      neto,
      iva: Number(i.iva ?? 0),
    });
    lineasPorOrden.set(i.orden_id, lista);
  }

  return ordenes.map((o) => {
    const lineas = lineasPorOrden.get(o.id) ?? [];
    const neto = lineas.reduce((t, l) => t + l.neto, 0);
    const iva = lineas.reduce((t, l) => t + l.iva, 0);
    return {
      id: o.id,
      numero: o.numero,
      fecha: o.fecha_emision,
      proveedor: o.proveedor,
      rutProveedor: o.rut_proveedor ?? "",
      contratoId: o.contrato_id,
      estado: o.estado,
      condicionesPago: o.condiciones_pago ?? "",
      emisorId: o.creado_por,
      emisor: (o.creado_por && nombrePersona.get(o.creado_por)) || o.emisor_nombre || "Sin registro",
      neto,
      iva,
      total: neto + iva,
      lineas,
    };
  });
}

/* ── Agrupaciones ─────────────────────────────────────────────────────────── */

export type Grupo = { clave: string; ordenes: number; neto: number; total: number };

/** Suma por OC (emisor, contrato, proveedor): cada OC cuenta una vez. */
export function agruparOrdenes(ordenes: OrdenInforme[], clave: (o: OrdenInforme) => string): Grupo[] {
  const m = new Map<string, Grupo>();
  for (const o of ordenes) {
    const k = clave(o);
    const g = m.get(k) ?? { clave: k, ordenes: 0, neto: 0, total: 0 };
    g.ordenes += 1;
    g.neto += o.neto;
    g.total += o.total;
    m.set(k, g);
  }
  return [...m.values()].sort((a, b) => b.neto - a.neto);
}

/**
 * Suma por categoría: va por ítem, porque una OC puede traer materiales y
 * fletes a la vez. `ordenes` cuenta en cuántas OC aparece la categoría.
 */
export function agruparPorCategoria(ordenes: OrdenInforme[]): Grupo[] {
  const m = new Map<string, Grupo & { ids: Set<string> }>();
  for (const o of ordenes) {
    for (const l of o.lineas) {
      const g = m.get(l.categoria) ?? { clave: l.categoria, ordenes: 0, neto: 0, total: 0, ids: new Set<string>() };
      g.ids.add(o.id);
      g.neto += l.neto;
      g.total += l.neto + l.iva;
      m.set(l.categoria, g);
    }
  }
  return [...m.values()].map(({ ids, ...g }) => ({ ...g, ordenes: ids.size })).sort((a, b) => b.neto - a.neto);
}

/* ── El ZIP con los PDF ───────────────────────────────────────────────────── */

const SIMULTANEAS = 3;

/**
 * Baja el PDF de cada OC (el mismo que recibe el proveedor, con la firma de
 * quien la emitió) y los junta en un ZIP. De a tres a la vez, para no ahogar
 * al servidor. Las que fallan no detienen el resto: van en la lista de errores.
 */
export async function zipDeOrdenes(
  ordenes: OrdenInforme[],
  alAvanzar: (hechas: number, total: number) => void,
  cancelado: () => boolean,
): Promise<{ zip: Blob | null; fallidas: string[] }> {
  const { data } = await supabase.auth.getSession();
  const t = data.session?.access_token;
  if (!t) throw new Error("La sesión expiró. Vuelve a ingresar.");

  const archivos: (ArchivoZip | null)[] = new Array(ordenes.length).fill(null);
  const fallidas: string[] = [];
  let siguiente = 0;
  let hechas = 0;

  const trabajar = async () => {
    while (siguiente < ordenes.length && !cancelado()) {
      const i = siguiente++;
      const o = ordenes[i];
      try {
        const r = await fetch(`/api/ordenes/${encodeURIComponent(o.id)}/pdf/?firma=emisor`, {
          headers: { Authorization: `Bearer ${t}` },
        });
        if (!r.ok) throw new Error(await r.text());
        archivos[i] = {
          nombre: `${nombreSeguro(`${o.numero} - ${o.proveedor}`)}.pdf`,
          datos: new Uint8Array(await r.arrayBuffer()),
        };
      } catch {
        fallidas.push(o.numero);
      }
      hechas += 1;
      alAvanzar(hechas, ordenes.length);
    }
  };

  await Promise.all(Array.from({ length: Math.min(SIMULTANEAS, ordenes.length) }, trabajar));
  if (cancelado()) return { zip: null, fallidas };

  const listos = archivos.filter((a): a is ArchivoZip => a !== null);
  // Dos OC con el mismo número y proveedor (distinto contrato) no pueden pisarse en el ZIP.
  const usados = new Map<string, number>();
  for (const a of listos) {
    const n = usados.get(a.nombre) ?? 0;
    usados.set(a.nombre, n + 1);
    if (n > 0) a.nombre = a.nombre.replace(/\.pdf$/, ` (${n + 1}).pdf`);
  }
  return { zip: listos.length ? armarZip(listos) : null, fallidas: fallidas.sort() };
}

export function bajarArchivo(blob: Blob, nombre: string) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = nombre;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 2000);
}
