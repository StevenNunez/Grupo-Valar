"use client";

import { createContext, useContext, useEffect, useId, useRef, useState } from "react";
import { avisar } from "@/lib/avisos";
import { eliminar } from "@/lib/crud";
import { ErrorDeCampo, mensajeParaPersona } from "@/lib/errores";
import { formatearPesos } from "@/lib/formato";
import { ivaDe } from "@/lib/iva";
import { Boton } from "./Boton";

/**
 * Piezas de formulario del módulo.
 *
 * Todo pasa por acá para que las seis vistas se editen igual: mismo diálogo,
 * mismos campos, mismo lugar para el error, misma confirmación al borrar.
 */

/* ── Diálogo ──────────────────────────────────────────────────────────────── */

const ENFOCABLES =
  'a[href], button, input:not([type="hidden"]), select, textarea, summary, [tabindex]:not([tabindex="-1"])';

/** Cerrar el diálogo pasando por la advertencia de cambios sin guardar. */
const CierreDelDialogo = createContext<(() => void) | null>(null);

export function Dialogo({
  titulo,
  descripcion,
  abierto,
  alCerrar,
  children,
  ancho = "max-w-2xl",
}: {
  titulo: string;
  descripcion?: string;
  abierto: boolean;
  alCerrar: () => void;
  children: React.ReactNode;
  ancho?: string;
}) {
  const caja = useRef<HTMLDivElement>(null);
  /* Si ya se escribió algo, un clic fuera, Escape, la X o "Cancelar" no cierran
     de golpe: preguntan. Antes un clic de más en el fondo borraba una OC entera. */
  const tocado = useRef(false);
  const [confirmando, setConfirmando] = useState(false);
  const intentarCerrar = useRef(() => {});
  useEffect(() => {
    intentarCerrar.current = () => {
      if (tocado.current) setConfirmando(true);
      else alCerrar();
    };
  });

  // Cualquier cosa que se escriba o elija adentro cuenta como cambio.
  useEffect(() => {
    const nodo = caja.current;
    if (!abierto || !nodo) return;
    tocado.current = false;
    const marcar = () => {
      tocado.current = true;
    };
    nodo.addEventListener("input", marcar);
    nodo.addEventListener("change", marcar);
    return () => {
      nodo.removeEventListener("input", marcar);
      nodo.removeEventListener("change", marcar);
    };
  }, [abierto]);

  // Escape cierra, y el fondo no se desplaza mientras el diálogo está abierto.
  useEffect(() => {
    if (!abierto) return;

    // Al cerrar, el foco vuelve a donde estaba (el botón que abrió el diálogo).
    const previo = document.activeElement instanceof HTMLElement ? document.activeElement : null;

    const alTeclear = (e: KeyboardEvent) => {
      // Con un diálogo encima (una confirmación), el teclado es de ese.
      const dialogos = document.querySelectorAll('[role="dialog"]');
      if (dialogos[dialogos.length - 1] !== caja.current) return;

      if (e.key === "Escape") {
        intentarCerrar.current();
        return;
      }
      /* Tab da la vuelta dentro del diálogo: sin esto, el foco se iba a la
         pantalla de atrás, que está tapada, y quien usa teclado se perdía. */
      if (e.key === "Tab" && caja.current) {
        const enfocables = [...caja.current.querySelectorAll<HTMLElement>(ENFOCABLES)].filter(
          (el) => !el.hasAttribute("disabled") && el.offsetParent !== null,
        );
        if (enfocables.length === 0) return;
        const primero = enfocables[0];
        const ultimo = enfocables[enfocables.length - 1];
        const dentro = caja.current.contains(document.activeElement);
        if (e.shiftKey && (document.activeElement === primero || !dentro)) {
          e.preventDefault();
          ultimo.focus();
        } else if (!e.shiftKey && (document.activeElement === ultimo || !dentro)) {
          e.preventDefault();
          primero.focus();
        }
      }
    };
    document.addEventListener("keydown", alTeclear);
    document.body.style.overflow = "hidden";

    // El foco entra al diálogo para que el teclado no se quede atrás.
    caja.current?.querySelector<HTMLElement>("input, select, textarea, button")?.focus();

    return () => {
      document.removeEventListener("keydown", alTeclear);
      document.body.style.overflow = "";
      if (previo?.isConnected) previo.focus();
    };
  }, [abierto]);

  if (!abierto) return null;

  return (
    <div className="fixed inset-0 z-60 flex items-start justify-center overflow-y-auto p-4 sm:p-8">
      <button
        type="button"
        aria-label="Cerrar"
        onClick={() => intentarCerrar.current()}
        className="fixed inset-0 bg-ink/50 backdrop-blur-sm"
      />

      <div
        ref={caja}
        role="dialog"
        aria-modal="true"
        aria-label={titulo}
        className={`relative w-full ${ancho} rounded-2xl border border-mist-deep bg-white shadow-2xl`}
      >
        <div className="flex items-start justify-between gap-4 border-b border-mist px-6 py-5">
          <div>
            <h2 className="font-display text-xl font-semibold text-ink">{titulo}</h2>
            {descripcion && (
              <p className="mt-1 text-sm leading-relaxed text-ink-soft">{descripcion}</p>
            )}
          </div>
          <button
            type="button"
            onClick={() => intentarCerrar.current()}
            aria-label="Cerrar"
            className="-mr-2 -mt-1 p-2 text-ink-soft transition-colors hover:text-ink"
          >
            <svg
              width="20"
              height="20"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="1.8"
            >
              <path d="M6 6l12 12M18 6L6 18" strokeLinecap="round" />
            </svg>
          </button>
        </div>

        {confirmando && (
          <div
            role="alertdialog"
            aria-label="Descartar cambios"
            className="sticky top-0 z-10 flex flex-wrap items-center justify-between gap-3 border-b border-alerta-borde bg-alerta-suave px-6 py-3"
          >
            <p className="text-sm font-medium text-alerta">
              Tienes cambios sin guardar. ¿Cerrar y perderlos?
            </p>
            <div className="flex gap-2">
              <button
                type="button"
                autoFocus
                onClick={() => setConfirmando(false)}
                className="rounded-full bg-ink px-4 py-1.5 text-xs font-semibold text-white"
              >
                Seguir editando
              </button>
              <button
                type="button"
                onClick={() => {
                  setConfirmando(false);
                  alCerrar();
                }}
                className="rounded-full border border-peligro/40 px-4 py-1.5 text-xs font-semibold text-peligro hover:bg-peligro-suave"
              >
                Descartar
              </button>
            </div>
          </div>
        )}

        <CierreDelDialogo.Provider value={() => intentarCerrar.current()}>{children}</CierreDelDialogo.Provider>
      </div>
    </div>
  );
}

