import "server-only";

import type { SupabaseClient } from "@supabase/supabase-js";
import { PagnolNoConfigurado } from "./client";
import { mensajeEscritura } from "./recepcion";
import { esCentral, panolDelContrato, type PanolDePagnol } from "./panoles";

/**
 * Fase 5 · B del contrato con Pagnol (docs/integracion-pagnol-valar.md):
 * una OC enviada al proveedor se ANUNCIA a Pagnol como compra esperada
 * (`POST /compras-esperadas`) y el pañolero la recibe allá.
 *
 *   enviar la OC              → se anuncia (solo si la empresa recibe en Pagnol)
 *   cambiar la OC             → PATCH mientras se pueda; Pagnol rechaza con 409
 *                               bajar una línea por debajo de lo ya recibido
 *   anular la OC              → PATCH { cancelar: true } (lo recibido se queda)
 *
 * Solo viajan las líneas que son del catálogo de Pagnol (`pagnol_material_id`).
 * La referencia de cada línea es `valar:oc:<id de la OC>:item:<id de la línea>`:
 * Pagnol le agrega `:unidad:<n>` o `:recepcion:<k>` a lo que crea. El prefijo
 * `valar:compra:` es de las compras directas y no se usa acá.
 *
 * El anuncio se anota en `ordenes_pagnol` ANTES de mandarlo, con su
 * `Idempotency-Key`; si algo falla queda en error y el reintento usa la misma.
 *
 * Los tipos de `/compras-esperadas` aún no están en `schema.d.ts` (sale de
 * `npm run gen:pagnol` cuando Pagnol despliegue la fase): por eso este módulo
 * habla con `fetch` y declara abajo lo poco que lee.
 */

const ESPERA_MAXIMA_MS = 8_000;

export type EstadoAnuncio = "pendiente" | "anunciada" | "cancelada" | "error";

export type AnuncioDeOrden = {
  estado: EstadoAnuncio | "sin_anunciar";
  panolId: string | null;
  pagnolCompraId: string | null;
  error: string | null;
  anunciadaEn: string | null;
};

/** `es_activo`: comprada como activo. Pagnol crea una ficha por unidad al recibirla. */
type LineaAnunciada = { item_id: string; external_ref: string; cantidad: number; es_activo?: boolean };

type Orden = {
  id: string;
  numero: string;
  contrato_id: string;
  estado: string;
  proveedor_id: string | null;
  fecha_requerida: string | null;
};

type ItemOrden = { id: string; tipo: string | null; descripcion: string; unidad: string; cantidad: number; cantidad_cerrada: number; cantidad_recibida: number; precio_unitario: number; pagnol_material_id: string | null };

type Fila = {
  pagnol_compra_id: string | null;
  panol_id: string | null;
  estado: EstadoAnuncio;
  idempotency_key: string;
  lineas: LineaAnunciada[];
  fecha_estimada: string | null;
  error: string | null;
  anunciada_en: string | null;
};

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const refDeLinea = (ordenId: string, itemId: string) => `valar:oc:${ordenId}:item:${itemId}`;

/* ── La llamada a Pagnol ──────────────────────────────────────────────────── */

async function llamarPagnol(metodo: "GET" | "POST" | "PATCH", ruta: string, cuerpo: unknown, llave?: string) {
  const baseUrl = process.env.PAGNOL_API_URL;
  const apiKey = process.env.PAGNOL_API_KEY;
  if (!baseUrl || !apiKey) throw new PagnolNoConfigurado("Faltan PAGNOL_API_URL o PAGNOL_API_KEY en las variables del servidor.");
  const r = await fetch(`${baseUrl}${ruta}`, {
    method: metodo,
    headers: { Authorization: `Bearer ${apiKey}`, "Content-Type": "application/json", ...(llave ? { "Idempotency-Key": llave } : {}) },
    ...(metodo === "GET" ? {} : { body: JSON.stringify(cuerpo) }),
    signal: AbortSignal.timeout(ESPERA_MAXIMA_MS),
    cache: "no-store",
  });
  let json: unknown;
  try {
    json = await r.json();
  } catch {
    json = undefined;
  }
  return { estado: r.status, json };
}

