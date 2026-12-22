"use client";

import { supabase } from "./supabase";
import { crearConId } from "./crud";
import { leerNumero } from "./pegado";
import { CONTRATO_OFICINA, type ContratoBreve } from "./contratos";

/**
 * Rendiciones (0159). Las tres cosas, como se definieron con el usuario el
 * 10-12-2026:
 *
 * - CAJA CHICA: plata entregada por adelantado a una persona. No es gasto.
 * - RENDICIÓN: la persona presenta sus documentos. Cada documento es un gasto,
 *   con su centro de costo (un contrato u Oficina Central), su categoría y su
 *   fecha (el mes del gasto).
 * - REEMBOLSO: lo que se le paga a la persona cuando rindió más de lo que tenía
 *   (o pagó de su bolsillo). Es solo un pago: se guarda como una entrega
 *   (`fondos_por_rendir`, tipo «reembolso») y se paga en la nómina.
 *
 * La base (`guardar_rendicion`) reparte los documentos: los de contratos quedan
 * como reembolsos (uno por contrato y mes), los de Oficina Central en sus
 * egresos. Las facturas separan el IVA; las boletas no.
 */

export type TipoDocumentoRendicion = "boleta" | "factura" | "otro";

export type DocumentoRendicion = {
  /** Id del contrato, o `OFICINA`. Vacío mientras no se elige. */
  centro: string;
  /** Categoría de costo del contrato, o de Oficina Central. */
  categoria: string;
  /** Centro de costo dentro de Oficina Central (General, Pagnol…). */
  centro_costo: string;
  fecha: string;
  comercio: string;
  rut: string;
  tipo_documento: TipoDocumentoRendicion;
  documento: string;
  detalle: string;
  /** Lo que se pagó, en pesos (con IVA si es factura). */
  monto: number;
  observaciones: string;
  /**
   * Es un activo (0164). Sin indicar (rendiciones guardadas antes) manda la
   * categoría. En Oficina Central lo activo es la categoría «Compra de activos».
   */
  es_activo?: boolean;
};

export type Rendicion = {
  id: string;
  personaRut: string;
  personaNombre: string;
  fondoId: string | null;
  fecha: string;
  observaciones: string | null;
  documentos: DocumentoRendicion[];
  total: number;
  enContratos: number;
  enOficina: number;
  reembolsado: number;
  reembolsoEntregado: number;
  /** Solo sin caja chica: lo que falta reembolsarle. Con caja chica lo dice el saldo del fondo. */
  porReembolsar: number;
  creadoEn: string;
  /** Para no pisar lo que otra persona guardó mientras tanto. */
  actualizadoEn: string;
};

/**
 * La rendición en curso de una caja chica: «Rendir» sigue sumando documentos en
 * ella en vez de abrir otra (pedido del usuario, 22-12-2026). La que ya tiene su
 * reembolso pagado no cuenta: su total no se puede cambiar (0165).
 */
export function rendicionEnCurso(rendiciones: Rendicion[], fondoId: string): Rendicion | null {
  return rendiciones
    .filter((r) => r.fondoId === fondoId && r.reembolsoEntregado === 0)
    .sort((a, b) => b.id.localeCompare(a.id))[0] ?? null;
}

export const documentoVacio = (fecha: string): DocumentoRendicion => ({
  centro: "", categoria: "", centro_costo: "", fecha, comercio: "", rut: "",
  tipo_documento: "boleta", documento: "", detalle: "", monto: 0, observaciones: "",
});

export async function cargarRendiciones(): Promise<Rendicion[]> {
  const { data, error } = await supabase
    .from("rendiciones_resumen")
    .select("*")
    .order("fecha", { ascending: false })
    .order("id", { ascending: false })
    .limit(200);
  // Sin la 0159 aplicada, la vista no existe: no hay rendiciones (las cajas chicas se siguen viendo).
  if (error && (error.code === "PGRST205" || error.code === "42P01")) return [];
  if (error) throw new Error(error.message);
  return (data ?? []).map((r) => ({
    id: r.id,
    personaRut: r.persona_rut,
    personaNombre: r.persona_nombre,
    fondoId: r.fondo_id,
    fecha: r.fecha,
    observaciones: r.observaciones,
    documentos: ((r.documentos as Partial<DocumentoRendicion>[] | null) ?? []).map((d) => ({
      ...documentoVacio(r.fecha),
      ...Object.fromEntries(Object.entries(d).filter(([, v]) => v != null)),
    })) as DocumentoRendicion[],
    total: Number(r.total),
    enContratos: Number(r.en_contratos),
    enOficina: Number(r.en_oficina),
    reembolsado: Number(r.reembolsado),
    reembolsoEntregado: Number(r.reembolso_entregado),
    porReembolsar: Number(r.por_reembolsar),
    creadoEn: r.creado_en,
    actualizadoEn: r.actualizado_en,
  }));
}

