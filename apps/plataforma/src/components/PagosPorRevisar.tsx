"use client";

import { useState } from "react";
import { Boton } from "./ui/Boton";
import { Chip } from "./ui/Chip";
import { Ancho, CampoSeleccion, Campos, Dialogo, Pie } from "./ui/Formulario";
import { Tabla, type Columna } from "./ui/Tabla";
import { Panel } from "./ui/Vista";
import { mensajeParaPersona } from "@/lib/errores";
import { formatearFecha, formatearPesos } from "@/lib/formato";
import {
  explicarCaso,
  facturasDelSii,
  motivosDe,
  nombreMotivo,
  reabrirPagoPorRevisar,
  resolverPagoPorRevisar,
  tituloDelCaso,
  type MotivoRevision,
  type PagoPorRevisar,
} from "@/lib/pagos-por-revisar";
import { usePuede } from "@/lib/sesion";

/** Resolver no mueve plata: deja anotado qué pasó, quién lo revisó y cuándo. */
function usePuedeResolver() {
  // Los dos siempre, en el mismo orden: son hooks.
  const marca = usePuede("pagos.marcar");
  const programa = usePuede("pagos.programar");
  return marca || programa;
}

const tonoDe = (c: PagoPorRevisar) => (c.resuelto ? "bueno" : c.tipo === "de_mas" && !c.posible ? "critico" : "aviso");

/* ── La pestaña «Por revisar» de Pagos ────────────────────────────────────── */

export function PagosPorRevisar({ casos, filtros, alVerOrden, alCambiar }: {
  casos: PagoPorRevisar[];
  filtros: React.ReactNode;
  /** Abre la orden: su resumen, o directo en «Agregar factura». */
  alVerOrden: (ordenId: string, modo: "ver" | "facturar") => void;
  alCambiar: () => void;
}) {
  const puedeResolver = usePuedeResolver();
  const factura = usePuede("ordenes.emitir");
  const gestiona = usePuede("gestion.editar");
  const [verResueltos, setVerResueltos] = useState(false);
  const [resolviendo, setResolviendo] = useState<PagoPorRevisar | null>(null);
  const [reabriendo, setReabriendo] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const resueltos = casos.filter((c) => c.resuelto).length;
  const visibles = casos.filter((c) => verResueltos || !c.resuelto);

  async function reabrir(clave: string) {
    setReabriendo(clave);
    setError(null);
    try {
      await reabrirPagoPorRevisar(clave);
      alCambiar();
    } catch (e) {
      setError(mensajeParaPersona(e, "reabrir pago por revisar"));
    } finally {
      setReabriendo(null);
    }
  }

  const columnas: Columna<PagoPorRevisar>[] = [
    {
      clave: "proveedor",
      titulo: "Proveedor",
      encabezado: true,
      celda: (c) => (
        <>
          <span className="block font-semibold text-ink">{c.proveedor}</span>
          <span className="mt-0.5 block text-xs text-ink-soft">
            {c.ordenId ? (
              <button type="button" onClick={() => alVerOrden(c.ordenId as string, "ver")} className="font-semibold text-cyan-deep underline-offset-2 hover:underline">
                {c.ordenNumero}
              </button>
            ) : `Factura ${c.documento}`} · {c.contrato}
          </span>
        </>
      ),
    },
    {
      clave: "caso",
      titulo: "Qué pasó",
      celda: (c) => (
        <div className="max-w-xl max-md:text-left">
          <Chip tono={tonoDe(c)}>{c.resuelto ? `Resuelto · ${nombreMotivo[c.resuelto.motivo]}` : tituloDelCaso(c)}</Chip>
          <span className="mt-1.5 block text-ink">{explicarCaso(c)}</span>
          {c.tipo === "sin_factura" && c.sii.length > 0 && (
            <span className="mt-0.5 block text-xs text-ink-soft">
              {c.sii[0].citada ? "En el SII, citando esta orden" : "Podría ser alguna de las del SII sin registrar"}: {facturasDelSii(c.sii)}
            </span>
          )}
          {c.resuelto && (
            <span className="mt-0.5 block text-xs text-ink-soft">
              {c.resuelto.por ?? "Alguien"}, el {formatearFecha(c.resuelto.en.slice(0, 10))}: {c.resuelto.nota}
            </span>
          )}
        </div>
      ),
    },
    {
      clave: "monto",
      titulo: "Diferencia",
      derecha: true,
      celda: (c) => (
        <>
          <span className={`block font-semibold ${c.resuelto ? "text-ink-soft" : "text-ink"}`}>{formatearPesos(c.monto)}</span>
          <span className="mt-0.5 block text-xs text-ink-soft">{c.tipo === "de_mas" ? "de más" : "sin factura"}</span>
        </>
      ),
    },
    {
      clave: "acciones",
      titulo: "",
      derecha: true,
      celda: (c) => (
        <div className="flex items-center justify-end gap-2 whitespace-nowrap">
          {!c.resuelto && c.ordenId && (factura || gestiona) && (c.tipo === "sin_factura" || c.posible) && (
            <Boton variante="secundario" tamano="chico" onClick={() => alVerOrden(c.ordenId as string, "facturar")}>Registrar factura</Boton>
          )}
          {puedeResolver && (c.resuelto ? (
            <Boton variante="secundario" tamano="chico" disabled={reabriendo === c.clave} onClick={() => void reabrir(c.clave)}>Reabrir</Boton>
          ) : (
            <Boton variante="primario" tamano="chico" onClick={() => setResolviendo(c)}>Resolver</Boton>
          ))}
        </div>
      ),
    },
  ];

  return (
    <Panel
      titulo="Pagos por revisar"
      nota="Cada orden completa: lo pagado contra todas sus facturas."
      filtros={filtros}
    >
      {error && <p role="alert" className="mx-6 mt-5 rounded-xl bg-peligro-suave px-4 py-3 text-sm font-medium text-peligro lg:mx-8">{error}</p>}
      {resueltos > 0 && (
        <label className="mx-6 mt-5 flex items-center gap-2 text-sm text-ink-soft lg:mx-8">
          <input type="checkbox" checked={verResueltos} onChange={(e) => setVerResueltos(e.target.checked)} />
          Ver también los resueltos ({resueltos})
        </label>
      )}
      <Tabla columnas={columnas} filas={visibles} claveDe={(c) => c.clave} vacio="Nada por revisar: lo pagado calza con las órdenes y sus facturas." />
      {resolviendo && <DialogoResolver caso={resolviendo} alCerrar={() => setResolviendo(null)} alResuelto={() => { setResolviendo(null); alCambiar(); }} />}
    </Panel>
  );
}