/* ── Campos ───────────────────────────────────────────────────────────────── */

const claseCampo =
  "w-full rounded-xl border border-mist-deep bg-white px-4 py-3 text-ink outline-none transition-colors placeholder:text-ink-soft/45 focus:border-cyan focus:ring-2 focus:ring-cyan/20 disabled:bg-mist/50 disabled:text-ink-soft aria-invalid:border-peligro aria-invalid:ring-2 aria-invalid:ring-peligro/15";

function Envoltura({
  id,
  etiqueta,
  ayuda,
  error,
  requerido,
  children,
}: {
  id: string;
  etiqueta: string;
  ayuda?: string;
  /** Lo que está mal en este campo; lo pone `useFormulario` al fallar el guardado. */
  error?: string;
  requerido?: boolean;
  children: React.ReactNode;
}) {
  return (
    <div>
      <label
        htmlFor={id}
        className="text-xs font-semibold uppercase tracking-[0.14em] text-ink-soft"
      >
        {etiqueta}
        {requerido && <span className="ml-1 text-cyan-deep">*</span>}
      </label>
      <div className="mt-2">{children}</div>
      {error && (
        <p id={`${id}-error`} className="mt-1.5 text-xs font-medium text-peligro">
          {error}
        </p>
      )}
      {ayuda && <p id={`${id}-ayuda`} className="mt-1.5 text-xs text-ink-soft">{ayuda}</p>}
    </div>
  );
}

/** Lo que un lector de pantalla necesita del campo: si está mal y dónde leer por qué. */
function aria(id: string, ayuda?: string, error?: string) {
  const describe = [error ? `${id}-error` : null, ayuda ? `${id}-ayuda` : null].filter(Boolean).join(" ");
  return {
    "aria-invalid": error ? true : undefined,
    "aria-describedby": describe || undefined,
  } as const;
}