/** El motivo, en claro, de un rechazo de Pagnol al anunciar o corregir. */
function motivoDeRechazo(estado: number, json: unknown) {
  const propio = (json as { error?: { message?: string } } | undefined)?.error?.message;
  if (estado === 409 && propio) return propio;
  if (estado === 403) return "La llave de Pagnol no tiene permiso para compras (compras:write).";
  return mensajeEscritura(estado, json);
}

/* ── Que lo comprado exista en el catálogo de Pagnol ──────────────────────── */

const normalizar = (t: string) => t.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase().replace(/\s+/g, " ").trim();

const UNIDAD_PAGNOL: Record<string, string> = { un: "Unidad", u: "Unidad", m: "Metro", kg: "Kilo", lt: "Litro", l: "Litro", par: "Par", cj: "Caja", rollo: "Rollo", set: "Set", gl: "Galón" };

/** Pagnol acepta nombres de hasta 200 caracteres. Una descripción larga (con
 *  dimensiones, materialidad…) se corta en su primera frase, o en una palabra;
 *  el texto completo viaja como `descripcion` del material. */
const LARGO_NOMBRE = 200;
function nombreDeMaterial(texto: string) {
  if (texto.length <= LARGO_NOMBRE) return texto;
  const frase = texto.search(/[.;]\s/);
  if (frase >= 3 && frase < LARGO_NOMBRE) return texto.slice(0, frase).trim();
  const corte = texto.lastIndexOf(" ", LARGO_NOMBRE - 1);
  return `${texto.slice(0, corte > 40 ? corte : LARGO_NOMBRE - 1).trim()}…`;
}

/**
 * La línea de la OC apunta a un material de Pagnol: se busca uno con el mismo
 * nombre y, si no hay, se crea. Así el pañolero encuentra la compra lista para
 * recibir y no hay que cargar el catálogo a mano antes de comprar.
 */
async function materialParaLinea(item: ItemOrden): Promise<{ id: string } | { error: string }> {
  const texto = item.descripcion.replace(/\s+/g, " ").trim();
  const nombre = nombreDeMaterial(texto);
  try {
    const busqueda = await llamarPagnol("GET", `/materiales?q=${encodeURIComponent(nombre)}&limit=20`, undefined);
    if (busqueda.estado === 200) {
      const lista = (busqueda.json as { data?: { id: string; nombre: string; activo: boolean }[] } | undefined)?.data ?? [];
      const igual = lista.find((m) => m.activo && normalizar(m.nombre) === normalizar(nombre));
      if (igual) return { id: igual.id };
    }
    const ref = `valar:linea:${item.id}`;
    const creado = await llamarPagnol(
      "POST",
      "/materiales",
      {
        nombre,
        ...(nombre !== texto ? { descripcion: texto.slice(0, 1000) } : {}),
        unidad_medida: UNIDAD_PAGNOL[item.unidad.trim().toLowerCase()] ?? (item.unidad.trim().slice(0, 40) || "Unidad"),
        external_ref: ref,
      },
      crypto.randomUUID(),
    );
    const id = (creado.json as { id?: string } | undefined)?.id;
    if ((creado.estado === 200 || creado.estado === 201) && id) return { id };
    return { error: motivoDeRechazo(creado.estado, creado.json) };
  } catch (e) {
    return { error: mensajeEscritura(null, undefined, e) };
  }
}

/* ── Lectura en Valar ─────────────────────────────────────────────────────── */

