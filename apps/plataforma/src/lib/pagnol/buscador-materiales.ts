"use client";

import { useEffect, useSyncExternalStore } from "react";
import { MATERIALES_GENERICOS } from "../materiales-genericos";
import { supabase } from "../supabase";
import { catalogoDePagnol } from "./navegador";
import type { NombreDeMaterial } from "./tipos";

/**
 * El buscador rápido de materiales (pedido de Sergio Polanco, 09-12-2026).
 *
 * Antes, cada letra iba a Pagnol (~1 s) y Pagnol busca la frase exacta:
 * «guantes nitrilo» no encontraba «Guantes de Nitrilo XL». Ahora la pantalla
 * trae UNA vez las listas de nombres y busca en el momento, palabra por
 * palabra, sin importar tildes, mayúsculas, orden ni plurales.
 *
 * Tres fuentes, que se muestran separadas (10-12-2026):
 *   1. Catálogo Pagnol: lo del pañol (~1.400). Elegirlo enlaza la línea.
 *   2. Ya comprado por Valar: `nombres_materiales` (0158), que crece con cada
 *      compra y solicitud y con «Agregar a la lista».
 *   3. Sugerencias genéricas: `lib/materiales-genericos.ts`, fijas.
 *
 * Es la excepción a «nunca bajar todo» (listas-por-partes): no son listas que
 * se muestren ni que crezcan sin control, son diccionarios para sugerir. Quedan
 * en memoria mientras la app está abierta y se renuevan cada 10 minutos. Si la
 * de Pagnol todavía no llega o falla, `CampoConPagnol` busca como antes.
 */

const VIGENCIA_MS = 10 * 60 * 1000;

type Estado<T> = { lista: T[] | null; error: string | null };
type Resultado<T> = { ok: true; datos: T[] } | { ok: false; error: string };

/** Una lista que se pide una vez y se comparte entre todos los campos de la pantalla. */
function crearLista<T extends Indexable>(pedir: () => Promise<Resultado<T>>) {
  let estado: Estado<T> = { lista: null, error: null };
  let cargadaEn = 0;
  let fallaEn = 0;
  let enCurso: Promise<void> | null = null;
  const oyentes = new Set<() => void>();
  const publicar = (nuevo: Estado<T>) => {
    estado = nuevo;
    oyentes.forEach((o) => o());
  };

  function cargar(forzar = false): Promise<void> {
    if (enCurso) return enCurso;
    if (!forzar && estado.lista && Date.now() - cargadaEn < VIGENCIA_MS) return Promise.resolve();
    // Si falló hace poco (p. ej. sin la 0158), no se insiste en cada campo que se abre.
    if (!forzar && !estado.lista && Date.now() - fallaEn < VIGENCIA_MS) return Promise.resolve();
    enCurso = pedir()
      .then((r) => {
        if (r.ok) {
          cargadaEn = Date.now();
          publicar({ lista: indexar(r.datos), error: null });
        } else {
          fallaEn = Date.now();
          publicar({ ...estado, error: r.error }); // la anterior, si había, sigue sirviendo
        }
      })
      .catch(() => {
        fallaEn = Date.now();
        publicar({ ...estado, error: "No se pudo cargar la lista." });
      })
      .finally(() => {
        enCurso = null;
      });
    return enCurso;
  }

  /** Suma uno sin volver a pedir todo (lo recién agregado a mano). */
  function sumar(fila: T) {
    if (!estado.lista) return;
    publicar({ ...estado, lista: [...estado.lista, ...indexar([fila])] });
  }

  function useLista(pedirAlMontar = true): Estado<T> {
    const actual = useSyncExternalStore(
      (o) => {
        oyentes.add(o);
        return () => oyentes.delete(o);
      },
      () => estado,
      () => estado,
    );
    useEffect(() => {
      if (pedirAlMontar) void cargar();
    }, [pedirAlMontar]);
    return actual;
  }

  return { cargar, sumar, useLista };
}

/* ── 1. Catálogo Pagnol ─────────────────────────────────────────────────── */

const pagnol = crearLista<NombreDeMaterial>(() => catalogoDePagnol.nombres());
export const cargarNombresDeMateriales = pagnol.cargar;
/** La lista de Pagnol (o null mientras no llega). Pedirla al montar adelanta la espera. */
export const useNombresDeMateriales = pagnol.useLista;

/* ── 2. Lo que Valar ya pidió o compró (0158) ───────────────────────────── */

export type NombreDeValar = { id: number; nombre: string; veces: number };

/** De a mil: es el tope de filas por pedido de la base. */
async function pedirNombresDeValar(): Promise<Resultado<NombreDeValar>> {
  const filas: NombreDeValar[] = [];
  for (let desde = 0; desde < 20_000; desde += 1000) {
    const { data, error } = await supabase
      .from("nombres_materiales")
      .select("id, nombre, veces")
      .order("id")
      .range(desde, desde + 999);
    // Sin la 0158 la tabla no existe: el buscador sigue con las otras dos fuentes.
    if (error) return { ok: false, error: error.message };
    filas.push(...(data as NombreDeValar[]));
    if (data.length < 1000) break;
  }
  return { ok: true, datos: filas };
}

const valar = crearLista<NombreDeValar>(pedirNombresDeValar);
export const useNombresDeValar = valar.useLista;

