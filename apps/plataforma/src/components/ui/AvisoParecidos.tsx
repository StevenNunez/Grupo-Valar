"use client";

import { useState } from "react";
import { Dialogo } from "./Formulario";
import { Chip } from "./Chip";
import { buscarParecidos, tituloOrigen, type DocumentoARevisar, type Parecido } from "@/lib/duplicados";
import { formatearFecha, formatearPesos } from "@/lib/formato";

/**
 * El aviso de gasto posiblemente repetido (0151), antes de guardar.
 *
 *   const parecidos = useAvisoParecidos();
 *   …al enviar: void parecidos.revisarYGuardar(docs, idQueSeEdita, () => f.enviar(…));
 *   …en el JSX, fuera del <form>: {parecidos.aviso}
 *
 * Si no hay nada parecido, guarda de inmediato. Si lo hay, muestra qué y deja
 * «Volver a revisar» o «Guardar igual»: avisa, no bloquea.
 */
export function useAvisoParecidos(etiquetaDe?: (clave: string) => string) {
  const [pendiente, setPendiente] = useState<{ parecidos: Parecido[]; guardar: () => void } | null>(null);
  const [revisando, setRevisando] = useState(false);

  async function revisarYGuardar(docs: DocumentoARevisar[], excluir: string | null, guardar: () => void) {
    if (revisando) return;
    setRevisando(true);
    let parecidos: Parecido[] = [];
    try {
      parecidos = await buscarParecidos(docs, excluir);
    } finally {
      setRevisando(false);
    }
    if (parecidos.length === 0) return guardar();
    setPendiente({ parecidos, guardar });
  }

  const aviso = pendiente && (
    <AvisoParecidos
      parecidos={pendiente.parecidos}
      etiquetaDe={etiquetaDe}
      alVolver={() => setPendiente(null)}
      alGuardar={() => {
        const guardar = pendiente.guardar;
        setPendiente(null);
        guardar();
      }}
    />
  );

  return { revisarYGuardar, revisando, aviso };
}

function AvisoParecidos({ parecidos, etiquetaDe, alVolver, alGuardar }: {
  parecidos: Parecido[];
  etiquetaDe?: (clave: string) => string;
  alVolver: () => void;
  alGuardar: () => void;
}) {
  const seguro = parecidos.some((p) => p.nivel === "seguro");
  return (
    <Dialogo abierto alCerrar={alVolver} ancho="max-w-2xl"
      titulo={seguro ? "Este gasto parece estar ya cargado" : "Hay un gasto parecido ya cargado"}
      descripcion="Revisa antes de guardar: un mismo gasto cargado dos veces se cuenta dos veces en el contrato.">
      <div className="px-6 py-5">
        <ul className="divide-y divide-mist rounded-xl border border-mist-deep">
          {parecidos.map((p, i) => (
            <li key={`${p.compraId}-${p.documento}-${i}`} className="flex flex-wrap items-start justify-between gap-3 px-4 py-3 text-sm">
              <span className="min-w-0">
                <span className="block font-semibold text-ink">{p.nombre || "—"}{p.documento ? ` · ${p.documento}` : ""}</span>
                <span className="block text-xs text-ink-soft">
                  {tituloOrigen[p.origen]} · {p.compraId} · {p.contratoId} · {formatearFecha(p.fecha)}
                  {etiquetaDe ? ` · se parece a: ${etiquetaDe(p.clave)}` : ""}
                </span>
              </span>
              <span className="flex shrink-0 items-center gap-2">
                <span className="font-semibold tabular-nums text-ink">{formatearPesos(p.total)}</span>
                <Chip tono={p.nivel === "seguro" ? "critico" : "aviso"}>{p.nivel === "seguro" ? "Mismo N° de documento" : "Mismo monto y proveedor"}</Chip>
              </span>
            </li>
          ))}
        </ul>
        <p className="mt-4 text-sm leading-relaxed text-ink-soft">
          Si es otro gasto (por ejemplo, dos boletas iguales en el mismo comercio), guárdalo igual. Si es el mismo, vuelve y no lo cargues de nuevo.
        </p>
      </div>
      <div className="flex flex-wrap justify-end gap-3 border-t border-mist px-6 py-5">
        <button type="button" onClick={alVolver}
          className="rounded-full bg-ink px-5 py-2.5 text-sm font-semibold text-white hover:bg-ink/90">
          Volver a revisar
        </button>
        <button type="button" onClick={alGuardar}
          className="rounded-full border border-mist-deep px-5 py-2.5 text-sm font-semibold text-ink-soft hover:border-ink hover:text-ink">
          Guardar igual
        </button>
      </div>
    </Dialogo>
  );
}
