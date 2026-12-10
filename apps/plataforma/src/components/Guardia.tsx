"use client";

import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import { reportarError } from "@/lib/errores";
import { comoVaLaEntrada, ProveedorUsuario, useSesion } from "@/lib/sesion";

/**
 * Resuelve la sesión una sola vez para todo el panel y la reparte por contexto.
 *
 * Es comodidad, no seguridad: evita mostrar pantallas vacías a quien no inició
 * sesión. Lo que protege los datos son las políticas RLS —aunque alguien se
 * salte esto, Postgres no le devuelve una sola fila.
 */
export function Guardia({ children }: { children: React.ReactNode }) {
  const router = useRouter();
  const sesion = useSesion();

  const tarda = useTardanza(sesion.estado === "cargando");

  useEffect(() => {
    if (sesion.estado === "sin-sesion") router.replace("/");
  }, [sesion.estado, router]);

  if (sesion.estado === "error") {
    return (
      <>
        <EsqueletoDelMarco />
        <AvisoDeEntrada mensaje={sesion.mensaje} onReintentar={sesion.reintentar} />
      </>
    );
  }

  /* Mientras se confirma la sesión (solo la primera vez de la pestaña: después
     abre con el perfil guardado), el esqueleto del marco y no un cartel. */
  if (sesion.estado !== "con-sesion") {
    return (
      <>
        <EsqueletoDelMarco />
        {tarda && (
          <AvisoDeEntrada
            mensaje="Está tardando más de lo normal. Suele ser la conexión: vuelve a intentar."
            onReintentar={() => window.location.reload()}
          />
        )}
      </>
    );
  }

  return <ProveedorUsuario value={sesion.usuario}>{children}</ProveedorUsuario>;
}

/** Cuánto se espera antes de ofrecer reintentar. Abrir toma menos de 1 s. */
const ESPERA_RAZONABLE_MS = 15_000;

/**
 * Pasa a `true` si se sigue esperando después de lo razonable. Antes, la
 * persona quedaba frente al esqueleto sin saber que recargar lo arreglaba; ahora
 * se le ofrece, y queda registrado para saber cuántas veces pasa.
 */
function useTardanza(esperando: boolean) {
  const [tarda, setTarda] = useState(false);
  useEffect(() => {
    if (!esperando) return;
    const reloj = setTimeout(() => {
      setTarda(true);
      reportarError("entrada: la sesión no respondió", new Error(`Más de ${ESPERA_RAZONABLE_MS / 1000} s abriendo la plataforma: ${comoVaLaEntrada()}`));
    }, ESPERA_RAZONABLE_MS);
    return () => {
      clearTimeout(reloj);
      setTarda(false);
    };
  }, [esperando]);
  return tarda;
}

function AvisoDeEntrada({ mensaje, onReintentar }: { mensaje: string; onReintentar: () => void }) {
  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-ink/20 p-4" role="alertdialog" aria-labelledby="aviso-entrada">
      <div className="w-full max-w-sm rounded-2xl border border-mist-deep bg-white p-6 text-center shadow-xl">
        <h2 id="aviso-entrada" className="font-display text-xl font-semibold text-ink">
          No pudimos abrir la plataforma
        </h2>
        <p className="mt-2 text-sm text-ink-soft">{mensaje}</p>
        <button
          type="button"
          onClick={onReintentar}
          autoFocus
          className="mt-5 inline-flex items-center justify-center rounded-full bg-cyan-deep px-6 py-3 font-semibold text-white transition-colors hover:bg-cyan-hondo"
        >
          Volver a intentar
        </button>
      </div>
    </div>
  );
}

/** La forma de la plataforma —barra superior, menú lateral, tarjetas y tabla— en gris. */
function EsqueletoDelMarco() {
  return (
    <div className="min-h-svh bg-mist/30" aria-busy="true" aria-live="polite">
      <span className="sr-only">Abriendo la plataforma…</span>
      <div className="flex h-16 items-center justify-between border-b border-mist-deep bg-white px-4 sm:px-6">
        <div className="h-7 w-28 animate-pulse rounded-lg bg-mist" />
        <div className="h-9 w-9 animate-pulse rounded-full bg-mist" />
      </div>
      <div className="flex">
        <aside className="hidden w-64 shrink-0 flex-col gap-3 border-r border-mist-deep bg-white p-5 lg:flex">
          {[0, 1, 2, 3, 4, 5].map((i) => (
            <div key={i} className="h-9 animate-pulse rounded-xl bg-mist/70" />
          ))}
        </aside>
        <main className="min-w-0 flex-1 p-4 sm:p-8">
          <div className="h-9 w-64 max-w-full animate-pulse rounded-lg bg-mist" />
          <div className="mt-3 h-4 w-96 max-w-full animate-pulse rounded bg-mist/70" />
          <div className="mt-8 grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
            {[0, 1, 2, 3].map((i) => (
              <div key={i} className="h-28 animate-pulse rounded-2xl border border-mist-deep bg-white" />
            ))}
          </div>
          <div className="mt-6 h-96 animate-pulse rounded-2xl border border-mist-deep bg-white" />
        </main>
      </div>
    </div>
  );
}
