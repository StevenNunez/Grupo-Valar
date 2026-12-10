"use client";

import type { ItemPegado } from "@/lib/pegado-solicitud";
import type { NombreDeMaterial } from "@/lib/pagnol/tipos";

const claseCelda =
  "w-full rounded-lg border border-mist-deep bg-white px-2.5 py-1.5 text-sm text-ink outline-none transition-colors focus:border-cyan";

/** Lo pegado, ya leído, con su unidad resuelta y el material de Pagnol que le corresponde si es idéntico. */
export type ItemLeido = Omit<ItemPegado, "unidad"> & { unidad: string; material: NombreDeMaterial | null };

/**
 * Pegar un listado en la solicitud: el texto, la vista previa de cómo se leyó
 * (y qué quedó enlazado a Pagnol) y el botón que lo agrega. El formato de
 * Excel se descarga desde acá para que quien recibe listados los ordene igual.
 */
export function PanelListadoSolicitud({
  texto,
  setTexto,
  items,
  listaCargada,
  alAgregar,
  alCerrar,
}: {
  texto: string;
  setTexto: (t: string) => void;
  items: ItemLeido[];
  /** Si la lista de Pagnol todavía no llega, nada se enlaza solo (se puede elegir después). */
  listaCargada: boolean;
  alAgregar: () => void;
  alCerrar: () => void;
}) {
  const enlazados = items.filter((i) => i.material).length;
  return (
    <div className="mb-5 rounded-xl border border-mist-deep bg-mist/30 p-4">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <label className="block text-sm font-semibold text-ink" htmlFor="pegado-solicitud">
            Pega el listado
          </label>
          <p className="mt-1 max-w-2xl text-xs leading-relaxed text-ink-soft">
            Copia las filas desde Excel o Sheets (Descripción, Unidad, Cantidad, Observación) y pégalas acá. También sirve
            una lista simple, un ítem por línea. El encabezado y las filas vacías se ignoran.
          </p>
        </div>
        <a
          href="/formatos/solicitud-de-pedido.xlsx"
          download
          className="inline-flex shrink-0 items-center gap-1.5 rounded-full border border-mist-deep bg-white px-3.5 py-1.5 text-xs font-semibold text-ink-soft transition-colors hover:border-ink hover:text-ink"
        >
          <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true">
            <path d="M12 4v11m0 0-4-4m4 4 4-4M5 19h14" strokeLinecap="round" strokeLinejoin="round" />
          </svg>
          Descargar formato Excel
        </a>
      </div>

      <textarea
        id="pegado-solicitud"
        rows={5}
        value={texto}
        onChange={(e) => setTexto(e.target.value)}
        placeholder={"Guantes de nitrilo talla L\tPAR\t20\tReposición turno B\nCinta aislante negra\tUN\t10"}
        className={`${claseCelda} mt-3 font-mono text-xs`}
        autoFocus
      />

      {texto.trim() && items.length === 0 && (
        <p className="mt-2 text-xs text-alerta">No se reconoció ningún ítem. Revisa que cada fila tenga una descripción.</p>
      )}

      {items.length > 0 && (
        <div className="mt-3">
          <ul className="max-h-60 overflow-y-auto rounded-lg border border-mist bg-white text-xs">
            {items.map((item, i) => (
              <li key={i} className="flex items-start justify-between gap-4 border-b border-mist px-3 py-1.5 last:border-0">
                <span className="min-w-0">
                  <span className="block truncate text-ink">{item.material?.nombre ?? item.descripcion}</span>
                  <span className="block text-ink-soft">
                    {item.material ? `Pagnol · ${item.material.codigo}` : "Queda escrito tal cual"}
                    {item.observacion ? ` · ${item.observacion}` : ""}
                  </span>
                </span>
                <span className="shrink-0 tabular-nums text-ink-soft">
                  {item.cantidad.toLocaleString("es-CL")} {item.unidad}
                </span>
              </li>
            ))}
          </ul>
          <div className="mt-3 flex flex-wrap items-center justify-between gap-3">
            <span className="text-xs text-ink-soft">
              {items.length} {items.length === 1 ? "ítem" : "ítems"}
              {listaCargada
                ? ` · ${enlazados} ${enlazados === 1 ? "enlazado" : "enlazados"} a Pagnol`
                : " · buscando en Pagnol…"}
              {listaCargada && enlazados < items.length && " · los demás puedes enlazarlos después en su línea"}
            </span>
            <div className="flex gap-2">
              <button
                type="button"
                onClick={alCerrar}
                className="rounded-full px-4 py-2 text-xs font-semibold text-ink-soft hover:text-ink"
              >
                Cancelar
              </button>
              <button
                type="button"
                onClick={alAgregar}
                className="rounded-full bg-cyan-deep px-4 py-2 text-xs font-semibold text-white hover:bg-cyan-hondo"
              >
                Agregar {items.length} {items.length === 1 ? "ítem" : "ítems"}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