async function leerOrden(sb: SupabaseClient, ordenId: string) {
  const { data: orden, error } = await sb
    .from("ordenes_compra_proveedor")
    .select("id, numero, contrato_id, estado, proveedor_id, fecha_requerida")
    .eq("id", ordenId)
    .maybeSingle();
  if (error) throw new Error(error.message);
  if (!orden) return null;
  const { data: items, error: errItems } = await sb
    .from("items_compra")
    .select("id, tipo, descripcion, unidad, cantidad, cantidad_cerrada, cantidad_recibida, precio_unitario, pagnol_material_id")
    .eq("orden_id", ordenId)
    .order("id");
  if (errItems) throw new Error(errItems.message);
  /* Lo recibido en Valar (no lo que llegó de Pagnol): eso Pagnol ya no lo
     espera. Incluye lo recibido fuera del ciclo normal (0130). */
  const { data: recibidas, error: errRec } = await sb
    .from("recepciones")
    .select("recepcion_items(item_id, cantidad)")
    .eq("orden_id", ordenId)
    .neq("origen", "pagnol");
  if (errRec) throw new Error(errRec.message);
  const recibidoEnValar = new Map<string, number>();
  for (const r of (recibidas ?? []) as unknown as { recepcion_items: { item_id: string; cantidad: number }[] }[]) {
    for (const l of r.recepcion_items ?? []) recibidoEnValar.set(l.item_id, (recibidoEnValar.get(l.item_id) ?? 0) + Number(l.cantidad));
  }
  return { orden: orden as Orden, items: (items ?? []) as unknown as ItemOrden[], recibidoEnValar };
}

async function filaDe(sb: SupabaseClient, ordenId: string): Promise<Fila | null> {
  const { data, error } = await sb
    .from("ordenes_pagnol")
    .select("pagnol_compra_id, panol_id, estado, idempotency_key, lineas, fecha_estimada, error, anunciada_en")
    .eq("orden_id", ordenId)
    .maybeSingle();
  if (error) throw new Error(error.message);
  return (data as Fila | null) ?? null;
}

/** El modo de recepción de la empresa de quien llama. */
export async function modoDeRecepcion(sb: SupabaseClient): Promise<"externa" | "pagnol"> {
  const { data: empresa } = await sb.rpc("empresa_actual");
  if (typeof empresa !== "string") return "externa";
  const { data } = await sb.from("empresas").select("pagnol_recepcion").eq("id", empresa).maybeSingle();
  return data?.pagnol_recepcion === "pagnol" ? "pagnol" : "externa";
}

/** El último pañol que se usó en el contrato: sirve de propuesta. */
async function panolHabitual(sb: SupabaseClient, contratoId: string) {
  const { data } = await sb
    .from("ordenes_pagnol")
    .select("panol_id")
    .eq("contrato_id", contratoId)
    .not("panol_id", "is", null)
    .order("anunciada_en", { ascending: false, nullsFirst: false })
    .limit(1)
    .maybeSingle();
  return (data?.panol_id as string | null) ?? null;
}

/**
 * A qué pañol va la OC cuando nadie lo eligió. El pañol de una compra en Pagnol
 * es su DESTINO: logística la recibe igual en Oficina Central (pañol de paso) y
 * desde ahí la entrega al pañol de la faena, que acusa recibo. En orden:
 *   1. el pañol de Pagnol que atiende este contrato, buscado por su código
 *      (la llave común de los dos sistemas); si hay más de uno, el de faena;
 *   2. el último que se usó en este contrato;
 *   3. Oficina Central, avisando que el contrato no tiene pañol: lo recibido se
 *      quedaría ahí sin destino (pasó con Lince y Finning, 08-12-2026).
 */
