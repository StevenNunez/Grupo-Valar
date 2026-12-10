"use client";

import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import {
  agregarNombreDeValar,
  buscarEnLista,
  normalizar,
  sugerenciasGenericas,
  useNombresDeMateriales,
  useNombresDeValar,
} from "@/lib/pagnol/buscador-materiales";
import { buscarMaterialesEnPagnol } from "@/lib/pagnol/navegador";
import type { NombreDeMaterial } from "@/lib/pagnol/tipos";

/**
 * Un campo de descripción que sugiere materiales del catálogo de Pagnol.
 *
 * Pagnol es la fuente de verdad del catálogo de Valar (contrato en
 * docs/integracion-pagnol-valar.md): al elegir un material, la línea toma su
 * nombre y unidad, y guarda solo su id como referencia. Escribir a mano sigue
 * funcionando igual: las sugerencias son una ayuda, no un requisito.
 *
 * Busca en la lista de nombres que la pantalla ya trajo (`buscador-materiales`):
 * al instante, por palabras y sin tildes. Mientras esa lista no llega, busca en
 * Pagnol desde la tercera letra, espera a que se deje de escribir y cancela la
 * búsqueda anterior. Si Pagnol no responde, avisa en una línea y el campo
 * sigue sirviendo.
 *
 * Con `sugerencias` (solicitud y OC, 10-12-2026) suma, separadas, lo que Valar
 * ya compró (0158) y las sugerencias genéricas. Elegir una de esas solo
 * escribe el nombre: no enlaza nada. Si lo escrito no está en ninguna, se
 * ofrece «Agregar a la lista de Valar».
 */

const MINIMO = 3;
const MINIMO_LOCAL = 2;
const PAUSA_MS = 350;
const MOSTRAR = 8;
/** Con las otras dos fuentes, cada sección muestra menos para que quepan. */
const POR_SECCION = 5;

/** Lo que se muestra de cada material: sirve el de la lista local y el que trae Pagnol. */
type Sugerencia = NombreDeMaterial;

/** La unidad de Pagnol es texto libre ("Unidad", "Und.", "Metro"); la línea usa la abreviatura. */
export function unidadDesdePagnol(texto: string) {
  const t = texto.trim().toLowerCase().replace(/\.$/, "");
  const tabla: [RegExp, string][] = [
    [/^unidad(es)?$|^und?$|^uds?$|^u$/, "UN"],
    [/^metros?$|^m$/, "M"],
    [/^metros? cuadrados?$|^m2$/, "M2"],
    [/^metros? c[uú]bicos?$|^m3$/, "M3"],
    [/^kilos?$|^kilogramos?$|^kg$/, "KG"],
    [/^litros?$|^lt$|^l$/, "LT"],
    [/^pares?$/, "PAR"],
    [/^cajas?$/, "CJ"],
    [/^rollos?$/, "ROLLO"],
    [/^sets?$|^juegos?$/, "SET"],
    [/^galones?$/, "GL"],
  ];
  return tabla.find(([re]) => re.test(t))?.[1] ?? (texto.trim().toUpperCase().slice(0, 8) || "UN");
}

const claseTitulo = "border-b border-mist bg-mist/30 px-3 py-1.5 text-xs font-semibold uppercase tracking-[0.14em] text-ink-soft";
const claseOpcion = "flex w-full items-start justify-between gap-3 px-3 py-2 text-left hover:bg-mist/50";

