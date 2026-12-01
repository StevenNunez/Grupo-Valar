"use client";

import { useEffect, useRef, useState, type ReactNode } from "react";
import { supabase } from "@/lib/supabase";

/**
 * El asistente: un botón flotante que abre una conversación. Solo aparece a
 * quien está en `asistente_acceso` (0133); a los demás no les carga nada.
 *
 * La conversación completa (con lo que devuelve Claude, tal cual) vive acá y
 * viaja entera en cada pregunta. Lo que se muestra es solo el texto.
 */

type Mensaje = { role: "user" | "assistant"; content: unknown };
type Burbuja = { quien: "yo" | "asistente" | "error"; texto: string; costo?: number };

const EJEMPLOS = [
  "¿Cuánto pago en diciembre a proveedores por las OC de octubre y noviembre?",
  "¿A qué proveedores les debo más hoy?",
  "¿Qué órdenes de compra siguen sin factura?",
];

export function Asistente() {
  const [puede, setPuede] = useState(false);
  const [abierto, setAbierto] = useState(false);
  const [conversacion, setConversacion] = useState<Mensaje[]>([]);
  const [burbujas, setBurbujas] = useState<Burbuja[]>([]);
  const [borrador, setBorrador] = useState("");
  const [pensando, setPensando] = useState(false);
  const final = useRef<HTMLDivElement>(null);

  useEffect(() => {
    let vivo = true;
    supabase.rpc("puede_usar_asistente").then(({ data }) => {
      if (vivo) setPuede(data === true);
    });
    return () => {
      vivo = false;
    };
  }, []);

  useEffect(() => {
    final.current?.scrollIntoView({ behavior: "smooth", block: "end" });
  }, [burbujas, pensando]);

  if (!puede) return null;

  async function preguntar(texto: string) {
    const pregunta = texto.trim();
    if (!pregunta || pensando) return;
    setBorrador("");
    setBurbujas((b) => [...b, { quien: "yo", texto: pregunta }]);
    setPensando(true);
    const mensajes = [...conversacion, { role: "user" as const, content: pregunta }];
    try {
      const { data } = await supabase.auth.getSession();
      const token = data.session?.access_token;
      if (!token) throw new Error("La sesión expiró. Vuelve a ingresar.");
      const r = await fetch("/api/asistente/", {
        method: "POST",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
        body: JSON.stringify({ mensajes }),
      });
      const res = (await r.json()) as { ok: boolean; error?: string; mensajes?: Mensaje[]; texto?: string; costoUsd?: number };
      if (!res.ok || !res.mensajes) throw new Error(res.error ?? "El asistente no pudo responder.");
      setConversacion(res.mensajes);
      setBurbujas((b) => [...b, { quien: "asistente", texto: res.texto ?? "", costo: res.costoUsd }]);
    } catch (e) {
      setBurbujas((b) => [...b, { quien: "error", texto: e instanceof Error ? e.message : "No se pudo conectar con el asistente." }]);
    } finally {
      setPensando(false);
    }
  }

  function nueva() {
    setConversacion([]);
    setBurbujas([]);
  }

  return (
    <>
      {!abierto && (
        <button
          type="button"
          onClick={() => setAbierto(true)}
          className="fixed bottom-5 right-5 z-[70] flex items-center gap-2 rounded-full bg-ink px-4 py-3 text-sm font-semibold text-white shadow-xl transition hover:bg-ink-soft print:hidden"
          aria-label="Abrir el asistente"
        >
          <svg viewBox="0 0 24 24" className="h-5 w-5" fill="none" stroke="currentColor" strokeWidth="1.8" aria-hidden="true">
            <path d="M12 3l1.8 4.7L18.5 9.5l-4.7 1.8L12 16l-1.8-4.7L5.5 9.5l4.7-1.8L12 3z" strokeLinejoin="round" />
            <path d="M18.5 15.5l.8 2 2 .8-2 .8-.8 2-.8-2-2-.8 2-.8.8-2z" strokeLinejoin="round" />
          </svg>
          Asistente
        </button>
      )}

      {abierto && (
        <section
          className="fixed inset-x-2 bottom-2 top-16 z-[70] flex flex-col overflow-hidden rounded-2xl border border-mist-deep bg-white shadow-2xl sm:inset-x-auto sm:bottom-5 sm:right-5 sm:top-auto sm:h-[min(42rem,85svh)] sm:w-[30rem] print:hidden"
          aria-label="Asistente"
        >
          <header className="flex items-center justify-between gap-2 bg-ink px-4 py-3 text-white">
            <div>
              <p className="font-display text-sm font-semibold">Asistente</p>
              <p className="text-xs text-white/70">Consulta los datos de la plataforma. Solo lee.</p>
            </div>
            <div className="flex items-center gap-1">
              {burbujas.length > 0 && (
                <button type="button" onClick={nueva} disabled={pensando} className="rounded-lg px-2 py-1 text-xs text-white/80 hover:bg-white/10 disabled:opacity-50">
                  Nueva
                </button>
              )}
              <button type="button" onClick={() => setAbierto(false)} className="rounded-lg px-2 py-1 text-lg leading-none hover:bg-white/10" aria-label="Cerrar el asistente">
                ×
              </button>
            </div>
          </header>

          <div className="flex-1 space-y-3 overflow-y-auto bg-mist/30 p-3 text-sm">
            {burbujas.length === 0 && (
              <div className="space-y-2">
                <p className="text-ink-soft">Pregunta en palabras normales. Por ejemplo:</p>
                {EJEMPLOS.map((e) => (
                  <button key={e} type="button" onClick={() => preguntar(e)} className="block w-full rounded-xl border border-mist-deep bg-white px-3 py-2 text-left text-ink hover:border-cyan">
                    {e}
                  </button>
                ))}
              </div>
            )}
            {burbujas.map((b, i) => (
              <div key={i} className={b.quien === "yo" ? "flex justify-end" : ""}>
                <div
                  className={
                    b.quien === "yo"
                      ? "max-w-[85%] rounded-2xl rounded-br-sm bg-cyan-deep px-3 py-2 text-white"
                      : b.quien === "error"
                        ? "rounded-2xl border border-peligro-borde bg-peligro-suave px-3 py-2 text-peligro"
                        : "rounded-2xl rounded-bl-sm border border-mist-deep bg-white px-3 py-2 text-ink"
                  }
                >
                  {b.quien === "asistente" ? <Texto md={b.texto} /> : b.texto}
                  {b.costo !== undefined && <p className="mt-1 text-right text-[11px] text-ink-soft/70">US$ {b.costo.toFixed(4)}</p>}
                </div>
              </div>
            ))}
            {pensando && (
              <p className="flex items-center gap-2 text-ink-soft">
                <span className="h-2 w-2 animate-pulse rounded-full bg-cyan" />
                Revisando los datos…
              </p>
            )}
            <div ref={final} />
          </div>

          <form
            onSubmit={(e) => {
              e.preventDefault();
              preguntar(borrador);
            }}
            className="flex items-end gap-2 border-t border-mist-deep p-2"
          >
            <textarea
              value={borrador}
              onChange={(e) => setBorrador(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter" && !e.shiftKey) {
                  e.preventDefault();
                  preguntar(borrador);
                }
              }}
              rows={2}
              maxLength={4000}
              placeholder="Escribe tu pregunta…"
              className="min-h-[2.75rem] flex-1 resize-none rounded-xl border border-mist-deep px-3 py-2 text-sm text-ink outline-none focus:border-cyan"
            />
            <button type="submit" disabled={pensando || !borrador.trim()} className="rounded-xl bg-ink px-4 py-2.5 text-sm font-semibold text-white disabled:opacity-40">
              Enviar
            </button>
          </form>
        </section>
      )}
    </>
  );
}