async function panolPropuesto(sb: SupabaseClient, contratoId: string): Promise<{ id: string; aviso: string | null } | null> {
  let panoles: PanolDePagnol[] = [];
  try {
    const r = await llamarPagnol("GET", "/panoles?limit=100", undefined);
    if (r.estado === 200) panoles = ((r.json as { data?: PanolDePagnol[] } | undefined)?.data ?? []).filter((p) => p.activo);
  } catch {
    panoles = [];
  }

  const delContrato = panolDelContrato(panoles, contratoId);
  if (delContrato) return { id: delContrato.id, aviso: null };

  const habitual = await panolHabitual(sb, contratoId);
  const central = panoles.find(esCentral);
  const sinPanol =
    contratoId === "OFICINA"
      ? null
      : `El contrato ${contratoId} no tiene pañol en Pagnol: lo que se reciba se queda en Oficina Central. Créale su pañol en Pagnol y esta orden se puede redirigir.`;
  if (habitual) return { id: habitual, aviso: habitual === central?.id ? sinPanol : null };
  if (central) return { id: central.id, aviso: sinPanol };
  return null;
}

/**
 * Deja anotado por qué no se pudo anunciar, para que la orden muestre
 * «No se pudo anunciar: …» y no quede como si nadie lo hubiera intentado.
 * No pisa un anuncio que ya está en Pagnol.
 */
async function anotarFallo(sb: SupabaseClient, orden: Orden, error: string) {
  const previa = await filaDe(sb, orden.id);
  if (!previa) {
    await sb.from("ordenes_pagnol").insert({ orden_id: orden.id, contrato_id: orden.contrato_id, estado: "error", error });
  } else if (!previa.pagnol_compra_id && (previa.estado === "error" || previa.estado === "pendiente")) {
    await sb.from("ordenes_pagnol").update({ estado: "error", error }).eq("orden_id", orden.id);
  }
}

async function proveedorEnPagnol(sb: SupabaseClient, proveedorId: string | null) {
  if (!proveedorId) return null;
  // Con la empresa: soporte ve todas y los códigos se repiten (PRV-0002 está en Valar y en el demo).
  const { data: empresa } = await sb.rpc("empresa_actual");
  let consulta = sb.from("proveedores").select("pagnol_proveedor_id").eq("id", proveedorId);
  if (empresa) consulta = consulta.eq("empresa_id", empresa as string);
  const { data } = await consulta.maybeSingle();
  return (data?.pagnol_proveedor_id as string | null) ?? null;
}

/* ── El estado, para la pantalla ──────────────────────────────────────────── */

export async function anuncioDeOrden(sb: SupabaseClient, ordenId: string): Promise<AnuncioDeOrden> {
  const fila = await filaDe(sb, ordenId);
  if (!fila) return { estado: "sin_anunciar", panolId: null, pagnolCompraId: null, error: null, anunciadaEn: null };
  return { estado: fila.estado, panolId: fila.panol_id, pagnolCompraId: fila.pagnol_compra_id, error: fila.error, anunciadaEn: fila.anunciada_en };
}

/* ── Anunciar o corregir ──────────────────────────────────────────────────── */

export type ResultadoAnuncio = { ok: true; anuncio: AnuncioDeOrden; avisos: string[] } | { ok: false; error: string };

/**
 * Anuncia la OC a Pagnol; si ya estaba anunciada, le manda lo que cambió.
 * Se puede llamar las veces que haga falta.
 */
export async function anunciarOrden(sb: SupabaseClient, ordenId: string, panolPedido: string | null): Promise<ResultadoAnuncio> {
  if (panolPedido !== null && !UUID.test(panolPedido)) return { ok: false, error: "Pañol no válido." };
  if ((await modoDeRecepcion(sb)) !== "pagnol") {
    return { ok: false, error: "Esta empresa recibe en Valar: la recepción de las OC no se hace en Pagnol." };
  }

  const leida = await leerOrden(sb, ordenId);
  if (!leida) return { ok: false, error: "No se encontró la orden, o tu acceso no la alcanza." };
  const { orden, items, recibidoEnValar } = leida;
  if (orden.estado === "borrador") return { ok: false, error: "Un borrador no se anuncia: primero se envía al proveedor." };
  if (orden.estado === "anulada") return { ok: false, error: "La orden está anulada." };

  const r = await anunciarLeida(sb, orden, items, recibidoEnValar, panolPedido);
  if (!r.ok) await anotarFallo(sb, orden, r.error).catch(() => undefined);
  return r;
}

