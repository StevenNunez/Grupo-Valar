"use client";

import { supabase } from "./supabase";

/**
 * Actas de entrega y devolución de un equipo arrendado (0149).
 *
 * Respaldo de en qué estado llegó y en qué estado se devolvió: lista de chequeo,
 * estado físico, si funciona, fotos y la firma de quien recibe, hecha en el
 * teléfono. Una vez firmada no se corrige (lo impide la base). Al firmarse,
 * la entrega fija «Arrendado desde» y la devolución «Devuelto el» (0160).
 *
 * Archivos en el bucket privado `arriendos-actas`, en `<empresa>/<arriendo>/<acta>/`.
 */

export type TipoActa = "entrega" | "devolucion";
export type EstadoFisico = "bueno" | "regular" | "malo";
export type Funcionamiento = "funciona" | "con_fallas" | "no_funciona";
export type PuntoChequeo = { clave: string; titulo: string; ok: boolean | null; nota: string };

export type Acta = {
  id: string;
  arriendoId: string;
  tipo: TipoActa;
  fecha: string;
  lugar: string | null;
  checklist: PuntoChequeo[];
  estadoFisico: EstadoFisico | null;
  funcionamiento: Funcionamiento | null;
  horometro: string | null;
  observaciones: string | null;
  danos: string | null;
  entregaNombre: string | null;
  recibeNombre: string;
  recibeRut: string | null;
  fotos: string[];
  firmaRuta: string | null;
  firmadoEn: string | null;
};

export const BUCKET_ACTAS = "arriendos-actas";

export const titulosTipo: Record<TipoActa, string> = { entrega: "Entrega (lo recibimos)", devolucion: "Devolución (lo devolvemos)" };
export const titulosEstado: Record<EstadoFisico, string> = { bueno: "Bueno", regular: "Regular", malo: "Malo" };
export const titulosFuncionamiento: Record<Funcionamiento, string> = { funciona: "Funciona", con_fallas: "Con fallas", no_funciona: "No funciona" };

/** Lo que se revisa siempre; se puede anotar cada punto. */
export const CHEQUEO_BASE: PuntoChequeo[] = [
  { clave: "exterior", titulo: "Exterior sin golpes ni rayas nuevas", ok: null, nota: "" },
  { clave: "accesorios", titulo: "Llaves, accesorios y herramientas completos", ok: null, nota: "" },
  { clave: "documentos", titulo: "Documentos al día (permiso, revisión, certificación)", ok: null, nota: "" },
  { clave: "combustible", titulo: "Nivel de combustible o carga anotado", ok: null, nota: "" },
  { clave: "fluidos", titulo: "Sin fugas de aceite ni fluidos", ok: null, nota: "" },
  { clave: "limpieza", titulo: "Limpio", ok: null, nota: "" },
];

function mensaje(m: string) {
  return /arriendo_actas|arriendos-actas|Bucket not found/i.test(m) && /exist|schema cache|not found/i.test(m)
    ? "Falta aplicar la migración 0149 en la base."
    : m;
}

type FilaActa = {
  id: string; arriendo_id: string; tipo: TipoActa; fecha: string; lugar: string | null; checklist: PuntoChequeo[];
  estado_fisico: EstadoFisico | null; funcionamiento: Funcionamiento | null; horometro: string | null;
  observaciones: string | null; danos: string | null; entrega_nombre: string | null; recibe_nombre: string;
  recibe_rut: string | null; fotos: string[] | null; firma_ruta: string | null; firmado_en: string | null;
};

const aActa = (r: FilaActa): Acta => ({
  id: r.id, arriendoId: r.arriendo_id, tipo: r.tipo, fecha: r.fecha, lugar: r.lugar, checklist: r.checklist ?? [],
  estadoFisico: r.estado_fisico, funcionamiento: r.funcionamiento, horometro: r.horometro, observaciones: r.observaciones,
  danos: r.danos, entregaNombre: r.entrega_nombre, recibeNombre: r.recibe_nombre, recibeRut: r.recibe_rut,
  fotos: r.fotos ?? [], firmaRuta: r.firma_ruta, firmadoEn: r.firmado_en,
});

export async function cargarActas(arriendoId: string): Promise<Acta[]> {
  const { data, error } = await supabase.from("arriendo_actas").select("*").eq("arriendo_id", arriendoId).order("fecha", { ascending: false }).order("creado_en", { ascending: false });
  if (error) throw new Error(mensaje(error.message));
  return (data as FilaActa[]).map(aActa);
}

export type ActaNueva = Omit<Acta, "id" | "fotos" | "firmaRuta" | "firmadoEn">;

