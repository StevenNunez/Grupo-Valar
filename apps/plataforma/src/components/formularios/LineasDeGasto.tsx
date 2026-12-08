"use client";
import { ivaDe } from "@/lib/iva";

import { useState } from "react";
import { Etiqueta } from "../ui/Chip";
import { tipoSegunCategoria } from "@/lib/categorias";
import { tiposCompra, type TipoCompra } from "@/lib/egresos";
import { formatearPesos } from "@/lib/formato";
import { leerPegado } from "@/lib/pegado";

/**
 * Las líneas de un documento de gasto: descripción, cantidad, precio, categoría
 * y si es reembolsable. Se pegan desde la planilla y la categoría o el tipo se
 * aplican a todas de una vez; después se corrigen las excepciones.
 */

export type LineaGasto = {
  /** Solo para React: las líneas se reemplazan enteras al guardar. */
  clave: string;
  descripcion: string;
  unidad: string;
  cantidad: number;
  precio_unitario: number;
  categoria_id: string;
  tipo: TipoCompra;
  /** El contrato de la línea cuando la compra se reparte (0150). Vacío = el del documento. */
  contrato_id: string;
};

type CategoriaDeLinea = { id: string; nombre: string; esActivo?: boolean; grupo?: string };

/**
 * Repartir la compra entre contratos (0150): cada línea elige el suyo y sus
 * categorías salen de ese contrato. El documento se paga una vez y entero; lo
 * que se reparte es el costo.
 */
export type Reparto = {
  contratos: { id: string; titulo: string }[];
  /** El contrato del documento: el de las líneas que no eligen otro. */
  delDocumento: string;
  categoriasDe: (contratoId: string) => CategoriaDeLinea[];
};

/** El contrato al que va una línea. */
export const contratoDeLinea = (l: { contrato_id: string }, delDocumento: string) => l.contrato_id || delDocumento;

/** El neto por contrato, en el orden en que aparecen: el resumen del reparto. */
export function netoPorContrato<T extends { contrato_id: string }>(lineas: T[], delDocumento: string, neto: (l: T) => number) {
  const partes = new Map<string, number>();
  for (const l of lineas) {
    const id = contratoDeLinea(l, delDocumento);
    partes.set(id, (partes.get(id) ?? 0) + neto(l));
  }
  return [...partes].map(([contratoId, monto]) => ({ contratoId, neto: monto }));
}

/** El resumen bajo las líneas: cuánto va a cada contrato y que suma el total. */
export function ResumenReparto({ partes, nombre, total }: {
  partes: { contratoId: string; neto: number }[];
  nombre: (id: string) => string;
  total: number;
}) {
  if (partes.length < 2) return null;
  return (
    <p className="mt-3 rounded-xl bg-cyan/5 px-4 py-3 text-sm text-ink">
      <span className="font-semibold">Reparto del costo:</span>{" "}
      {partes.map((p, i) => (
        <span key={p.contratoId}>{i > 0 && " · "}{nombre(p.contratoId)} <span className="tabular-nums">{formatearPesos(p.neto)}</span></span>
      ))}
      {" · "}<span className="font-semibold">Total neto <span className="tabular-nums">{formatearPesos(total)}</span> ✓</span>
    </p>
  );
}

let correlativo = 0;
export function lineaVacia(parcial: Partial<LineaGasto> = {}): LineaGasto {
  correlativo += 1;
  return {
    clave: `l-${correlativo}`,
    descripcion: "",
    unidad: "UN",
    cantidad: 1,
    precio_unitario: 0,
    categoria_id: "",
    tipo: "ordinario",
    contrato_id: "",
    ...parcial,
  };
}

export const netoLinea = (l: LineaGasto) => Math.round(l.cantidad * l.precio_unitario);

/** Las categorías como opciones; si vienen de más de un grupo, cada grupo con su título. */
function OpcionesDeCategoria({ categorias }: { categorias: { id: string; nombre: string; grupo?: string }[] }) {
  const grupos = [...new Set(categorias.map((c) => c.grupo ?? ""))];
  if (grupos.length < 2) return categorias.map((c) => <option key={c.id} value={c.id}>{c.nombre}</option>);
  return grupos.map((g) => (
    <optgroup key={g} label={g || "Otras"}>
      {categorias.filter((c) => (c.grupo ?? "") === g).map((c) => <option key={c.id} value={c.id}>{c.nombre}</option>)}
    </optgroup>
  ));
}

