"use client";

import Link from "next/link";
import { useRef, useState } from "react";

export type OpcionDeMenu = { titulo: string; nota?: string; href?: string; alElegir?: () => void; deshabilitada?: boolean };

/** Lo que se usa de vez en cuando, en un solo botón: la acción principal queda a la vista. */
export function MenuMas({ opciones, titulo = "Más" }: { opciones: OpcionDeMenu[]; titulo?: string }) {
  const [abierto, setAbierto] = useState(false);
  const boton = useRef<HTMLButtonElement>(null);
  const clase = "block w-full px-4 py-2.5 text-left text-sm font-semibold text-ink hover:bg-mist/50 focus-visible:bg-mist/50 disabled:opacity-50";
  const contenido = (o: OpcionDeMenu) => <>{o.titulo}{o.nota && <span className="block text-xs font-normal text-ink-soft">{o.nota}</span>}</>;
  return (
    <div className="relative"
      onBlur={(e) => { if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setAbierto(false); }}
      onKeyDown={(e) => { if (e.key === "Escape" && abierto) { setAbierto(false); boton.current?.focus(); } }}>
      <button ref={boton} type="button" aria-expanded={abierto} onClick={() => setAbierto((a) => !a)}
        className="inline-flex min-h-10 items-center gap-2 rounded-full border border-mist-deep bg-white px-4 py-2 text-sm font-semibold text-ink transition-colors hover:border-ink">
        {titulo}
        <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" aria-hidden="true" className={`transition-transform ${abierto ? "rotate-180" : ""}`}>
          <path d="m6 9 6 6 6-6" strokeLinecap="round" strokeLinejoin="round" />
        </svg>
      </button>
      {abierto && (
        <ul className="absolute left-0 z-20 mt-2 w-72 max-w-[calc(100vw-3rem)] overflow-hidden rounded-xl border border-mist-deep bg-white py-1 shadow-lg sm:left-auto sm:right-0">
          {opciones.map((o) => (
            <li key={o.titulo}>
              {o.href
                ? <Link href={o.href} className={clase}>{contenido(o)}</Link>
                : <button type="button" disabled={o.deshabilitada} onClick={() => { setAbierto(false); o.alElegir?.(); }} className={clase}>{contenido(o)}</button>}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