export function CampoConPagnol({
  valor,
  alCambiar,
  alElegir,
  enlazado,
  className,
  placeholder,
  ariaLabel,
  list,
  onPaste,
  sugerencias = false,
}: {
  valor: string;
  /** Escribir a mano. Quien lo usa suelta la referencia a Pagnol si la había. */
  alCambiar: (texto: string) => void;
  alElegir: (material: NombreDeMaterial) => void;
  /** El código del material enlazado, para mostrarlo bajo el campo. */
  enlazado?: string | null;
  className?: string;
  placeholder?: string;
  ariaLabel?: string;
  /** Un `datalist` propio (el catálogo de artículos de Valar) sigue funcionando. */
  list?: string;
  onPaste?: React.ClipboardEventHandler<HTMLInputElement>;
  /** Sumar lo ya comprado por Valar y las sugerencias genéricas (donde se escribe un nombre libre). */
  sugerencias?: boolean;
}) {
  const [abierto, setAbierto] = useState(false);
  const [buscado, setBuscado] = useState("");
  const [remotos, setRemotos] = useState<Sugerencia[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [buscando, setBuscando] = useState(false);
  const [escribio, setEscribio] = useState(false);
  const [agregando, setAgregando] = useState(false);
  const [aviso, setAviso] = useState<{ tono: "ok" | "error"; texto: string } | null>(null);

  /* La lista de nombres, si ya llegó: se busca en el momento, palabra por
     palabra. Mientras no llega (o si Pagnol falló), se busca en Pagnol como antes. */
  const { lista } = useNombresDeMateriales(abierto);
  const { lista: deValar } = useNombresDeValar(sugerencias && abierto);
  const q = valor.trim();
  const cuantos = sugerencias ? POR_SECCION : MOSTRAR;
  const local = useMemo(() => (lista && q.length >= MINIMO_LOCAL ? buscarEnLista(lista, q, cuantos) : null), [lista, q, cuantos]);
  const debeBuscar = !lista && abierto && escribio && q.length >= MINIMO && q !== buscado;
  const resultados = local ?? remotos;

  /* Las otras dos fuentes, sin repetir lo que ya se ofrece más arriba. */
  const extra = useMemo(() => {
    if (!sugerencias || q.length < MINIMO_LOCAL) return { valar: [], genericos: [], exacto: true };
    const vistos = new Set(resultados.map((m) => normalizar(m.nombre)));
    const valar = deValar ? buscarEnLista(deValar, q, POR_SECCION + 3).filter((n) => !vistos.has(normalizar(n.nombre))).slice(0, POR_SECCION) : [];
    valar.forEach((n) => vistos.add(normalizar(n.nombre)));
    const genericos = buscarEnLista(sugerenciasGenericas(), q, POR_SECCION + 5)
      .filter((n) => !vistos.has(normalizar(n.nombre)))
      .slice(0, POR_SECCION);
    // ¿Lo escrito ya existe tal cual en alguna fuente? Entonces no se ofrece agregarlo.
    const clave = normalizar(q);
    const exacto =
      (lista ?? resultados).some((m) => normalizar(m.nombre) === clave) ||
      (deValar ?? []).some((n) => normalizar(n.nombre) === clave) ||
      sugerenciasGenericas().some((n) => normalizar(n.nombre) === clave);
    return { valar, genericos, exacto };
  }, [sugerencias, q, resultados, deValar, lista]);

  useEffect(() => {
    if (!debeBuscar) return;
    const control = new AbortController();
    const espera = setTimeout(() => {
      setBuscando(true);
      buscarMaterialesEnPagnol(q, control.signal)
        .then((r) => {
          setBuscado(q);
          if (r.ok) {
            setRemotos(r.datos.filter((m) => m.activo).slice(0, cuantos));
            setError(null);
          } else {
            setRemotos([]);
            setError(r.error);
          }
        })
        .catch(() => undefined) // cancelada por una búsqueda más nueva
        .finally(() => setBuscando(false));
    }, PAUSA_MS);
    return () => {
      clearTimeout(espera);
      control.abort();
    };
  }, [debeBuscar, q, cuantos]);

  const mostrar = sugerencias
    ? abierto && escribio && q.length >= MINIMO_LOCAL
    : local
      ? abierto && escribio
      : abierto && escribio && q.length >= MINIMO && (resultados.length > 0 || error || buscando);

  /** Elegir un nombre de Valar o genérico: solo se escribe, no se enlaza. */
  function escribirNombre(nombre: string) {
    setEscribio(false);
    setAbierto(false);
    alCambiar(nombre);
  }

  async function agregar() {
    setAgregando(true);
    const r = await agregarNombreDeValar(q);
    setAgregando(false);
    if (r.ok) {
      setAviso({ tono: "ok", texto: "Agregado a la lista de Valar." });
      escribirNombre(q);
    } else {
      setAviso({ tono: "error", texto: `No se pudo agregar: ${r.error}` });
    }
  }

  /* El menú va «fixed» junto al campo: dentro de una tabla con desplazamiento
     horizontal (`overflow-x-auto`) un menú absoluto quedaba cortado. Sigue
     dentro del diálogo, así que el foco y el teclado no cambian. Si abajo no
     cabe, se abre hacia arriba. */
  const campo = useRef<HTMLInputElement>(null);
  const [lugar, setLugar] = useState<React.CSSProperties | null>(null);
  useLayoutEffect(() => {
    if (!mostrar) return;
    const ubicar = () => {
      const r = campo.current?.getBoundingClientRect();
      if (!r) return;
      const abajo = window.innerHeight - r.bottom - 12;
      const arriba = r.top - 12;
      const haciaArriba = abajo < 220 && arriba > abajo;
      const alto = Math.min(416, haciaArriba ? arriba : abajo);
      setLugar({
        position: "fixed",
        left: r.left,
        width: Math.max(r.width, 300),
        maxHeight: alto,
        ...(haciaArriba ? { bottom: window.innerHeight - r.top + 4 } : { top: r.bottom + 4 }),
      });
    };
    ubicar();
    window.addEventListener("scroll", ubicar, true);
    window.addEventListener("resize", ubicar);
    return () => {
      window.removeEventListener("scroll", ubicar, true);
      window.removeEventListener("resize", ubicar);
    };
  }, [mostrar]);

  const sinNada = resultados.length === 0 && extra.valar.length === 0 && extra.genericos.length === 0;
  // Se puede agregar si la lista de Valar está (la 0158 aplicada) y lo escrito no existe en ninguna fuente.
  const puedeAgregar = sugerencias && deValar !== null && q.length >= MINIMO && !extra.exacto;

  return (
    <div className="relative">
      <input
        ref={campo}
        aria-label={ariaLabel}
        list={list}
        value={valor}
        placeholder={placeholder}
        onPaste={onPaste}
        onChange={(e) => {
          // Después de elegir, el foco sigue en el campo: seguir escribiendo vuelve a abrir el menú.
          setAbierto(true);
          setEscribio(true);
          setAviso(null);
          alCambiar(e.target.value);
        }}
        onFocus={() => setAbierto(true)}
        // Con pausa: si se hizo clic en una sugerencia, el clic llega antes de cerrar.
        onBlur={() => setTimeout(() => setAbierto(false), 150)}
        onKeyDown={(e) => e.key === "Escape" && setAbierto(false)}
        className={className}
      />
      {enlazado && <span className="mt-1 block text-xs text-cyan-deep">Pagnol · {enlazado}</span>}
      {aviso && <span className={`mt-1 block text-xs ${aviso.tono === "ok" ? "text-ink-soft" : "text-peligro"}`}>{aviso.texto}</span>}

      {mostrar && lugar && (
        <div style={lugar} className="z-70 overflow-y-auto rounded-xl border border-mist-deep bg-white shadow-lg">
          {(!sugerencias || resultados.length > 0 || (!local && (buscando || error))) && (
            <>
              <p className={claseTitulo}>
                Catálogo Pagnol{sugerencias ? " · queda enlazado" : ""}
                {!local && buscando ? " · buscando…" : ""}
              </p>
              {!local && error ? (
                <p className="px-3 py-2 text-xs text-alerta">{error}</p>
              ) : (
                <ul>
                  {resultados.map((m) => (
                    <li key={m.id}>
                      <button
                        type="button"
                        onMouseDown={(e) => e.preventDefault()}
                        onClick={() => {
                          setEscribio(false);
                          setAbierto(false);
                          alElegir(m);
                        }}
                        className={claseOpcion}
                      >
                        <span className="min-w-0">
                          <span className="block truncate text-sm text-ink">{m.nombre}</span>
                          <span className="block text-xs text-ink-soft">
                            {m.codigo} · {m.unidad_medida}
                            {m.categoria ? ` · ${m.categoria}` : ""}
                          </span>
                        </span>
                        {m.stock_actual !== null && (
                          <span className="shrink-0 text-xs tabular-nums text-ink-soft">stock {m.stock_actual.toLocaleString("es-CL")}</span>
                        )}
                      </button>
                    </li>
                  ))}
                  {!sugerencias && (local || !buscando) && resultados.length === 0 && (
                    <li className="px-3 py-2 text-xs text-ink-soft">Sin coincidencias en Pagnol. Puedes dejarlo escrito a mano.</li>
                  )}
                </ul>
              )}
            </>
          )}

          {extra.valar.length > 0 && (
            <>
              <p className={claseTitulo}>Ya comprado por Valar</p>
              <ul>
                {extra.valar.map((n) => (
                  <li key={`v-${n.id}`}>
                    <button type="button" onMouseDown={(e) => e.preventDefault()} onClick={() => escribirNombre(n.nombre)} className={claseOpcion}>
                      <span className="min-w-0 truncate text-sm text-ink">{n.nombre}</span>
                      {n.veces > 1 && <span className="shrink-0 text-xs tabular-nums text-ink-soft">{n.veces} veces</span>}
                    </button>
                  </li>
                ))}
              </ul>
            </>
          )}

          {extra.genericos.length > 0 && (
            <>
              <p className={claseTitulo}>Sugerencias</p>
              <ul>
                {extra.genericos.map((n) => (
                  <li key={`g-${n.nombre}`}>
                    <button type="button" onMouseDown={(e) => e.preventDefault()} onClick={() => escribirNombre(n.nombre)} className={claseOpcion}>
                      <span className="min-w-0 truncate text-sm text-ink">{n.nombre}</span>
                    </button>
                  </li>
                ))}
              </ul>
            </>
          )}

          {sugerencias && sinNada && !buscando && (
            <p className="px-3 py-2 text-xs text-ink-soft">Sin coincidencias. Puedes dejarlo escrito a mano.</p>
          )}

          {puedeAgregar && (
            <button
              type="button"
              disabled={agregando}
              onMouseDown={(e) => e.preventDefault()}
              onClick={() => void agregar()}
              className="flex w-full items-center gap-2 border-t border-mist px-3 py-2.5 text-left text-sm font-semibold text-cyan-deep hover:bg-cyan/5 disabled:opacity-60"
            >
              <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" aria-hidden="true">
                <path d="M12 5v14M5 12h14" strokeLinecap="round" />
              </svg>
              <span className="min-w-0 truncate">{agregando ? "Agregando…" : `Agregar «${q}» a la lista de Valar`}</span>
            </button>
          )}
        </div>
      )}
    </div>
  );
}