async function anunciarLeida(sb: SupabaseClient, orden: Orden, items: ItemOrden[], recibidoEnValar: Map<string, number>, panolPedido: string | null): Promise<ResultadoAnuncio> {
  const avisos: string[] = [];
  /* Las líneas que aún aprovechan algo y no están en el catálogo de Pagnol se
     buscan o se crean allá, y el enlace queda guardado en la línea. */
  const porResolver = items.filter((i) => !i.pagnol_material_id && Number(i.cantidad) - Number(i.cantidad_cerrada) - Number(i.cantidad_recibida) > 0);
  const creadas: string[] = [];
  for (const item of porResolver) {
    const m = await materialParaLinea(item);
    if ("error" in m) return { ok: false, error: `No se pudo dejar «${item.descripcion}» en el catálogo de Pagnol: ${m.error}` };
    const { error } = await sb.from("items_compra").update({ pagnol_material_id: m.id }).eq("id", item.id);
    if (error) return { ok: false, error: error.message };
    item.pagnol_material_id = m.id;
    creadas.push(item.descripcion);
  }
  if (creadas.length > 0) avisos.push(`Quedaron en el catálogo de Pagnol: ${creadas.join(", ")}.`);
  const deLaOrden = items.filter((i) => i.pagnol_material_id);
  const sinCatalogo = items.length - deLaOrden.length;
  if (sinCatalogo > 0) avisos.push(`${sinCatalogo} ${sinCatalogo === 1 ? "línea no es" : "líneas no son"} del catálogo de Pagnol y no se anuncian.`);
  if (deLaOrden.length === 0) {
    /* Sin líneas enlazadas y sin nada por resolver: no es un problema del catálogo,
       es que no queda nada pendiente de recibir (todo recibido o cerrado en Valar). */
    if (items.length === 0) return { ok: false, error: "La orden no tiene líneas." };
    if (porResolver.length === 0) {
      return { ok: false, error: "Esta orden ya se recibió completa en Valar (o sus saldos están cerrados): no queda nada que Pagnol espere." };
    }
    return { ok: false, error: "Ninguna línea de la orden es del catálogo de Pagnol." };
  }

  const previa = await filaDe(sb, orden.id);
  const yaAnunciada = !!previa?.pagnol_compra_id && previa.estado !== "error";

  /* Lo que Pagnol espera de cada línea: lo vigente menos lo recibido en Valar.
     Lo que recibió el pañolero en Pagnol sigue contando dentro de la cantidad
     (Pagnol no deja bajarla de ahí). Antes de anunciar, lo recibido en Valar no
     se pide: el pañolero lo recibiría otra vez. Después, una recepción fuera
     del ciclo (0130) le descuenta a Pagnol lo que ya no va a llegar al pañol. */
  const lineas: LineaAnunciada[] = deLaOrden
    .map((i) => ({
      item_id: i.id,
      external_ref: refDeLinea(orden.id, i.id),
      cantidad: Number(i.cantidad) - Number(i.cantidad_cerrada) - (recibidoEnValar.get(i.id) ?? 0),
    }))
    .filter((l) => l.cantidad > 0)
    /* Solo en unidades enteras: media ficha no existe. */
    .map((l) => ({ ...l, es_activo: Number.isInteger(l.cantidad) && items.some((i) => i.id === l.item_id && i.tipo === "activo") }));
  // Ya anunciada y sin nada pendiente: se cancelan sus líneas en Pagnol (corregir).
  if (lineas.length === 0 && !yaAnunciada) {
    return { ok: false, error: "Todo lo enlazado ya se recibió en Valar o está cerrado: no queda nada que Pagnol espere." };
  }
  const yaRecibidoEnValar = !yaAnunciada && deLaOrden.some((i) => Number(i.cantidad_recibida) > 0);
  if (yaRecibidoEnValar) avisos.push("Parte de la orden ya se recibió en Valar: a Pagnol solo se anuncia lo que falta.");

  let panolId = panolPedido ?? previa?.panol_id ?? null;
  if (!panolId) {
    const propuesto = await panolPropuesto(sb, orden.contrato_id);
    if (propuesto) {
      panolId = propuesto.id;
      if (propuesto.aviso) avisos.push(propuesto.aviso);
    }
  }
  if (!panolId) return { ok: false, error: "Elige el pañol de Pagnol donde va a llegar esta orden." };

  if (previa?.pagnol_compra_id && previa.estado !== "error") {
    if (previa.estado === "cancelada") return { ok: false, error: "Esta orden ya se canceló en Pagnol." };
    return corregir(sb, orden, items, lineas, previa, panolId, avisos);
  }
  return anunciar(sb, orden, items, lineas, previa, panolId, avisos);
}

