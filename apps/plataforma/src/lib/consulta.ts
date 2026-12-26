"use client";

import { useCallback, useEffect, useState } from "react";
import { explicarError, reportarError } from "./errores";

/**
 * Estado de una consulta a Supabase.
 *
 * Las tres vistas —cargando, error y listo— salen siempre en ese orden, así
 * ninguna pantalla del módulo tiene que inventarse su propio manejo.
 */
export type EstadoConsulta<T> =
  | { estado: "cargando" }
  | { estado: "error"; mensaje: string; reintentar?: () => void }
  | { estado: "listo"; datos: T };

export type Consulta<T> = {
  estado: EstadoConsulta<T>;
  /** Vuelve a pedir los datos. Se llama después de crear, editar o borrar. */
  recargar: () => void;
  /** Se está mostrando lo guardado mientras llega lo nuevo. */
  actualizando: boolean;
};

/* ── Lo último que se vio, por pantalla ───────────────────────────────────────
   Una pantalla que se abre a cada rato no tiene por qué partir en blanco: se
   muestra lo último que se vio y se actualiza por detrás. Vive en memoria
   (navegar dentro de la plataforma) y en sessionStorage (recargar la pestaña),
   que se borra solo al cerrarla. La clave lleva usuario y empresa, y todo se
   olvida al cerrar sesión: nadie ve lo que vio otro. */

const memoria = new Map<string, unknown>();
/* Con otro prefijo que el de antes de diciembre de 2026: aquellos datos podían
   tener un Map guardado como {} y rompían la pantalla al abrirla. */
const PREFIJO = "consulta2:";

/* JSON no sabe de Map ni de Set: los deja en {} sin avisar, y la pantalla que
   después hace `.get()` se cae. Van con una marca y vuelven a ser lo que eran. */
export function aTexto(datos: unknown): string {
  return JSON.stringify(datos, (_, v: unknown) =>
    v instanceof Map ? { $mapa: [...v] } : v instanceof Set ? { $conjunto: [...v] } : v,
  );
}

export function deTexto<T>(texto: string): T {
  return JSON.parse(texto, (_, v) => {
    if (v && Array.isArray(v.$mapa)) return new Map(v.$mapa);
    if (v && Array.isArray(v.$conjunto)) return new Set(v.$conjunto);
    return v;
  }) as T;
}

function leerGuardado<T>(clave: string): T | undefined {
  if (memoria.has(clave)) return memoria.get(clave) as T;
  try {
    const texto = sessionStorage.getItem(PREFIJO + clave);
    if (texto === null) return undefined;
    const datos = deTexto<T>(texto);
    memoria.set(clave, datos);
    return datos;
  } catch {
    return undefined;
  }
}

function guardar(clave: string, datos: unknown) {
  memoria.set(clave, datos);
  try {
    sessionStorage.setItem(PREFIJO + clave, aTexto(datos));
  } catch {
    // Sin espacio o sin almacenamiento: queda en memoria, que es lo principal.
  }
}

/** Al cerrar sesión. */
export function olvidarConsultas() {
  memoria.clear();
  try {
    for (const k of Object.keys(sessionStorage)) {
      // También lo guardado con el prefijo anterior.
      if (/^consulta2?:/.test(k)) sessionStorage.removeItem(k);
    }
  } catch {
    // Nada que borrar.
  }
}

/* Un fallo pasajero (la base ocupada, un corte de red) casi siempre se arregla
   solo con volver a pedir. Supabase no cobra por consulta, así que se reintenta
   antes de molestar a la persona. Un error de verdad (permiso, dato inválido)
   no se reintenta: fallaría igual. */
const INTENTOS = 3;
const ESPERA_MS = 1500;

function esPasajero(mensaje: string): boolean {
  return /statement timeout|timeout|timed out|failed to fetch|network|fetch failed|load failed|connection|temporarily|\b(502|503|504|520|522|524)\b/i.test(
    mensaje,
  );
}

const esperar = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

/**
 * @param clave  Si viene, la pantalla abre con lo último que se vio y lo
 *               refresca sin volver a "cargando". Los datos son JSON,
 *               y además Map y Set; nada de Date.
 */
export function useConsulta<T>(consultar: () => Promise<T>, clave?: string): Consulta<T> {
  const [estado, setEstado] = useState<EstadoConsulta<T>>(() => {
    const guardado = clave ? leerGuardado<T>(clave) : undefined;
    return guardado === undefined ? { estado: "cargando" } : { estado: "listo", datos: guardado };
  });
  const [actualizando, setActualizando] = useState(estado.estado === "listo");
  const [version, setVersion] = useState(0);

  const recargar = useCallback(() => {
    // Si estaba en error, vuelve a mostrar el "cargando" mientras reintenta.
    setEstado((actual) => (actual.estado === "error" ? { estado: "cargando" } : actual));
    setVersion((v) => v + 1);
  }, []);

  useEffect(() => {
    let vigente = true;

    const conReintentos = async (): Promise<T> => {
      for (let intento = 1; ; intento++) {
        try {
          return await consultar();
        } catch (e) {
          const mensaje = e instanceof Error ? e.message : String(e);
          if (intento >= INTENTOS || !esPasajero(mensaje) || !vigente) throw e;
          await esperar(ESPERA_MS * intento);
          if (!vigente) throw e;
        }
      }
    };

    conReintentos()
      .then((datos) => {
        if (!vigente) return;
        if (clave) guardar(clave, datos);
        setEstado({ estado: "listo", datos });
        setActualizando(false);
      })
      .catch((e: unknown) => {
        if (!vigente) return;
        const mensaje = e instanceof Error ? e.message : String(e);
        // Si es un error que la pantalla no sabe explicar (o la base tardó de más), queda registrado.
        if (explicarError(e).reportar) reportarError(`cargar ${clave?.split(":").slice(2).join(":") || "datos"}`, e);
        setActualizando(false);
        // Con algo en pantalla, un fallo al refrescar no lo borra.
        setEstado((actual) => {
          if (actual.estado === "listo") {
            console.warn("No se pudo actualizar:", mensaje);
            return actual;
          }
          return { estado: "error", mensaje, reintentar: recargar };
        });
      });

    return () => {
      vigente = false;
    };
    // `consultar` se define en el módulo y no cambia entre renders; lo que
    // dispara una recarga es `version`.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [version]);

  return { estado, recargar, actualizando };
}