/* ── Dentro de la orden ───────────────────────────────────────────────────── */

/** El mismo caso, visto en la ficha de su orden. */
export function AvisoPagoPorRevisar({ caso, alCambiar }: { caso: PagoPorRevisar; alCambiar: () => void }) {
  const puedeResolver = usePuedeResolver();
  const [resolviendo, setResolviendo] = useState(false);
  const fondo = caso.resuelto ? "bg-mist/40 text-ink-soft" : tonoDe(caso) === "critico" ? "bg-peligro-suave text-peligro" : "bg-alerta-suave text-alerta";
  return (
    <div className={`rounded-xl px-4 py-2.5 text-sm font-medium ${fondo}`}>
      <strong>{tituloDelCaso(caso)}: {formatearPesos(caso.monto)}.</strong> {explicarCaso(caso)}
      {caso.resuelto ? (
        <span className="block font-normal">
          Resuelto · {nombreMotivo[caso.resuelto.motivo]} · {caso.resuelto.por ?? "alguien"}, el {formatearFecha(caso.resuelto.en.slice(0, 10))}: {caso.resuelto.nota}
        </span>
      ) : puedeResolver && !resolviendo && (
        <button type="button" onClick={() => setResolviendo(true)} className="ml-2 font-semibold underline underline-offset-2">Resolver</button>
      )}
      {resolviendo && (
        <div className="mt-3 rounded-xl bg-white text-ink">
          <FormularioResolver caso={caso} alCerrar={() => setResolviendo(false)} alResuelto={() => { setResolviendo(false); alCambiar(); }} />
        </div>
      )}
    </div>
  );
}

/* ── Resolver ─────────────────────────────────────────────────────────────── */

function DialogoResolver({ caso, alCerrar, alResuelto }: { caso: PagoPorRevisar; alCerrar: () => void; alResuelto: () => void }) {
  return (
    <Dialogo titulo={`Resolver · ${caso.ordenNumero ?? `Factura ${caso.documento}`}`} descripcion={`${caso.proveedor}. ${explicarCaso(caso)}`} abierto alCerrar={alCerrar}>
      <FormularioResolver caso={caso} alCerrar={alCerrar} alResuelto={alResuelto} />
    </Dialogo>
  );
}

function FormularioResolver({ caso, alCerrar, alResuelto }: { caso: PagoPorRevisar; alCerrar: () => void; alResuelto: () => void }) {
  const motivos = motivosDe(caso.tipo);
  const [motivo, setMotivo] = useState<MotivoRevision>(motivos[0].id);
  const [nota, setNota] = useState("");
  const [guardando, setGuardando] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function guardar(e: React.FormEvent) {
    e.preventDefault();
    e.stopPropagation();
    if (nota.trim().length < 5) return setError("Cuenta cómo se resolvió (al menos 5 caracteres).");
    setGuardando(true);
    setError(null);
    try {
      await resolverPagoPorRevisar(caso.clave, motivo, nota);
      alResuelto();
    } catch (x) {
      setError(mensajeParaPersona(x, "resolver pago por revisar"));
      setGuardando(false);
    }
  }

  return (
    <form onSubmit={guardar}>
      <Campos>
        <Ancho>
          <CampoSeleccion etiqueta="¿Cómo se resolvió?" valor={motivo} opciones={motivos} alCambiar={setMotivo} requerido
            ayuda={motivo === "nota_credito" ? "Regístrala también en la orden, con «Registrar nota de crédito»: acá solo queda la explicación." : undefined} />
        </Ancho>
        <Ancho>
          <label className="block text-sm font-semibold text-ink">
            Explicación
            <textarea rows={3} value={nota} onChange={(e) => setNota(e.target.value)} required
              placeholder="Ej.: Hans confirmó que transfiere los $100.000 el 28-12."
              className="mt-2 w-full rounded-xl border border-mist-deep bg-white px-4 py-3 text-sm font-normal text-ink outline-none focus:border-cyan" />
          </label>
          <p className="mt-2 text-xs text-ink-soft">Queda con tu nombre y la fecha. No mueve plata ni cambia la orden; si la diferencia crece, el caso vuelve a aparecer.</p>
        </Ancho>
      </Campos>
      <Pie error={error} guardando={guardando} alCancelar={alCerrar} textoGuardar="Dar por resuelto" />
    </form>
  );
}