export async function guardarRendicion(r: {
  id: string | null;
  personaRut: string;
  personaNombre: string;
  fondoId: string | null;
  fecha: string;
  observaciones: string;
  documentos: DocumentoRendicion[];
  /** La versión que se abrió: si cambió desde entonces, no se guarda encima. */
  actualizadoEn?: string;
}): Promise<string> {
  if (r.id && r.actualizadoEn) {
    const { data: ahora, error: e } = await supabase.from("rendiciones").select("actualizado_en").eq("id", r.id).maybeSingle();
    if (e) throw new Error(e.message);
    if (!ahora) throw new Error(`La rendición ${r.id} ya no existe: alguien la eliminó. Cierra y vuelve a abrir.`);
    if (ahora.actualizado_en !== r.actualizadoEn) {
      throw new Error(`Alguien más cambió la rendición ${r.id} mientras la tenías abierta. Cierra y vuelve a abrirla para no borrar lo que agregó.`);
    }
  }
  const { data, error } = await supabase.rpc("guardar_rendicion", {
    p_id: r.id,
    p_persona_rut: r.personaRut,
    p_persona_nombre: r.personaNombre,
    p_fondo_id: r.fondoId,
    p_fecha: r.fecha,
    p_observaciones: r.observaciones,
    p_documentos: r.documentos.map((d) => ({ ...d, monto: Math.round(d.monto) })),
  });
  if (error) throw new Error(error.message);
  return String(data);
}

export async function eliminarRendicion(id: string) {
  const { error } = await supabase.rpc("eliminar_rendicion", { p_id: id });
  if (error) throw new Error(error.message);
}

/**
 * El reembolso: una entrega a la persona por lo que rindió de más (o todo, si
 * no tenía caja chica). Queda por entregar y se agrega a una nómina como la
 * caja chica; no es gasto.
 */
export function crearReembolso(r: { rendicionId: string; personaRut: string; personaNombre: string; contratoId: string; monto: number }) {
  return crearConId("fondos_por_rendir", {
    tipo: "reembolso",
    rendicion_id: r.rendicionId,
    contrato_id: r.contratoId,
    persona_rut: r.personaRut,
    persona_nombre: r.personaNombre,
    concepto: `Reembolso ${r.rendicionId}`,
    monto: r.monto,
  });
}

/**
 * Sin caja chica, todo lo rendido se le debe a la persona: el reembolso se crea
 * (o se ajusta, si la rendición cambió) al guardar. Lo ya pagado no se toca; si
 * el reembolso pendiente ya está en una nómina en borrador, su línea se ajusta.
 */
export async function ajustarReembolsoDeRendicion(r: {
  rendicionId: string; personaRut: string; personaNombre: string; contratoId: string; total: number;
}) {
  const { data, error } = await supabase
    .from("fondos_por_rendir")
    .select("id, monto, entregado_en")
    .eq("tipo", "reembolso")
    .eq("rendicion_id", r.rendicionId);
  if (error) throw new Error(error.message);
  const pagado = (data ?? []).filter((f) => f.entregado_en).reduce((t, f) => t + Number(f.monto), 0);
  const pendiente = (data ?? []).find((f) => !f.entregado_en);
  const falta = r.total - pagado;
  if (!pendiente) {
    if (falta > 0) await crearReembolso({ ...r, monto: falta });
    return;
  }
  if (Number(pendiente.monto) === falta) return;
  const { data: lineas } = await supabase
    .from("nominas_pago_lineas")
    .select("id, nomina_id, nomina:nominas_pago!inner(estado)")
    .eq("fondo_id", pendiente.id);
  const linea = (lineas ?? [])[0] as unknown as { id: string; nomina_id: string; nomina: { estado: string } } | undefined;
  if (linea && linea.nomina.estado !== "borrador") {
    throw new Error(`El reembolso ya va en la nómina ${linea.nomina_id}, que está ${linea.nomina.estado}: el monto no se puede cambiar.`);
  }
  if (falta <= 0) {
    if (linea) await supabase.from("nominas_pago_lineas").delete().eq("id", linea.id);
    const { error: e } = await supabase.from("fondos_por_rendir").delete().eq("id", pendiente.id);
    if (e) throw new Error(e.message);
    return;
  }
  const { error: e1 } = await supabase.from("fondos_por_rendir").update({ monto: falta }).eq("id", pendiente.id);
  if (e1) throw new Error(e1.message);
  if (linea) {
    const { error: e2 } = await supabase.from("nominas_pago_lineas").update({ monto: falta }).eq("id", linea.id);
    if (e2) throw new Error(e2.message);
  }
}