export function CampoTexto({
  etiqueta,
  valor,
  alCambiar,
  ayuda,
  error,
  requerido,
  deshabilitado,
  marcador,
  sugerencias,
}: {
  etiqueta: string;
  valor: string;
  alCambiar: (v: string) => void;
  ayuda?: string;
  /** Lo que está mal en este campo; lo pone `useFormulario` al fallar el guardado. */
  error?: string;
  requerido?: boolean;
  deshabilitado?: boolean;
  marcador?: string;
  /** Lo que se ofrece al escribir; igual se puede poner cualquier otra cosa. */
  sugerencias?: string[];
}) {
  const id = useId();
  return (
    <Envoltura id={id} etiqueta={etiqueta} ayuda={ayuda} error={error} requerido={requerido}>
      {sugerencias && sugerencias.length > 0 && (
        <datalist id={`${id}-sugerencias`}>
          {sugerencias.map((s) => <option key={s} value={s} />)}
        </datalist>
      )}
      <input
        id={id}
        type="text"
        list={sugerencias && sugerencias.length > 0 ? `${id}-sugerencias` : undefined}
        value={valor}
        required={requerido}
        disabled={deshabilitado}
        placeholder={marcador}
        onChange={(e) => alCambiar(e.target.value)}
        {...aria(id, ayuda, error)}
        className={claseCampo}
      />
    </Envoltura>
  );
}

/**
 * Campo de dinero: se escribe en pesos y se muestra con separadores de miles
 * mientras se escribe, porque un monto de nueve dígitos sin puntos es
 * imposible de revisar de un vistazo.
 */
export function CampoDinero({
  etiqueta,
  valor,
  alCambiar,
  ayuda,
  error,
  requerido,
}: {
  etiqueta: string;
  valor: number;
  alCambiar: (v: number) => void;
  ayuda?: string;
  /** Lo que está mal en este campo; lo pone `useFormulario` al fallar el guardado. */
  error?: string;
  requerido?: boolean;
}) {
  const id = useId();
  return (
    <Envoltura id={id} etiqueta={etiqueta} ayuda={ayuda} error={error} requerido={requerido}>
      <div className="relative">
        <span className="pointer-events-none absolute inset-y-0 left-4 flex items-center text-ink-soft">
          $
        </span>
        <input
          id={id}
          type="text"
          inputMode="numeric"
          required={requerido}
          value={valor === 0 ? "" : valor.toLocaleString("es-CL")}
          placeholder="0"
          onChange={(e) => {
            const limpio = e.target.value.replace(/\D/g, "");
            alCambiar(limpio === "" ? 0 : Number(limpio));
          }}
          {...aria(id, ayuda, error)}
          className={`${claseCampo} pl-8 tabular-nums`}
        />
      </div>
    </Envoltura>
  );
}

export function CampoNumero({
  etiqueta,
  valor,
  alCambiar,
  ayuda,
  error,
  requerido,
  min,
  max,
  sufijo,
}: {
  etiqueta: string;
  valor: number;
  alCambiar: (v: number) => void;
  ayuda?: string;
  /** Lo que está mal en este campo; lo pone `useFormulario` al fallar el guardado. */
  error?: string;
  requerido?: boolean;
  min?: number;
  max?: number;
  sufijo?: string;
}) {
  const id = useId();
  const [enFoco, setEnFoco] = useState(false);
  const [borrador, setBorrador] = useState("");
  const [tocado, setTocado] = useState(false);
  return (
    <Envoltura id={id} etiqueta={etiqueta} ayuda={ayuda} error={error} requerido={requerido}>
      <div className="relative">
        <input
          id={id}
          type="number"
          value={enFoco ? borrador : Number.isFinite(valor) && (valor !== 0 || tocado) ? valor : ""}
          required={requerido}
          min={min}
          max={max}
          step="any"
          onFocus={() => {
            setBorrador(valor === 0 && !tocado ? "" : String(valor));
            setEnFoco(true);
          }}
          onBlur={() => setEnFoco(false)}
          onChange={(e) => {
            const texto = e.target.value;
            setBorrador(texto);
            setTocado(texto !== "");
            alCambiar(texto === "" ? 0 : Number(texto));
          }}
          {...aria(id, ayuda, error)}
          className={`${claseCampo} tabular-nums ${sufijo ? "pr-12" : ""}`}
        />
        {sufijo && (
          <span className="pointer-events-none absolute inset-y-0 right-4 flex items-center text-sm text-ink-soft">
            {sufijo}
          </span>
        )}
      </div>
    </Envoltura>
  );
}