/** Achica una foto del teléfono a 1600 px en JPEG: llega en segundos aunque haya poca señal. */
async function achicar(archivo: File): Promise<Blob> {
  try {
    const imagen = await createImageBitmap(archivo);
    const escala = Math.min(1, 1600 / Math.max(imagen.width, imagen.height));
    const lienzo = document.createElement("canvas");
    lienzo.width = Math.round(imagen.width * escala);
    lienzo.height = Math.round(imagen.height * escala);
    lienzo.getContext("2d")!.drawImage(imagen, 0, 0, lienzo.width, lienzo.height);
    const blob = await new Promise<Blob | null>((ok) => lienzo.toBlob(ok, "image/jpeg", 0.82));
    return blob ?? archivo;
  } catch {
    // Un formato que el navegador no sabe dibujar (HEIC fuera de Safari) se sube tal cual.
    return archivo;
  }
}

/**
 * Guarda el acta, sube las fotos y la firma, y la deja firmada. Si algo falla
 * a medio camino, el acta queda sin firmar (se puede borrar y volver a hacer).
 */
export async function guardarActa(empresa: string, acta: ActaNueva, fotos: File[], firma: Blob) {
  const { data, error } = await supabase.from("arriendo_actas").insert({
    arriendo_id: acta.arriendoId, tipo: acta.tipo, fecha: acta.fecha, lugar: acta.lugar || null, checklist: acta.checklist,
    estado_fisico: acta.estadoFisico, funcionamiento: acta.funcionamiento, horometro: acta.horometro || null,
    observaciones: acta.observaciones || null, danos: acta.danos || null, entrega_nombre: acta.entregaNombre || null,
    recibe_nombre: acta.recibeNombre, recibe_rut: acta.recibeRut || null,
  }).select("id").single();
  if (error) throw new Error(mensaje(error.message));
  const id = data.id as string;
  const carpeta = `${empresa}/${acta.arriendoId}/${id}`;

  const rutas: string[] = [];
  for (const [i, archivo] of fotos.entries()) {
    const cuerpo = await achicar(archivo);
    const ext = cuerpo.type === "image/jpeg" ? "jpg" : (archivo.name.split(".").pop() ?? "jpg").toLowerCase();
    const ruta = `${carpeta}/foto-${i + 1}.${ext}`;
    const { error: e } = await supabase.storage.from(BUCKET_ACTAS).upload(ruta, cuerpo, { contentType: cuerpo.type || archivo.type, upsert: true });
    if (e) throw new Error(`El acta quedó guardada sin firmar: no se pudo subir la foto ${i + 1} (${mensaje(e.message)}).`);
    rutas.push(ruta);
  }
  const rutaFirma = `${carpeta}/firma.png`;
  const { error: ef } = await supabase.storage.from(BUCKET_ACTAS).upload(rutaFirma, firma, { contentType: "image/png", upsert: true });
  if (ef) throw new Error(`El acta quedó guardada sin firmar: no se pudo subir la firma (${mensaje(ef.message)}).`);

  const { error: eu } = await supabase.from("arriendo_actas")
    .update({ fotos: rutas, firma_ruta: rutaFirma, firmado_en: new Date().toISOString() }).eq("id", id);
  if (eu) throw new Error(mensaje(eu.message));
}

/** Anota en la ficha la patente o el número del equipo, visto al recibirlo. */
export async function anotarIdentificador(arriendoId: string, identificador: string) {
  const { error } = await supabase.from("arriendos").update({ identificador: identificador.trim().toUpperCase() }).eq("id", arriendoId);
  if (error) throw new Error(mensaje(error.message));
}

/** Solo un acta sin firmar se borra (quedó a medias). */
export async function eliminarActa(acta: Acta) {
  const { error } = await supabase.from("arriendo_actas").delete().eq("id", acta.id);
  if (error) throw new Error(mensaje(error.message));
}

/** Enlaces temporales (10 min) para ver las fotos y la firma. */
export async function enlacesDeActa(acta: Acta): Promise<{ fotos: string[]; firma: string | null }> {
  const rutas = [...acta.fotos, ...(acta.firmaRuta ? [acta.firmaRuta] : [])];
  if (rutas.length === 0) return { fotos: [], firma: null };
  const { data, error } = await supabase.storage.from(BUCKET_ACTAS).createSignedUrls(rutas, 600);
  if (error) throw new Error(mensaje(error.message));
  const urls = (data ?? []).map((d) => d.signedUrl ?? "");
  return { fotos: urls.slice(0, acta.fotos.length), firma: acta.firmaRuta ? urls[urls.length - 1] ?? null : null };
}