async function anunciar(sb: SupabaseClient, orden: Orden, items: ItemOrden[], lineas: LineaAnunciada[], previa: Fila | null, panolId: string, avisos: string[]): Promise<ResultadoAnuncio> {
  // Anotado antes de mandar. Un reintento conserva la misma llave.
  const { data: fila, error: errFila } = previa
    ? await sb.from("ordenes_pagnol").update({ panol_id: panolId, lineas, fecha_estimada: orden.fecha_requerida, estado: "pendiente" }).eq("orden_id", orden.id).select("idempotency_key").single()
    : await sb
        .from("ordenes_pagnol")
        .insert({ orden_id: orden.id, contrato_id: orden.contrato_id, panol_id: panolId, lineas, fecha_estimada: orden.fecha_requerida })
        .select("idempotency_key")
        .single();
  if (errFila) return { ok: false, error: errFila.message };

  const proveedorId = await proveedorEnPagnol(sb, orden.proveedor_id);
  const precio = new Map(items.map((i) => [i.id, Number(i.precio_unitario)]));
  const material = new Map(items.map((i) => [i.id, i.pagnol_material_id as string]));
  const cuerpo = {
    external_ref: `valar:oc:${orden.id}`,
    ...(proveedorId ? { proveedor_id: proveedorId } : {}),
    panol_id: panolId,
    fecha_estimada: orden.fecha_requerida,
    contrato_ref: orden.contrato_id,
    lineas: lineas.map((l) => ({
      external_ref: l.external_ref,
      material_id: material.get(l.item_id)!,
      cantidad: l.cantidad,
      valor_unitario: precio.get(l.item_id) ?? null,
      ...(l.es_activo ? { es_activo: true } : {}),
    })),
  };

  let respuesta: Awaited<ReturnType<typeof llamarPagnol>>;
  try {
    respuesta = await llamarPagnol("POST", "/compras-esperadas", cuerpo, fila.idempotency_key as string);
  } catch (e) {
    const error = mensajeEscritura(null, undefined, e);
    await sb.from("ordenes_pagnol").update({ estado: "error", error }).eq("orden_id", orden.id);
    return { ok: false, error };
  }

  const bien = respuesta.estado === 200 || respuesta.estado === 201;
  const compraId = (respuesta.json as { id?: string } | undefined)?.id ?? null;
  if (!bien || !compraId) {
    const error = motivoDeRechazo(respuesta.estado, respuesta.json);
    await sb.from("ordenes_pagnol").update({ estado: "error", error }).eq("orden_id", orden.id);
    return { ok: false, error };
  }
  await sb
    .from("ordenes_pagnol")
    .update({ estado: "anunciada", pagnol_compra_id: compraId, error: null, anunciada_en: new Date().toISOString() })
    .eq("orden_id", orden.id);
  return { ok: true, anuncio: await anuncioDeOrden(sb, orden.id), avisos };
}