export function CampoFecha({
  etiqueta,
  valor,
  alCambiar,
  ayuda,
  error,
  requerido,
}: {
  etiqueta: string;
  valor: string;
  alCambiar: (v: string) => void;
  ayuda?: string;
  /** Lo que está mal en este campo; lo pone `useFormulario` al fallar el guardado. */
  error?: string;
  requerido?: boolean;
}) {
  const id = useId();
  return (
    <Envoltura id={id} etiqueta={etiqueta} ayuda={ayuda} error={error} requerido={requerido}>
      <input
        id={id}
        type="date"
        value={valor ?? ""}
        required={requerido}
        onChange={(e) => alCambiar(e.target.value)}
        {...aria(id, ayuda, error)}
        className={claseCampo}
      />
    </Envoltura>
  );
}

/**
 * Un mes, guardado como el día 1.
 *
 * Control de Gestión trabaja por mes —los egresos se cargan mensuales porque el
 * resultado se calcula por mes—, y pedir un día exacto invita a poner el 17 y
 * después preguntarse a qué mes pertenece. El input de mes no tiene esa duda.
 */
export function CampoMes({
  etiqueta,
  valor,
  alCambiar,
  ayuda,
  error,
  requerido,
}: {
  etiqueta: string;
  /** ISO completo: "2026-09-01". */
  valor: string;
  alCambiar: (v: string) => void;
  ayuda?: string;
  /** Lo que está mal en este campo; lo pone `useFormulario` al fallar el guardado. */
  error?: string;
  requerido?: boolean;
}) {
  const id = useId();
  return (
    <Envoltura id={id} etiqueta={etiqueta} ayuda={ayuda} error={error} requerido={requerido}>
      <input
        id={id}
        type="month"
        value={(valor ?? "").slice(0, 7)}
        required={requerido}
        onChange={(e) => alCambiar(e.target.value ? `${e.target.value}-01` : "")}
        {...aria(id, ayuda, error)}
        className={claseCampo}
      />
    </Envoltura>
  );
}

export function CampoSeleccion<T extends string>({
  etiqueta,
  valor,
  opciones,
  alCambiar,
  ayuda,
  error,
  requerido,
  deshabilitado,
}: {
  etiqueta: string;
  valor: T;
  opciones: { id: T; titulo: string }[];
  alCambiar: (v: T) => void;
  ayuda?: string;
  /** Lo que está mal en este campo; lo pone `useFormulario` al fallar el guardado. */
  error?: string;
  requerido?: boolean;
  deshabilitado?: boolean;
}) {
  const id = useId();
  return (
    <Envoltura id={id} etiqueta={etiqueta} ayuda={ayuda} error={error} requerido={requerido}>
      <select
        id={id}
        value={valor}
        required={requerido}
        disabled={deshabilitado}
        onChange={(e) => alCambiar(e.target.value as T)}
        {...aria(id, ayuda, error)}
        className={claseCampo}
      >
        {opciones.map((o) => (
          <option key={o.id} value={o.id}>
            {o.titulo}
          </option>
        ))}
      </select>
    </Envoltura>
  );
}

/* ── Cuerpo y pie del formulario ──────────────────────────────────────────── */

export function Campos({ children }: { children: React.ReactNode }) {
  return <div className="grid gap-5 px-6 py-6 sm:grid-cols-2">{children}</div>;
}

/** Ocupa el ancho completo de la rejilla de dos columnas. */
export function Ancho({ children }: { children: React.ReactNode }) {
  return <div className="sm:col-span-2">{children}</div>;
}

/* ── IVA ──────────────────────────────────────────────────────────────────── */

/* La tasa y el cálculo viven en lib/iva; se reexportan para quien ya los importaba de acá. */
export { TASA_IVA, ivaDe } from "@/lib/iva";

/**
 * El IVA y el total de un neto. No se escribe: basta con el neto. La casilla
 * es para lo que no lleva IVA (exentos, boletas de honorarios); si no se pasa
 * `alCambiarAfecto`, el documento siempre es afecto.
 */
export function ResumenIva({
  neto,
  afecto = true,
  alCambiarAfecto,
  nota,
}: {
  neto: number;
  afecto?: boolean;
  alCambiarAfecto?: (afecto: boolean) => void;
  /** Por qué es o no afecto, cuando no lo decide la casilla (la categoría, por ejemplo). */
  nota?: string;
}) {
  const iva = ivaDe(neto, afecto);
  return (
    <Ancho>
      <div className="flex flex-col gap-3 rounded-xl bg-mist/50 px-4 py-3 sm:flex-row sm:items-center sm:justify-between">
        <div className="text-sm text-ink-soft">
          <p>
            {afecto ? "IVA 19%" : "Sin IVA"}{" "}
            <strong className="tabular-nums text-ink">{formatearPesos(iva)}</strong>
            {" · "}Total <strong className="tabular-nums text-ink">{formatearPesos(neto + iva)}</strong>
          </p>
          <p className="mt-0.5 text-xs">{nota ?? "Se calcula solo con el neto."}</p>
        </div>
        {alCambiarAfecto && (
          <label className="flex items-center gap-2 text-sm text-ink">
            <input
              type="checkbox"
              checked={!afecto}
              onChange={(e) => alCambiarAfecto(!e.target.checked)}
              className="h-4 w-4 shrink-0 rounded border-mist-deep accent-cyan"
            />
            Exento o boleta (sin IVA)
          </label>
        )}
      </div>
    </Ancho>
  );
}

