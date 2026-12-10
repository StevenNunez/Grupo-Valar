import { leerNumero } from "./pegado";

/**
 * Un listado copiado de una planilla y pegado en la solicitud (pedido de
 * Priscila, Jefa Corporativa HSEC, 09-12-2026: le llegan listas para comprar y
 * no tiene por qué tipearlas ítem por ítem).
 *
 * La solicitud no lleva precios, así que no sirve el lector de la OC (que busca
 * cantidad × precio = total). Acá se lee:
 * - el formato de Valar (`/formatos/solicitud-de-pedido.xlsx`): Descripción ·
 *   Unidad · Cantidad · Observación, por su encabezado si viene copiado;
 * - cualquier otra planilla, reconociendo cada celda por lo que trae: el número
 *   es la cantidad (salvo el N° de ítem del principio), el texto corto conocido
 *   es la unidad y el texto largo, la descripción;
 * - una lista sin columnas (de un correo o un Word): cada línea es un ítem.
 */

export type ItemPegado = {
  descripcion: string;
  /** Tal como venía; null si no traía. */
  unidad: string | null;
  cantidad: number;
  observacion: string;
};

type Columna = "item" | "descripcion" | "unidad" | "cantidad" | "observacion";

const ENCABEZADO: [RegExp, Columna][] = [
  [/^(n[°ºo.]*|nro\.?|item|ítem|#)$/i, "item"],
  [/^(descripci[oó]n|detalle|material|producto|art[ií]culo|insumo|nombre)/i, "descripcion"],
  [/^(u\.?m\.?|un\.?|und\.?|unidad(es)?( de medida)?|medida)$/i, "unidad"],
  [/^(cant\.?|cantidad|cantidades|q|qty)$/i, "cantidad"],
  [/^(observaci[oó]n(es)?|obs\.?|comentarios?|notas?|uso|motivo)$/i, "observacion"],
];

/** Las unidades que se reconocen sin encabezado: texto corto que no es parte de la descripción. */
const UNIDAD = /^(un|und|unid|unidad(es)?|u|uds?|c\/u|par(es)?|cj|caja(s)?|kg|kilos?|gr|g|m|mt|mts|metros?|m2|m3|ml|lt|lts|l|litros?|rollo(s)?|set|juego(s)?|gl|gal[oó]n(es)?|bolsa(s)?|saco(s)?|tambor(es)?|bid[oó]n(es)?|paquete(s)?|pq|pqte|global|gl\.)\.?$/i;

function columnasDelEncabezado(celdas: string[]): Map<number, Columna> | null {
  const mapa = new Map<number, Columna>();
  celdas.forEach((c, i) => {
    const hallada = ENCABEZADO.find(([re]) => re.test(c.trim()));
    if (hallada) mapa.set(i, hallada[1]);
  });
  // Es encabezado si nombra la descripción y al menos otra columna, y nada más.
  const nombradas = [...mapa.values()];
  const conTexto = celdas.filter((c) => c.trim()).length;
  return nombradas.includes("descripcion") && nombradas.length >= 2 && nombradas.length === conTexto ? mapa : null;
}

const limpiarViñeta = (t: string) => t.replace(/^\s*([-–•*·▪►]|\d+[.)]\s)\s*/, "").trim();

function conColumnas(celdas: string[], mapa: Map<number, Columna>): ItemPegado | null {
  let descripcion = "";
  let unidad: string | null = null;
  let cantidad: number | null = null;
  const observaciones: string[] = [];
  celdas.forEach((c, i) => {
    const t = c.trim();
    if (!t) return;
    switch (mapa.get(i)) {
      case "descripcion":
        descripcion = t;
        break;
      case "unidad":
        unidad = t;
        break;
      case "cantidad":
        cantidad = leerNumero(t);
        break;
      case "observacion":
        observaciones.push(t);
        break;
    }
  });
  if (!descripcion) return null;
  return { descripcion, unidad, cantidad: cantidad && cantidad > 0 ? cantidad : 1, observacion: observaciones.join(" · ") };
}

function sinColumnas(celdas: string[]): ItemPegado | null {
  const llenas = celdas.map((c) => c.trim()).filter(Boolean);
  if (llenas.length === 0) return null;

  // Una sola celda: una línea de una lista. Es la descripción, sin más.
  if (llenas.length === 1) {
    const descripcion = limpiarViñeta(llenas[0]);
    return /[a-záéíóúñ]{2,}/i.test(descripcion) ? { descripcion, unidad: null, cantidad: 1, observacion: "" } : null;
  }

  // El N° de ítem del principio (1, 2, 3…) no es la cantidad.
  const resto = /^\d{1,3}[.)]?$/.test(llenas[0]) && llenas.slice(1).some((c) => leerNumero(c) !== null) ? llenas.slice(1) : llenas;

  let descripcion = "";
  let unidad: string | null = null;
  let cantidad: number | null = null;
  const otros: string[] = [];
  for (const c of resto) {
    const n = leerNumero(c);
    if (n !== null && cantidad === null && /^[\d\s.,$]+$/.test(c)) cantidad = n;
    else if (!unidad && UNIDAD.test(c)) unidad = c;
    else if (!descripcion && /[a-záéíóúñ]{2,}/i.test(c)) descripcion = c;
    else otros.push(c);
  }
  if (!descripcion) return null;
  return { descripcion: limpiarViñeta(descripcion), unidad, cantidad: cantidad && cantidad > 0 ? cantidad : 1, observacion: otros.join(" · ") };
}

export function leerListadoPegado(texto: string): ItemPegado[] {
  const lineas = texto.split(/\r?\n/).filter((l) => l.trim());
  let mapa: Map<number, Columna> | null = null;
  const items: ItemPegado[] = [];
  for (const linea of lineas) {
    const celdas = linea.split("\t");
    const encabezado = columnasDelEncabezado(celdas);
    if (encabezado) {
      mapa = encabezado;
      continue;
    }
    const item = mapa ? conColumnas(celdas, mapa) : sinColumnas(celdas);
    if (item) items.push(item);
  }
  return items;
}