/* ── Leer la planilla pegada ──────────────────────────────────────────────── */

type Columna =
  | "n" | "fecha" | "comercio" | "rut" | "tipo" | "documento" | "detalle" | "monto" | "centro" | "categoria" | "comentario";

const ENCABEZADO: [RegExp, Columna][] = [
  [/^(n[°ºo.]*|nro\.?|item|ítem|#)$/i, "n"],
  [/^fecha/i, "fecha"],
  [/^(nombre|raz[oó]n social|comercio|proveedor|emisor)/i, "comercio"],
  [/^rut/i, "rut"],
  [/^tipo/i, "tipo"],
  [/^(n[°ºo.]* ?(de )?doc|documento|folio)/i, "documento"],
  [/^(detalle|descripci[oó]n|glosa|concepto)/i, "detalle"],
  [/^(monto|total|valor|importe)/i, "monto"],
  [/^(centro|c\.? ?costo|cc$|contrato|[aá]rea)/i, "centro"],
  [/^categor/i, "categoria"],
  [/^(comentario|observaci|obs\.?|nota)/i, "comentario"],
];

/** El orden de la planilla de rendición que usa Valar (y del formato descargable). */
const ORDEN_VALAR: Columna[] = ["n", "fecha", "comercio", "rut", "tipo", "documento", "detalle", "monto", "centro", "comentario"];

export type FilaRendicionPegada = {
  fecha: string;
  comercio: string;
  rut: string;
  tipo: TipoDocumentoRendicion;
  documento: string;
  detalle: string;
  monto: number;
  /** El centro de costo tal como venía escrito ("COPEC", "Oficina Central"…). */
  centroTexto: string;
  categoriaTexto: string;
  comentario: string;
};

/** "12-11-2026", "12/11/26", "2026-11-12" o un número de serie de Excel → "2026-11-12". */
export function leerFecha(texto: string): string {
  const t = texto.trim();
  let m = /^(\d{4})-(\d{1,2})-(\d{1,2})/.exec(t);
  if (m) return `${m[1]}-${m[2].padStart(2, "0")}-${m[3].padStart(2, "0")}`;
  m = /^(\d{1,2})[-/.](\d{1,2})[-/.](\d{2,4})$/.exec(t);
  if (m) {
    const anio = m[3].length === 2 ? `20${m[3]}` : m[3];
    return `${anio}-${m[2].padStart(2, "0")}-${m[1].padStart(2, "0")}`;
  }
  if (/^\d{5}$/.test(t)) {
    // Excel cuenta días desde el 30-12-1899.
    const d = new Date(Date.UTC(1899, 11, 30) + Number(t) * 86_400_000);
    return d.toISOString().slice(0, 10);
  }
  return "";
}

function tipoDeTexto(t: string): TipoDocumentoRendicion {
  if (/bolet/i.test(t)) return "boleta";
  if (/fact/i.test(t)) return "factura";
  return "otro";
}

/**
 * Lee las filas copiadas de una planilla de rendición. Reconoce el encabezado si
 * viene; si no, usa el orden de la planilla de Valar. Salta las filas sin monto
 * (títulos, «TOTAL RENDIDO», el resumen del pie).
 */
export function leerPlanillaRendicion(texto: string): FilaRendicionPegada[] {
  const lineas = texto.replace(/\r/g, "").split("\n").filter((l) => l.trim());
  let columnas: Columna[] | null = null;
  const filas: FilaRendicionPegada[] = [];
  for (const linea of lineas) {
    const celdas = linea.split("\t").map((c) => c.trim());
    const encabezado = celdas.map((c) => ENCABEZADO.find(([re]) => re.test(c))?.[1] ?? null);
    if (encabezado.filter(Boolean).length >= 3 && encabezado.includes("monto")) {
      columnas = encabezado as Columna[];
      continue;
    }
    // Sin encabezado: la planilla de Valar, con o sin la columna N° (y con la columna en blanco del margen).
    let cols = columnas;
    let datos = celdas;
    if (!cols) {
      while (datos.length && datos[0] === "") datos = datos.slice(1);
      cols = leerFecha(datos[0] ?? "") ? ORDEN_VALAR.slice(1) : ORDEN_VALAR;
    }
    const valor = (c: Columna) => {
      const i = cols!.indexOf(c);
      return i >= 0 ? (datos[i] ?? "").trim() : "";
    };
    const monto = leerNumero(valor("monto"));
    const fecha = leerFecha(valor("fecha"));
    if (!monto || monto <= 0 || !fecha) continue;
    if (/^total/i.test(valor("n")) || /^total/i.test(valor("comercio"))) continue;
    const documento = valor("documento");
    filas.push({
      fecha,
      comercio: valor("comercio"),
      rut: valor("rut"),
      tipo: tipoDeTexto(valor("tipo")),
      documento: /^ilegible$/i.test(documento) ? "" : documento,
      detalle: valor("detalle").replace(/[,;]\s*$/, ""),
      monto: Math.round(monto),
      centroTexto: valor("centro"),
      categoriaTexto: valor("categoria"),
      comentario: [valor("comentario"), /^ilegible$/i.test(documento) ? "N° de documento ilegible." : ""].filter(Boolean).join(" "),
    });
  }
  return filas;
}

const normal = (t: string) =>
  t.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();

/**
 * El contrato que corresponde a lo escrito en «Centro de costo»: por su código,
 * su nombre corto, su nombre o su cliente ("COPEC" → el contrato de Flux Copec).
 * Si calza con más de uno, o con ninguno, queda vacío para elegirlo.
 */
export function emparejarCentro(texto: string, contratos: ContratoBreve[]): string {
  const t = normal(texto);
  if (!t) return "";
  if (/^(oficina|oficina central|oc|casa matriz|administracion)$/.test(t)) return CONTRATO_OFICINA;
  const exactos = contratos.filter((c) => [c.id, c.nombreCorto].some((x) => x && normal(x) === t));
  if (exactos.length === 1) return exactos[0].id;
  const parecidos = contratos.filter((c) =>
    [c.nombre, c.nombreCorto, c.cliente].some((x) => x && normal(x).split(" ").includes(t)) ||
    (t.length >= 4 && [c.nombre, c.cliente].some((x) => x && normal(x).includes(t))),
  );
  return parecidos.length === 1 ? parecidos[0].id : "";
}

/** La categoría cuyo nombre calza con lo escrito (o que el detalle sugiere: «diésel» → Combustible). */
export function emparejarCategoria(texto: string, detalle: string, categorias: { id: string; nombre: string }[]): string {
  const t = normal(texto);
  if (t) {
    const c = categorias.find((x) => normal(x.nombre) === t) ?? categorias.find((x) => normal(x.nombre).includes(t) || t.includes(normal(x.nombre)));
    if (c) return c.id;
  }
  const d = normal(detalle);
  const pistas: [RegExp, RegExp][] = [
    [/(diesel|bencina|combustible|petroleo|gasolina|estacionamiento|peaje|tag)/, /combustible/],
    [/(colacion|almuerzo|comida|alimentacion|desayuno|cena)/, /(colacion|alimentacion)/],
    [/(epp|guante|casco|lente|zapato|chaleco|bloqueador)/, /epp/],
    [/(mantencion|reparacion|repuesto|vulcaniz|neumatico|llave|servicio tecnico)/, /(mantencion|reparacion)/],
    [/(limpieza|aseo|libro|oficina|papel|toner|tinta)/, /(insumo|articulos de oficina|oficina)/],
  ];
  for (const [enDetalle, enCategoria] of pistas) {
    if (!enDetalle.test(d)) continue;
    const c = categorias.find((x) => enCategoria.test(normal(x.nombre)));
    if (c) return c.id;
  }
  return "";
}