export function Pie({
  error,
  guardando,
  alCancelar,
  textoGuardar = "Guardar",
  alEliminar,
  extra,
}: {
  error: string | null;
  guardando: boolean;
  alCancelar: () => void;
  textoGuardar?: string;
  alEliminar?: () => void;
  /** Contenido sobre los botones: los respaldos del registro. */
  extra?: React.ReactNode;
}) {
  const intentarCerrar = useContext(CierreDelDialogo);
  return (
    <div className="border-t border-mist px-6 py-5">
      {extra}
      {error && (
        <p
          role="alert"
          className="mb-4 rounded-xl bg-peligro-suave px-4 py-3 text-sm font-medium text-peligro"
        >
          {error}
        </p>
      )}

      <div className="flex flex-wrap items-center justify-end gap-3">
        {alEliminar && (
          <button
            type="button"
            onClick={alEliminar}
            disabled={guardando}
            className="mr-auto min-h-11 rounded-full px-4 py-2.5 text-sm font-semibold text-peligro transition-colors hover:bg-peligro-suave disabled:opacity-50"
          >
            Eliminar
          </button>
        )}
        <Boton variante="secundario" onClick={intentarCerrar ?? alCancelar} disabled={guardando}>
          Cancelar
        </Boton>
        <Boton type="submit" cargando={guardando} trabajando="Guardando…" className="px-6">
          {textoGuardar}
        </Boton>
      </div>
    </div>
  );
}

/* ── Confirmación de borrado ──────────────────────────────────────────────── */

export function Confirmacion({
  abierto,
  titulo,
  detalle,
  error,
  procesando,
  deshabilitado = false,
  alCancelar,
  alConfirmar,
}: {
  abierto: boolean;
  titulo: string;
  detalle: string;
  error: string | null;
  procesando: boolean;
  deshabilitado?: boolean;
  alCancelar: () => void;
  alConfirmar: () => void;
}) {
  return (
    <Dialogo titulo={titulo} abierto={abierto} alCerrar={alCancelar} ancho="max-w-md">
      <div className="px-6 py-6">
        <p className="text-sm leading-relaxed text-ink-soft">{detalle}</p>
        <p className="mt-3 text-sm leading-relaxed text-ink-soft">
          Queda registrado en la bitácora quién lo borró y cuándo, con una copia del registro
          completo.
        </p>

        {error && (
          <p
            role="alert"
            className="mt-4 rounded-xl bg-peligro-suave px-4 py-3 text-sm font-medium text-peligro"
          >
            {error}
          </p>
        )}
      </div>

      <div className="flex flex-wrap justify-end gap-3 border-t border-mist px-6 py-5">
        <Boton variante="secundario" onClick={alCancelar} disabled={procesando}>
          Cancelar
        </Boton>
        <Boton variante="peligro" onClick={alConfirmar} cargando={procesando} disabled={deshabilitado} trabajando="Eliminando…" className="px-6">
          Sí, eliminar
        </Boton>
      </div>
    </Dialogo>
  );
}

/* ── Estado de un formulario ──────────────────────────────────────────────── */

/**
 * A qué campo apunta un error, si se puede saber:
 *  · un `ErrorDeCampo` que lanzó el propio formulario, o
 *  · un error de Postgres que nombra la columna (`null value in column "fecha"`),
 *    cuando el formulario tiene un campo con ese nombre.
 */