/* ── Markdown mínimo: párrafos, viñetas, tablas y negrita ─────────────────── */

function enLinea(t: string): ReactNode[] {
  return t.split(/(\*\*[^*]+\*\*)/g).map((p, i) =>
    p.startsWith("**") && p.endsWith("**") ? <strong key={i}>{p.slice(2, -2)}</strong> : p,
  );
}

function Texto({ md }: { md: string }) {
  const lineas = md.split("\n");
  const bloques: ReactNode[] = [];
  let i = 0;
  while (i < lineas.length) {
    const l = lineas[i];
    if (l.trim().startsWith("|")) {
      const filas: string[][] = [];
      while (i < lineas.length && lineas[i].trim().startsWith("|")) {
        const celdas = lineas[i].trim().replace(/^\||\|$/g, "").split("|").map((c) => c.trim());
        if (!celdas.every((c) => /^:?-{2,}:?$/.test(c))) filas.push(celdas);
        i++;
      }
      const [cabeza, ...cuerpo] = filas;
      bloques.push(
        <div key={bloques.length} className="my-2 overflow-x-auto">
          <table className="w-full border-collapse text-xs">
            <thead>
              <tr>{cabeza?.map((c, j) => <th key={j} className="border-b border-mist-deep px-2 py-1 text-left font-semibold">{enLinea(c)}</th>)}</tr>
            </thead>
            <tbody>
              {cuerpo.map((f, k) => (
                <tr key={k} className="odd:bg-mist/30">
                  {f.map((c, j) => <td key={j} className={`px-2 py-1 ${/^-?\$?[\d.,]+%?$/.test(c.replace(/\*/g, "")) ? "text-right tabular-nums" : ""}`}>{enLinea(c)}</td>)}
                </tr>
              ))}
            </tbody>
          </table>
        </div>,
      );
      continue;
    }
    if (/^\s*[-•*]\s+/.test(l)) {
      const items: string[] = [];
      while (i < lineas.length && /^\s*[-•*]\s+/.test(lineas[i])) items.push(lineas[i++].replace(/^\s*[-•*]\s+/, ""));
      bloques.push(
        <ul key={bloques.length} className="my-1 list-disc space-y-0.5 pl-5">
          {items.map((t, k) => <li key={k}>{enLinea(t)}</li>)}
        </ul>,
      );
      continue;
    }
    if (l.trim()) bloques.push(<p key={bloques.length} className="my-1">{enLinea(l.replace(/^#+\s*/, ""))}</p>);
    i++;
  }
  return <div className="leading-relaxed">{bloques}</div>;
}