/** «Agregar a la lista»: lo escrito no estaba en ninguna fuente. */
export async function agregarNombreDeValar(nombre: string): Promise<{ ok: true } | { ok: false; error: string }> {
  const { data, error } = await supabase.rpc("agregar_nombre_material", { p_nombre: nombre });
  if (error) return { ok: false, error: error.message };
  valar.sumar(data as NombreDeValar);
  return { ok: true };
}

/* ── 3. Sugerencias genéricas ───────────────────────────────────────────── */

let genericos: Indexado<{ nombre: string }>[] | null = null;
/** Se indexan la primera vez que se buscan, no al cargar la página. */
export const sugerenciasGenericas = () => (genericos ??= indexar(MATERIALES_GENERICOS));

/* ── La búsqueda ────────────────────────────────────────────────────────── */

/**
 * Minúsculas, sin tildes y sin signos: «Guantes de Nitrilo (XL)» → «guantes de nitrilo xl».
 * Una fracción queda junta («1/2» → «1f2») para que «perno 1/2» no traiga los de 1/4.
 * Es clave_de_nombre() de la base salvo por eso, que solo importa al buscar.
 */
export function normalizar(texto: string): string {
  return texto
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .replace(/(\d)\s*\/\s*(\d)/g, "$1f$2")
    .replace(/[^a-z0-9½¼¾]+/g, " ")
    .trim();
}

type Indexable = { nombre: string; codigo?: string | null; veces?: number };
type Indexado<T> = T & { _texto: string; _palabras: string[] };

/** El nombre ya normalizado se calcula una sola vez, al llegar la lista. */
function indexar<T extends Indexable>(lista: T[]): Indexado<T>[] {
  return lista.map((m) => {
    const texto = normalizar(`${m.nombre} ${m.codigo ?? ""}`);
    return { ...m, _texto: texto, _palabras: texto.split(" ") };
  });
}

/** Plural a singular, lo justo para que «guantes» encuentre «guante» y «clavos», «clavo». */
function raiz(palabra: string): string {
  if (/\d/.test(palabra)) return palabra;
  if (palabra.length > 5 && palabra.endsWith("es")) return palabra.slice(0, -2);
  if (palabra.length > 3 && palabra.endsWith("s")) return palabra.slice(0, -1);
  return palabra;
}

/**
 * Cuánto se parece una palabra buscada al material: 0 si no está.
 * Gana la que empieza una palabra del nombre; después, la que va adentro; y
 * como último recurso, la misma raíz: «aisladora» encuentra «Aislante»
 * (comparten «aisla», más de la mitad de la palabra más corta), pero
 * «hidrolavadora» no encuentra «hidrocarburos» (solo «hidro», menos de la mitad).
 */
function puntaje(m: Indexado<Indexable>, buscada: string): number {
  const r = raiz(buscada);
  if (m._palabras.some((p) => p.startsWith(r))) return 3;
  if (m._texto.includes(r)) return 1.5;
  if (r.length >= 6 && m._palabras.some((p) => mismaRaiz(r, p))) return 1;
  return 0;
}

function mismaRaiz(a: string, b: string): boolean {
  let comun = 0;
  while (comun < a.length && comun < b.length && a[comun] === b[comun]) comun += 1;
  return comun >= 5 && comun / Math.min(a.length, b.length) >= 0.6;
}

/** Los que tienen TODAS las palabras buscadas, los más parecidos primero. */
export function buscarEnLista<T extends Indexable>(lista: T[], texto: string, cuantos = 8): T[] {
  const buscadas = normalizar(texto).split(" ").filter(Boolean);
  if (buscadas.length === 0) return [];
  const hallados: { m: T; puntos: number }[] = [];
  for (const crudo of lista) {
    const m = ("_texto" in crudo ? crudo : indexar([crudo])[0]) as Indexado<T>;
    let puntos = 0;
    for (const b of buscadas) {
      const p = puntaje(m, b);
      if (p === 0) {
        puntos = 0;
        break;
      }
      puntos += p;
    }
    if (puntos === 0) continue;
    // Si el nombre empieza con lo primero que se escribió, es casi seguro ese.
    if (m._palabras[0]?.startsWith(raiz(buscadas[0]))) puntos += 2;
    hallados.push({ m: crudo, puntos });
  }
  return hallados
    // A igual parecido, lo más pedido primero (en la lista de Valar) y después lo más corto.
    .sort((a, b) => b.puntos - a.puntos || (b.m.veces ?? 0) - (a.m.veces ?? 0) || a.m.nombre.length - b.m.nombre.length)
    .slice(0, cuantos)
    .map((h) => h.m);
}

/**
 * El material que es EXACTAMENTE esa descripción (o ese código), para enlazar
 * solo lo pegado desde una planilla. Solo lo idéntico: enlazar un material
 * parecido pero distinto sería peor que dejarlo escrito.
 */
export function materialIdentico(lista: NombreDeMaterial[], descripcion: string): NombreDeMaterial | null {
  const buscada = normalizar(descripcion);
  if (!buscada) return null;
  return (
    lista.find((m) => normalizar(m.nombre) === buscada) ??
    lista.find((m) => normalizar(m.codigo) === buscada) ??
    null
  );
}