function campoDelError(e: unknown, claves: string[]): { clave: string; mensaje: string } | null {
  if (e instanceof ErrorDeCampo) return claves.includes(e.campo) ? { clave: e.campo, mensaje: e.message } : null;
  const texto = e instanceof Error ? e.message : String(e);
  const columna = /column "(\w+)"/i.exec(texto)?.[1];
  if (!columna) return null;
  const camel = columna.replace(/_(\w)/g, (_m, l: string) => l.toUpperCase());
  const clave = claves.find((c) => c === columna || c === camel);
  if (!clave) return null;
  const mensaje = /null value|not-null/i.test(texto)
    ? "Este dato es obligatorio."
    : /invalid input syntax|out of range/i.test(texto)
      ? "No tiene el formato correcto."
      : "Este valor no es válido.";
  return { clave, mensaje };
}

/* ── Estado de un formulario (sigue) ──────────────────────────────────────── */

/** Guarda el borrador, el error y el "guardando" de cualquier formulario. */
export function useFormulario<T extends object>(inicial: T) {
  const [datos, setDatos] = useState<T>(inicial);
  const [error, setError] = useState<string | null>(null);
  const [guardando, setGuardando] = useState(false);
  /* El campo que falló, para marcarlo y explicar al lado: en un formulario largo,
     un error solo al pie no decía cuál de veinte campos había que corregir. */
  const [errorCampo, setErrorCampo] = useState<{ clave: string; mensaje: string } | null>(null);

  /* Cambiar un campo sin pasar por su control: sirve cuando escribir uno llena
     otro —el neto que calcula el IVA, el proveedor que copia su razón social—. */
  const cambiar = <K extends keyof T>(clave: K, valor: T[K]) => {
    setErrorCampo((e) => (e?.clave === clave ? null : e));
    setDatos((d) => ({ ...d, [clave]: valor }));
  };

  const campo = <K extends keyof T>(clave: K) => ({
    valor: datos[clave],
    alCambiar: (v: T[K]) => cambiar(clave, v),
    error: errorCampo?.clave === clave ? errorCampo.mensaje : undefined,
  });

  // Con un campo marcado, el foco va a él (y la pantalla se desplaza hasta verlo).
  useEffect(() => {
    if (!errorCampo) return;
    const marco = requestAnimationFrame(() => {
      const malo = document.querySelector<HTMLElement>('[role="dialog"] [aria-invalid="true"], [aria-invalid="true"]');
      malo?.focus();
      malo?.scrollIntoView({ block: "center", behavior: "smooth" });
    });
    return () => cancelAnimationFrame(marco);
  }, [errorCampo]);

  /* Enter dos veces seguidas, o un doble clic, alcanzan a llamar dos veces antes
     de que `guardando` deshabilite el botón: el ref frena la segunda. */
  const enCurso = useRef(false);

  async function enviar(accion: () => Promise<void>, alTerminar: () => void) {
    if (enCurso.current) return;
    enCurso.current = true;
    setError(null);
    setErrorCampo(null);
    setGuardando(true);
    try {
      await accion();
      avisar("Cambios guardados");
      alTerminar();
    } catch (e) {
      const enCampo = campoDelError(e, Object.keys(datos));
      if (enCampo) setErrorCampo(enCampo);
      setError(enCampo ? "Revisa el campo marcado en rojo." : mensajeParaPersona(e, "guardar formulario"));
    } finally {
      enCurso.current = false;
      setGuardando(false);
    }
  }

  return {
    datos,
    setDatos,
    cambiar,
    campo,
    error,
    setError,
    /** Marca un campo a mano (validaciones propias del formulario). */
    marcarCampo: (clave: keyof T & string, mensaje: string) => setErrorCampo({ clave, mensaje }),
    guardando,
    enviar,
    reiniciar: () => setDatos(inicial),
  };
}

/** Confirmación y borrado de un registro. Mismo flujo en las seis vistas. */
export function useBorrado(
  tabla: string,
  id: string | undefined,
  alHecho: () => void,
  /** Si el borrado necesita algo más que quitar la fila (por ejemplo, sus ítems). */
  borrar: (id: string) => Promise<void> = (x) => eliminar(tabla, x),
) {
  const [confirmando, setConfirmando] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [borrando, setBorrando] = useState(false);

  const enCurso = useRef(false);

  async function confirmar() {
    if (!id || enCurso.current) return;
    enCurso.current = true;
    setError(null);
    setBorrando(true);
    try {
      await borrar(id);
      setConfirmando(false);
      alHecho();
    } catch (e) {
      setError(mensajeParaPersona(e, `borrar en ${tabla}`));
    } finally {
      enCurso.current = false;
      setBorrando(false);
    }
  }

  return {
    confirmando,
    abrir: () => setConfirmando(true),
    cerrar: () => setConfirmando(false),
    error,
    borrando,
    confirmar,
  };
}