/** La OC ya está en Pagnol: se le manda solo lo que cambió. */
async function corregir(sb: SupabaseClient, orden: Orden, items: ItemOrden[], lineas: LineaAnunciada[], previa: Fila, panolId: string, avisos: string[]): Promise<ResultadoAnuncio> {
  const antes = new Map(previa.lineas.map((l) => [l.external_ref, l]));
  const ahora = new Map(lineas.map((l) => [l.external_ref, l]));

  const nuevas = lineas.filter((l) => !antes.has(l.external_ref));
  if (nuevas.length > 0) {
    const nombres = nuevas.map((l) => items.find((i) => i.id === l.item_id)?.descripcion ?? l.item_id).slice(0, 3).join(", ");
    return { ok: false, error: `Pagnol no permite agregar líneas a una compra ya anunciada (${nombres}). Anula esas líneas aquí, o emite una OC aparte.` };
  }

  const cambios: { external_ref: string; cantidad?: number; es_activo?: boolean; cancelar?: true }[] = [];
  for (const [ref, antigua] of antes) {
    const actual = ahora.get(ref);
    if (!actual) cambios.push({ external_ref: ref, cancelar: true });
    else {
      /* Lo anunciado antes de esta marca no la trae: se le manda la primera vez que se corrige. */
      const marca = (actual.es_activo ?? false) !== (antigua.es_activo ?? false);
      if (actual.cantidad !== antigua.cantidad || marca) {
        cambios.push({
          external_ref: ref,
          ...(actual.cantidad !== antigua.cantidad ? { cantidad: actual.cantidad } : {}),
          ...(marca ? { es_activo: actual.es_activo ?? false } : {}),
        });
      }
    }
  }

  const cuerpo: Record<string, unknown> = {};
  if (panolId !== previa.panol_id) cuerpo.panol_id = panolId;
  if ((orden.fecha_requerida ?? null) !== (previa.fecha_estimada ?? null)) cuerpo.fecha_estimada = orden.fecha_requerida;
  if (cambios.length > 0) cuerpo.lineas = cambios;
  if (Object.keys(cuerpo).length === 0) return { ok: true, anuncio: await anuncioDeOrden(sb, orden.id), avisos: [...avisos, "Pagnol ya tiene la orden al día."] };

  let respuesta: Awaited<ReturnType<typeof llamarPagnol>>;
  try {
    respuesta = await llamarPagnol("PATCH", `/compras-esperadas/${previa.pagnol_compra_id}`, cuerpo, crypto.randomUUID());
  } catch (e) {
    return { ok: false, error: mensajeEscritura(null, undefined, e) };
  }
  if (respuesta.estado < 200 || respuesta.estado >= 300) return { ok: false, error: motivoDeRechazo(respuesta.estado, respuesta.json) };

  await sb
    .from("ordenes_pagnol")
    .update({ panol_id: panolId, lineas, fecha_estimada: orden.fecha_requerida, error: null })
    .eq("orden_id", orden.id);
  return { ok: true, anuncio: await anuncioDeOrden(sb, orden.id), avisos };
}

/** La OC se anuló: se cancela la compra en Pagnol (lo ya recibido se queda). */
export async function cancelarOrdenEnPagnol(sb: SupabaseClient, ordenId: string): Promise<{ ok: true } | { ok: false; error: string }> {
  const fila = await filaDe(sb, ordenId);
  if (!fila || !fila.pagnol_compra_id || fila.estado === "cancelada") return { ok: true }; // nada que cancelar
  let respuesta: Awaited<ReturnType<typeof llamarPagnol>>;
  try {
    respuesta = await llamarPagnol("PATCH", `/compras-esperadas/${fila.pagnol_compra_id}`, { cancelar: true }, crypto.randomUUID());
  } catch (e) {
    return { ok: false, error: mensajeEscritura(null, undefined, e) };
  }
  if (respuesta.estado < 200 || respuesta.estado >= 300) return { ok: false, error: motivoDeRechazo(respuesta.estado, respuesta.json) };
  const { error } = await sb.from("ordenes_pagnol").update({ estado: "cancelada", error: null }).eq("orden_id", ordenId);
  if (error) return { ok: false, error: error.message };
  return { ok: true };
}