export function LineasDeGasto({
  lineas,
  alCambiar,
  categorias,
  afectaIva,
  reparto,
}: {
  /** Si se da, cada línea elige su contrato (y sus categorías son las de ese contrato). */
  reparto?: Reparto;
  lineas: LineaGasto[];
  alCambiar: (lineas: LineaGasto[]) => void;
  /** Las categorías del contrato elegido. Con `grupo`, el selector las separa (Compras / Servicios). */
  categorias: { id: string; nombre: string; esActivo?: boolean; grupo?: string }[];
  /** Si la categoría lleva IVA; sin categoría, sí. */
  afectaIva: (categoriaId: string) => boolean;
}) {
  const [pegando, setPegando] = useState(false);
  const [texto, setTexto] = useState("");
  const pegadas = leerPegado(texto);

  /* Las categorías de una línea: las de su contrato si se reparte. */
  const categoriasDeLinea = (l: LineaGasto) =>
    reparto ? reparto.categoriasDe(contratoDeLinea(l, reparto.delDocumento)) : categorias;

  const cambiar = (clave: string, campo: keyof LineaGasto, valor: unknown) =>
    alCambiar(
      lineas.map((l) => {
        if (l.clave !== clave) return l;
        const nueva = { ...l, [campo]: valor };
        const propias = categoriasDeLinea(l);
        // Elegir una categoría de activos marca la línea como activo.
        if (campo === "categoria_id") {
          nueva.tipo = tipoSegunCategoria(
            l.tipo,
            propias.find((c) => c.id === l.categoria_id),
            propias.find((c) => c.id === valor),
          );
        }
        // Otro contrato: la categoría del anterior no existe en el nuevo.
        if (campo === "contrato_id" && reparto) {
          if (valor === reparto.delDocumento) nueva.contrato_id = "";
          if (!reparto.categoriasDe(contratoDeLinea(nueva, reparto.delDocumento)).some((c) => c.id === l.categoria_id)) nueva.categoria_id = "";
        }
        return nueva;
      }),
    );

  function agregar(filas: ReturnType<typeof leerPegado>) {
    const conAlgo = lineas.filter((l) => l.descripcion.trim());
    alCambiar([
      ...conAlgo,
      ...filas.map((f) => lineaVacia({ descripcion: f.descripcion, unidad: f.unidad, cantidad: f.cantidad, precio_unitario: f.precioUnitario })),
    ]);
    setTexto("");
    setPegando(false);
  }

  function alPegarEnCelda(e: React.ClipboardEvent<HTMLInputElement>) {
    const t = e.clipboardData.getData("text");
    if (!t.includes("\t") && !t.includes("\n")) return;
    const filas = leerPegado(t);
    if (filas.length === 0) return;
    e.preventDefault();
    agregar(filas);
  }

  const neto = lineas.reduce((t, l) => t + netoLinea(l), 0);
  const iva = lineas.reduce((t, l) => t + (afectaIva(l.categoria_id) ? ivaDe(netoLinea(l)) : 0), 0);
  const reembolsable = lineas.filter((l) => l.tipo === "reembolsable").reduce((t, l) => t + netoLinea(l), 0);

  return (
    <div>
      <div className="mb-3 flex flex-wrap items-center justify-between gap-3">
        <h3 className="font-display text-base font-semibold text-ink">Líneas del documento</h3>
        <div className="flex flex-wrap gap-2">
          <button type="button" onClick={() => setPegando((p) => !p)} aria-expanded={pegando}
            className="rounded-full border border-cyan px-4 py-2 text-sm font-semibold text-cyan-deep hover:bg-cyan/5">
            Pegar desde la planilla
          </button>
          <button type="button" onClick={() => alCambiar([...lineas, lineaVacia()])}
            className="rounded-full border border-mist-deep px-4 py-2 text-sm font-semibold text-ink-soft hover:border-ink hover:text-ink">
            Agregar línea
          </button>
        </div>
      </div>

      {pegando && (
        <div className="mb-4 rounded-xl border border-mist-deep bg-mist/30 p-4">
          <label className="block text-sm font-semibold text-ink" htmlFor="pegado-gasto">Pega las filas del documento</label>
          <p className="mt-1 text-xs leading-relaxed text-ink-soft">
            Copia las filas de la planilla (descripción, unidad, cantidad, precio). El encabezado y las filas vacías se ignoran.
          </p>
          <textarea id="pegado-gasto" rows={4} value={texto} onChange={(e) => setTexto(e.target.value)}
            className={`${claseCelda} mt-3 font-mono text-xs`} />
          {pegadas.length > 0 && (
            <div className="mt-3 flex items-center justify-between gap-3">
              <span className="text-xs text-ink-soft">
                {pegadas.length} líneas · neto {formatearPesos(pegadas.reduce((t, x) => t + Math.round(x.cantidad * x.precioUnitario), 0))}
              </span>
              <button type="button" onClick={() => agregar(pegadas)}
                className="rounded-full bg-cyan-deep px-4 py-2 text-xs font-semibold text-white hover:bg-cyan-hondo">
                Agregar {pegadas.length} líneas
              </button>
            </div>
          )}
        </div>
      )}

      {lineas.length > 1 && (
        <div className="mb-3 flex flex-wrap items-center gap-2 text-xs text-ink-soft">
          <span className="font-semibold uppercase tracking-[0.1em]">A todas las líneas:</span>
          <select aria-label="Categoría para todas las líneas" value=""
            onChange={(e) => e.target.value && alCambiar(lineas.map((l) => {
              const id = e.target.value === "-" ? "" : e.target.value;
              const propias = categoriasDeLinea(l);
              // Con reparto, una categoría de un contrato no se pone en líneas de otro.
              if (id && !propias.some((c) => c.id === id)) return l;
              return {
                ...l,
                categoria_id: id,
                tipo: tipoSegunCategoria(l.tipo, propias.find((c) => c.id === l.categoria_id), propias.find((c) => c.id === id)),
              };
            }))}
            className="rounded-full border border-mist-deep bg-white px-3 py-1.5 text-xs font-semibold text-ink-soft">
            <option value="">Categoría…</option>
            <option value="-">— Sin categoría —</option>
            <OpcionesDeCategoria categorias={categorias} />
          </select>
          <select aria-label="Tipo para todas las líneas" value=""
            onChange={(e) => e.target.value && alCambiar(lineas.map((l) => ({ ...l, tipo: e.target.value as TipoCompra })))}
            className="rounded-full border border-mist-deep bg-white px-3 py-1.5 text-xs font-semibold text-ink-soft">
            <option value="">Tipo…</option>
            {tiposCompra.map((t) => <option key={t.id} value={t.id}>{t.titulo}</option>)}
          </select>
        </div>
      )}

      <div className="overflow-x-auto">
        <table className="lineas-movil w-full md:min-w-[52rem] border-collapse text-sm">
          <thead>
            <tr className="border-b border-mist text-left text-xs font-semibold uppercase tracking-[0.1em] text-ink-soft">
              <th className="py-2 pr-3">Descripción</th>
              {reparto && <th className="w-44 py-2 pr-3">Contrato</th>}
              <th className="w-40 py-2 pr-3">Categoría</th>
              <th className="w-20 py-2 pr-3">UM</th>
              <th className="w-24 py-2 pr-3 text-right">Cant.</th>
              <th className="w-32 py-2 pr-3 text-right">P. unitario</th>
              <th className="w-36 py-2 pr-3">Tipo</th>
              <th className="w-28 py-2 text-right">Neto</th>
              <th className="w-10 py-2" />
            </tr>
          </thead>
          <tbody>
            {lineas.map((l) => (
              <tr key={l.clave} className="border-b border-mist last:border-0">
                <td data-label="Descripción" data-ancho className="py-2 pr-3">
                  <input aria-label="Descripción" value={l.descripcion} onPaste={alPegarEnCelda}
                    onChange={(e) => cambiar(l.clave, "descripcion", e.target.value)} className={claseCelda} />
                </td>
                {reparto && (
                  <td data-label="Contrato" className="py-2 pr-3">
                    <select aria-label="Contrato de la línea" value={contratoDeLinea(l, reparto.delDocumento)}
                      onChange={(e) => cambiar(l.clave, "contrato_id", e.target.value)} className={claseCelda}>
                      {reparto.contratos.map((c) => <option key={c.id} value={c.id}>{c.titulo}</option>)}
                    </select>
                  </td>
                )}
                <td data-label="Categoría" className="py-2 pr-3">
                  <select aria-label="Categoría" value={l.categoria_id} onChange={(e) => cambiar(l.clave, "categoria_id", e.target.value)} className={claseCelda}>
                    <option value="">— Sin categoría —</option>
                    <OpcionesDeCategoria categorias={categoriasDeLinea(l)} />
                  </select>
                </td>
                <td data-label="UM" className="py-2 pr-3">
                  <input aria-label="Unidad" value={l.unidad} onChange={(e) => cambiar(l.clave, "unidad", e.target.value)} className={claseCelda} />
                </td>
                <td data-label="Cant." className="py-2 pr-3">
                  <input aria-label="Cantidad" type="number" min="0" step="any" value={l.cantidad}
                    onChange={(e) => cambiar(l.clave, "cantidad", Number(e.target.value) || 0)}
                    className={`${claseCelda} text-right tabular-nums`} />
                </td>
                <td data-label="P. unitario" className="py-2 pr-3">
                  <input aria-label="Precio unitario" type="text" inputMode="numeric" placeholder="0"
                    value={l.precio_unitario === 0 ? "" : l.precio_unitario.toLocaleString("es-CL")}
                    onChange={(e) => cambiar(l.clave, "precio_unitario", Number(e.target.value.replace(/\D/g, "")) || 0)}
                    className={`${claseCelda} text-right tabular-nums`} />
                </td>
                <td data-label="Tipo" className="py-2 pr-3">
                  <select aria-label="Tipo" value={l.tipo} onChange={(e) => cambiar(l.clave, "tipo", e.target.value)} className={claseCelda}>
                    {tiposCompra.map((t) => <option key={t.id} value={t.id}>{t.titulo}</option>)}
                  </select>
                </td>
                <td data-label="Neto" className="py-2 text-right font-semibold tabular-nums text-ink">{formatearPesos(netoLinea(l))}</td>
                <td data-acciones className="py-2 text-right">
                  <button type="button" aria-label="Quitar línea" onClick={() => alCambiar(lineas.filter((x) => x.clave !== l.clave))}
                    className="rounded-lg p-1.5 text-ink-soft hover:bg-peligro-suave hover:text-peligro">
                    <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" aria-hidden="true">
                      <path d="M6 6l12 12M18 6L6 18" strokeLinecap="round" />
                    </svg>
                  </button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      <div className="mt-4 flex flex-col items-end gap-1 text-sm">
        <p className="text-ink-soft">Neto <span className="ml-2 font-semibold tabular-nums text-ink">{formatearPesos(neto)}</span></p>
        <p className="text-ink-soft">IVA según categorías <span className="ml-2 tabular-nums">{formatearPesos(iva)}</span></p>
        {reparto && (
          <div className="self-stretch">
            <ResumenReparto partes={netoPorContrato(lineas, reparto.delDocumento, netoLinea)} total={neto}
              nombre={(id) => reparto.contratos.find((c) => c.id === id)?.titulo ?? id} />
          </div>
        )}
        {reembolsable > 0 && (
          <p className="mt-1"><Etiqueta destacada>{formatearPesos(reembolsable)} reembolsables — no descuentan del margen</Etiqueta></p>
        )}
      </div>
    </div>
  );
}

export const claseCelda =
  "w-full rounded-lg border border-mist-deep bg-white px-2.5 py-2 text-sm text-ink outline-none transition-colors placeholder:text-ink-soft/45 focus:border-cyan focus:ring-2 focus:ring-cyan/20";
