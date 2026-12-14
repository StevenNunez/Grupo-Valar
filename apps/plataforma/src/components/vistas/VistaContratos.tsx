"use client";

import { useMemo, useState } from "react";
import { AnexosDelContrato } from "../AnexosDelContrato";
import { FichaCierre } from "../FichaCierre";
import { CategoriasDelContrato } from "../CategoriasDelContrato";
import { PlantillaDelContrato } from "../PlantillaDelContrato";
import { FormularioContrato } from "../formularios/FormularioContrato";
import { AnexosDesplegados, DetalleContrato } from "../FichaContrato";
import { Chip, type Tono } from "../ui/Chip";
import { DialogoAdjuntos } from "../ui/Adjuntos";
import { AccionesFila, BotonNuevo, DialogoHistorial, useEdicion } from "../ui/Historial";
import { Contenido, Encabezado, Resumen } from "../ui/Vista";
import { useConsulta } from "@/lib/consulta";
import { cargarAnexos, estadoVisibleAnexo, montoConSigno, type Anexo } from "@/lib/anexos";
import { cargarContratos } from "@/lib/contratos";
import { usePuede } from "@/lib/sesion";
import { diasHastaFecha, formatearFecha, formatearMonto, formatearUf } from "@/lib/formato";
import {
  estaCerrado,
  estaPorCerrar,
  formasContrato,
  modalidades,
  ordenVigencia,
  vigencias,
  type Contrato,
  type Vigencia,
} from "@/lib/control-de-gestion";

const tonoVigencia: Record<Vigencia, Tono> = {
  vigente: "bueno",
  "por-vencer": "aviso",
  "por-comenzar": "info",
  vencido: "aviso",
  cerrado: "neutro",
  cancelado: "critico",
};

/** Cerrado a mano o cancelado: ya no corre y vive en la vista de cerrados. */
const terminado = (c: Contrato) => estaCerrado(c.vigencia);

/**
 * Vigentes: en plazo. Por cerrar: ya terminó su plazo, pero sigue abierto porque
 * falta cobrar o llegan gastos. Cerrados: se cerraron a mano o se cancelaron.
 */
type Vista = "vigentes" | "por-cerrar" | "cerrados";

const enVista: Record<Vista, (c: Contrato) => boolean> = {
  vigentes: (c) => !terminado(c) && !estaPorCerrar(c.vigencia),
  "por-cerrar": (c) => estaPorCerrar(c.vigencia),
  cerrados: terminado,
};

const textosVista: Record<Vista, { titulo: string; descripcion: string; vacio: string }> = {
  vigentes: {
    titulo: "Contratos vigentes",
    descripcion: "La base del módulo: todo lo demás —estados de pago, facturas, compras y personal— cuelga de un contrato. El costo real no se escribe acá, se deduce de sus egresos.",
    vacio: "No hay contratos vigentes.",
  },
  "por-cerrar": {
    titulo: "Contratos terminados · por cerrar",
    descripcion: "Ya pasó su fecha de término, pero siguen abiertos: falta cobrar o todavía llegan gastos. Se les sigue cargando todo como a un vigente; cuando esté todo cobrado y pagado, ciérralo.",
    vacio: "Ningún contrato terminado espera cierre.",
  },
  cerrados: {
    titulo: "Contratos cerrados",
    descripcion: "Cierre económico: ingresos, costos acumulados y finiquitos de cada contrato que terminó. Cerrar no borra nada; la venta histórica sigue en los informes.",
    vacio: "Ningún contrato cerrado todavía.",
  },
};

/** Vigente → por vencer → por comenzar → terminado → cerrado; dentro de cada uno, por nombre. */
const porEstado = (a: Contrato, b: Contrato) =>
  ordenVigencia[a.vigencia] - ordenVigencia[b.vigencia] || a.nombre.localeCompare(b.nombre, "es");

/**
 * Cuánto del monto contratado se lleva gastado.
 *
 * Antes esto comparaba el consumo contra el avance físico informado. Ese avance
 * dejó de existir —no había forma de mantenerlo al día y terminaba en cero—, y
 * una desviación contra cero no dice nada. Ahora es lo directo: qué proporción
 * del monto vigente ya se consumió.
 *
 * Los contratos recurrentes no tienen monto total, y ahí devuelve `null`: su
 * control es el margen del mes, no el consumo de un presupuesto que no existe.
 */
function consumoPct(c: Contrato): number | null {
  if (!c.montoVigente) return null;
  return (c.costoReal / c.montoVigente) * 100;
}

/** Qué parte del monto vigente ya se cobró. Igual que el consumo: sin monto total no hay porcentaje. */
function cobradoPct(c: Contrato): number | null {
  if (!c.montoVigente) return null;
  return (c.cobrado / c.montoVigente) * 100;
}

const tonoConsumo = (pct: number) => (pct > 100 ? "peligro" : pct > 85 ? "alerta" : "exito");

/**
 * Un indicador con su porcentaje y su barra: «Consumo del monto vigente» o
 * «Ingreso monto cobrado». El consumo se pinta por semáforo (pasarse es malo);
 * lo cobrado va siempre en el color de la marca, porque cobrar más es bueno.
 */
function Indicador({
  titulo,
  pct,
  monto,
  leyenda,
  tono,
  grande = false,
}: {
  titulo: string;
  pct: number;
  monto: number;
  leyenda: string;
  tono: "exito" | "alerta" | "peligro" | "marca";
  grande?: boolean;
}) {
  const texto = { exito: "text-exito", alerta: "text-alerta", peligro: "text-peligro", marca: "text-cyan-deep" }[tono];
  const barra = { exito: "bg-exito", alerta: "bg-alerta-vivo", peligro: "bg-peligro", marca: "bg-cyan-deep" }[tono];
  return (
    <div>
      <div className="flex items-baseline justify-between gap-2 text-xs">
        <span className="text-ink-soft">{titulo}</span>
        <span className={`font-semibold tabular-nums ${grande ? "font-display text-2xl" : ""} ${texto}`}>{pct.toFixed(0)}%</span>
      </div>
      <div
        className={`mt-1 overflow-hidden rounded-full bg-mist ${grande ? "h-2.5" : "h-1.5"}`}
        role="progressbar"
        aria-label={titulo}
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={Math.round(Math.min(100, pct))}
      >
        <div className={`h-full rounded-full ${barra}`} style={{ width: `${Math.min(100, Math.max(0, pct))}%` }} />
      </div>
      <p className="mt-1 text-xs tabular-nums text-ink-soft">
        {formatearMonto(monto)} {leyenda}
      </p>
    </div>
  );
}

export function VistaContratos({ vista }: { vista: Vista }) {
  const { estado, recargar } = useConsulta<{ contratos: Contrato[]; anexos: Anexo[] }>(cargarContratosYAnexos);
  const edicion = useEdicion<Contrato>("contratos");
  const [anexos, setAnexos] = useState<Contrato | null>(null);
  const [plantilla, setPlantilla] = useState<Contrato | null>(null);
  const [categorias, setCategorias] = useState<Contrato | null>(null);

  return (
    <>
      <Encabezado
        titulo={textosVista[vista].titulo}
        descripcion={textosVista[vista].descripcion}
        acciones={vista === "vigentes" ? <BotonNuevo permiso="contratos.editar" onClick={edicion.abrirNuevo}>Nuevo contrato</BotonNuevo> : undefined}
      />

      <Contenido consulta={estado}>
        {(datos) => (
          <>
            <Contenidos
              vista={vista}
              filas={datos.contratos}
              anexosTodos={datos.anexos}
              edicion={edicion}
              alVerAnexos={setAnexos}
              alCambiar={recargar}
              alVerPlantilla={setPlantilla}
              alVerCategorias={setCategorias}
            />

            {plantilla && (
              <PlantillaDelContrato contrato={plantilla} alCerrar={() => setPlantilla(null)} />
            )}

            {categorias && (
              <CategoriasDelContrato contrato={categorias} alCerrar={() => setCategorias(null)} />
            )}

            {anexos && (
              <AnexosDelContrato
                contrato={anexos}
                alCerrar={() => setAnexos(null)}
                alCambiar={recargar}
              />
            )}
            {edicion.editando && (
              <FormularioContrato
                contrato={edicion.registro}
                alCerrar={edicion.cerrar}
                alGuardado={recargar}
              />
            )}
          </>
        )}
      </Contenido>

      {edicion.historial && (
        <DialogoHistorial
          tabla="contratos"
          registroId={edicion.historial.id}
          titulo={edicion.historial.titulo}
          abierto
          alCerrar={edicion.cerrarHistorial}
        />
      )}

      {edicion.adjuntos && (
        <DialogoAdjuntos
          tabla="contratos"
          registroId={edicion.adjuntos.id}
          titulo={edicion.adjuntos.titulo}
          abierto
          alCerrar={edicion.cerrarAdjuntos}
          alCambiar={edicion.recontarAdjuntos}
        />
      )}
    </>
  );
}

async function cargarContratosYAnexos() {
  const [contratos, anexos] = await Promise.all([cargarContratos(), cargarAnexos()]);
  return { contratos, anexos };
}

function Contenidos({
  vista,
  filas,
  anexosTodos,
  edicion,
  alVerAnexos,
  alCambiar,
  alVerPlantilla,
  alVerCategorias,
}: {
  vista: Vista;
  filas: Contrato[];
  anexosTodos: Anexo[];
  edicion: ReturnType<typeof useEdicion<Contrato>>;
  alVerAnexos: (c: Contrato) => void;
  alCambiar: () => void;
  alVerPlantilla: (c: Contrato) => void;
  alVerCategorias: (c: Contrato) => void;
}) {
  const [cierre, setCierre] = useState<Contrato | null>(null);

  const visibles = useMemo(
    () => filas.filter(enVista[vista]).sort(porEstado),
    [filas, vista],
  );

  const presupuesto = visibles.reduce((t, c) => t + (c.montoVigente ?? 0), 0);
  const costo = visibles.reduce((t, c) => t + c.costoReal, 0);
  const cobrado = visibles.reduce((t, c) => t + c.cobrado, 0);
  /* Los porcentajes se miden solo sobre los contratos con monto total: un
     recurrente no tiene monto, y su costo o su cobro inflaría el porcentaje. */
  const conMontoVisibles = visibles.filter((c) => c.montoVigente);
  const montoMedible = conMontoVisibles.reduce((t, c) => t + (c.montoVigente ?? 0), 0);
  const costoMedible = conMontoVisibles.reduce((t, c) => t + c.costoReal, 0);
  const cobradoMedible = conMontoVisibles.reduce((t, c) => t + c.cobrado, 0);
  const sinMonto = visibles.length - conMontoVisibles.length;

  const vigentes = filas.filter((c) => c.vigencia === "vigente");
  const porVencer = filas.filter((c) => c.vigencia === "por-vencer");
  const porComenzar = filas.filter((c) => c.vigencia === "por-comenzar");
  const porCerrar = filas.filter((c) => estaPorCerrar(c.vigencia));
  const cerrados = filas.filter(terminado);
  // El anexo es un contrato más: sus cifras van aparte, nunca sumadas a las del contrato.
  const conMonto = filas.filter((c) => c.presupuesto > 0).length;
  const montoContratos = filas.reduce((t, c) => t + c.presupuesto, 0);
  const anexosVigentes = anexosTodos.filter((a) => a.estado === "vigente");
  const anexosTerminados = anexosVigentes.filter((a) => estadoVisibleAnexo(a, anexosTodos).terminado).length;
  const enNegociacion = anexosTodos.filter((a) => a.estado === "borrador").length;
  const anulados = anexosTodos.filter((a) => a.estado === "anulado").length;
  const montoAnexos = anexosVigentes.reduce((t, a) => t + montoConSigno(a.tipo, a.monto), 0);

  return (
    <>
      <Resumen
        datos={[
          {
            etiqueta: "N° de contratos",
            valor: String(filas.length),
            nota: [
              `${vigentes.length} vigentes`,
              `${porVencer.length} por vencer`,
              porComenzar.length > 0 && `${porComenzar.length} por comenzar`,
              porCerrar.length > 0 && `${porCerrar.length} terminados por cerrar`,
              `${cerrados.length} cerrados`,
            ].filter(Boolean).join(" · "),
          },
          {
            etiqueta: "Monto de contratos",
            valor: montoContratos > 0 ? formatearMonto(montoContratos) : "—",
            nota:
              conMonto === 0
                ? "Los recurrentes no llevan monto total"
                : `${conMonto} de ${filas.length} contratos con monto`,
          },
          {
            etiqueta: "N° de anexos",
            valor: String(anexosTodos.length),
            nota: anexosTodos.length === 0
              ? "Sin anexos"
              : [
                  `${anexosVigentes.length - anexosTerminados} vigentes`,
                  anexosTerminados > 0 && `${anexosTerminados} terminados`,
                  `${enNegociacion} en negociación`,
                  `${anulados} anulados`,
                ].filter(Boolean).join(" · "),
          },
          {
            etiqueta: "Monto de anexos",
            valor: anexosVigentes.length > 0 ? formatearMonto(montoAnexos) : "—",
            nota: anexosVigentes.length === 0 ? "Sin anexos vigentes" : `${anexosVigentes.length} anexos vigentes`,
          },
        ]}
      />

      {vista !== "cerrados" && montoMedible > 0 && (
        <section
          aria-label="Monto, costo y cobro de los contratos"
          className="mb-6 grid gap-5 rounded-2xl border border-mist-deep bg-white p-5 md:grid-cols-3 lg:p-6"
        >
          <div>
            <p className="text-xs font-semibold uppercase tracking-[0.16em] text-ink-soft">Monto de los contratos</p>
            <p className="mt-2 font-display text-2xl font-semibold leading-none tabular-nums text-ink">{formatearMonto(montoMedible)}</p>
            <p className="mt-2 text-xs text-ink-soft">
              Monto vigente de {conMontoVisibles.length} {conMontoVisibles.length === 1 ? "contrato" : "contratos"}, con sus anexos
              {sinMonto > 0 && ` · ${sinMonto} sin monto total no entran en los porcentajes`}
            </p>
          </div>
          <Indicador
            grande
            titulo="Consumo o costo real"
            pct={(costoMedible / montoMedible) * 100}
            monto={costoMedible}
            leyenda="de costo real"
            tono={tonoConsumo((costoMedible / montoMedible) * 100)}
          />
          <Indicador
            grande
            titulo="Ingreso cobrado"
            pct={(cobradoMedible / montoMedible) * 100}
            monto={cobradoMedible}
            leyenda="de ingreso cobrado"
            tono="marca"
          />
        </section>
      )}

      <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
        <p className="text-sm text-ink-soft">
          {visibles.length} de {filas.length} contratos · monto {formatearMonto(presupuesto)} · costo{" "}
          {formatearMonto(costo)} · cobrado {formatearMonto(cobrado)}
        </p>
      </div>

      {visibles.length === 0 ? (
        <p className="rounded-2xl border border-dashed border-mist-deep bg-white px-6 py-14 text-center text-sm text-ink-soft">
          {filas.length === 0
            ? "Todavía no hay contratos. Crea el primero para poder cargar movimientos."
            : textosVista[vista].vacio}
        </p>
      ) : (
        /* Tarjetas y no tabla: un nombre de contrato largo («Obras Civiles
           Acceso Vial y Refuerzo Gasoducto Taltal…») deformaba todas las
           columnas. En la tarjeta el nombre ocupa lo que necesita y las cifras
           siguen alineadas debajo. */
        <div className="grid items-start gap-4 lg:grid-cols-2">
          {visibles.map((c) => vista === "cerrados" ? (
            <TarjetaCierre key={c.id} c={c} alAbrir={() => setCierre(c)} />
          ) : (
            <TarjetaContrato
              key={c.id}
              c={c}
              alCerrarContrato={() => setCierre(c)}
              edicion={edicion}
              alGestionarAnexos={() => alVerAnexos(c)}
              alCambiar={alCambiar}
              alVerPlantilla={() => alVerPlantilla(c)}
              alVerCategorias={() => alVerCategorias(c)}
            />
          ))}
        </div>
      )}

      {cierre && <FichaCierre contrato={cierre} alCerrar={() => setCierre(null)} alCambiar={alCambiar} />}
    </>
  );
}

/** Contrato que ya salió de la operación: no mide el mes, abre su cierre económico. */
function TarjetaCierre({ c, alAbrir }: { c: Contrato; alAbrir: () => void }) {
  return (
    <article className="flex flex-col rounded-2xl border border-mist-deep bg-mist/30 p-5 lg:p-6">
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <h3 className="font-display text-base font-semibold leading-snug text-ink">{c.nombre}</h3>
          <p className="mt-1 text-xs text-ink-soft">
            {c.id} · {c.cliente} · {c.faena}
          </p>
        </div>
        <Chip tono={tonoVigencia[c.vigencia]}>{vigencias[c.vigencia]}</Chip>
      </div>
      <p className="mt-3 text-xs text-ink-soft">
        {c.inicio ? `Inicio ${formatearFecha(c.inicio)} · ` : ""}término {formatearFecha(c.terminoVigente)}
        {c.cerradoEn ? ` · cerrado el ${formatearFecha(c.cerradoEn)}` : ""}
      </p>
      {c.cierreObservaciones && <p className="mt-2 line-clamp-2 text-sm text-ink-soft">{c.cierreObservaciones}</p>}
      <div className="mt-4 flex items-center justify-end border-t border-mist pt-3">
        <button
          type="button"
          onClick={alAbrir}
          className="rounded-full bg-cyan-deep px-4 py-2 text-xs font-semibold text-white transition-colors hover:bg-cyan-hondo"
        >
          Abrir ficha de cierre
        </button>
      </div>
    </article>
  );
}

function BotonCerrar({ onClick }: { onClick: () => void }) {
  const puede = usePuede("contratos.editar");
  if (!puede) return null;
  return (
    <button
      type="button"
      onClick={onClick}
      className="min-h-9 rounded-full border border-mist-deep px-3 py-1.5 text-xs font-semibold text-ink-soft transition-colors hover:border-ink hover:text-ink"
    >
      Cerrar contrato
    </button>
  );
}

function TarjetaContrato({
  c,
  edicion,
  alGestionarAnexos,
  alCambiar,
  alVerPlantilla,
  alVerCategorias,
  alCerrarContrato,
}: {
  c: Contrato;
  alCerrarContrato: () => void;
  edicion: ReturnType<typeof useEdicion<Contrato>>;
  alGestionarAnexos: () => void;
  alCambiar: () => void;
  alVerPlantilla: () => void;
  alVerCategorias: () => void;
}) {
  const pct = consumoPct(c);
  const pctCobrado = cobradoPct(c);
  // Una sola ficha abierta a la vez: detalle o anexos.
  const [abierto, setAbierto] = useState<"detalle" | "anexos" | null>(null);
  const alternar = (que: "detalle" | "anexos") => setAbierto((a) => (a === que ? null : que));

  return (
    <article className="flex flex-col rounded-2xl border border-mist-deep bg-white p-5 lg:p-6">
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <h3 className="font-display text-base font-semibold leading-snug text-ink">{c.nombre}</h3>
          <p className="mt-1 text-xs text-ink-soft">
            {c.id} · {c.cliente} · {c.faena}
          </p>
        </div>
        <Chip tono={tonoVigencia[c.vigencia]}>{vigencias[c.vigencia]}</Chip>
      </div>

      <p className="mt-2 flex flex-wrap gap-x-2 gap-y-1 text-xs text-ink-soft">
        <span className="rounded-full bg-mist px-2 py-0.5 font-semibold">
          {modalidades.find((m) => m.id === c.modalidad)?.titulo ?? c.modalidad}
          {" · "}
          {formasContrato.find((t) => t.id === c.forma)?.titulo ?? c.forma}
        </span>
        <span>
          {c.vigencia === "cancelado"
            ? "terminado antes de plazo"
            : c.vigencia === "vencido"
              ? `terminó hace ${Math.abs(c.diasRestantes)} ${Math.abs(c.diasRestantes) === 1 ? "día" : "días"}`
              : c.vigencia === "por-comenzar" && c.inicio
                ? `empieza en ${Math.max(0, diasHastaFecha(c.inicio))} días`
                : `${c.diasRestantes} días restantes`}{" "}
          · {c.inicio ? `inicio ${formatearFecha(c.inicio)} · ` : ""}término {formatearFecha(c.terminoVigente)}
          {c.diasPlazoTotal !== null && ` · ${c.diasPlazoTotal} días de plazo`}
        </span>
      </p>

      <dl className="mt-4 grid grid-cols-3 gap-3 border-t border-mist pt-4">
        <Cifra etiqueta="Monto vigente" valor={c.montoVigente === null ? "—" : formatearMonto(c.montoVigente)}
          nota={c.montoAnexos !== 0 ? `base ${formatearMonto(c.presupuesto)} ${c.montoAnexos > 0 ? "+" : "−"} ${formatearMonto(Math.abs(c.montoAnexos))} adicionales` : c.montoVigente === null ? "sin monto total" : c.moneda === "UF" && c.montoUf ? `${formatearUf(c.montoUf)} UF a la UF de hoy` : undefined} />
        <Cifra etiqueta="Costo real" valor={formatearMonto(c.costoReal)} />
        <Cifra etiqueta="Cobrado" valor={formatearMonto(c.cobrado)}
          nota={c.facturado > c.cobrado ? `${formatearMonto(c.facturado - c.cobrado)} facturado por cobrar` : undefined} />
      </dl>
      <p className="mt-2 text-xs text-ink-soft">
        {formatearMonto(c.costoCompras)} compras · {formatearMonto(c.costoServicios)} servicios ·{" "}
        {formatearMonto(c.costoPersonal)} personal
      </p>

      {pct !== null && pctCobrado !== null && (
        <div className="mt-3 grid gap-3 sm:grid-cols-2">
          <Indicador titulo="Consumo del monto vigente" pct={pct} monto={c.costoReal} leyenda="de costo real" tono={tonoConsumo(pct)} />
          <Indicador titulo="Ingreso monto cobrado" pct={pctCobrado} monto={c.cobrado} leyenda="de ingreso cobrado" tono="marca" />
        </div>
      )}

      <div className="mt-4 flex flex-wrap items-center justify-between gap-2 border-t border-mist pt-3">
        <div className="flex flex-wrap gap-2">
          <Desplegar abierto={abierto === "detalle"} onClick={() => alternar("detalle")}>Detalle</Desplegar>
          <Desplegar abierto={abierto === "anexos"} onClick={() => alternar("anexos")}>
            Anexos{c.anexos > 0 ? ` (${c.anexos})` : ""}
          </Desplegar>
          <BotonCerrar onClick={alCerrarContrato} />
        </div>
        <div className="flex items-center gap-1">
          <BotonIcono titulo="Categorías de costo: de qué se compone el costo de este contrato" onClick={alVerCategorias}>
            <path d="M4 6h16M4 12h16M4 18h9" strokeLinecap="round" />
            <circle cx="18.5" cy="18" r="2.2" />
          </BotonIcono>
          <BotonIcono titulo="Planilla del contrato: qué campos pide al cargar información" onClick={alVerPlantilla}>
            <rect x="3.5" y="4" width="17" height="16" rx="2" />
            <path d="M3.5 9h17M9 9v11M15 9v11" />
          </BotonIcono>
          <AccionesFila
            permiso="contratos.editar"
            alEditar={() => edicion.abrirEdicion(c)}
            alVerHistorial={() => edicion.verHistorial(c.id, `${c.id} · ${c.nombre}`)}
            alVerAdjuntos={() => edicion.verAdjuntos(c.id, `${c.id} · ${c.nombre}`)}
            alVerRespaldo={() => edicion.abrirRespaldo(c.id, `${c.id} · ${c.nombre}`)}
            cuantosAdjuntos={edicion.cuantosAdjuntos(c.id)}
          />
        </div>
      </div>

      {abierto === "detalle" && <DetalleContrato c={c} alEditar={() => edicion.abrirEdicion(c)} />}
      {abierto === "anexos" && (
        <AnexosDesplegados
          c={c}
          alGestionar={alGestionarAnexos}
          alCambiar={alCambiar}
        />
      )}
    </article>
  );
}

function Desplegar({ abierto, onClick, children }: { abierto: boolean; onClick: () => void; children: React.ReactNode }) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-expanded={abierto}
      className={`inline-flex min-h-9 items-center gap-1.5 rounded-full border px-3 py-1.5 text-xs font-semibold transition-colors ${
        abierto ? "border-cyan bg-cyan/5 text-cyan-deep" : "border-mist-deep text-ink-soft hover:border-ink hover:text-ink"
      }`}
    >
      {children}
      <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" aria-hidden="true"
        className={`transition-transform ${abierto ? "rotate-180" : ""}`}>
        <path d="m6 9 6 6 6-6" strokeLinecap="round" strokeLinejoin="round" />
      </svg>
    </button>
  );
}

function Cifra({ etiqueta, valor, nota }: { etiqueta: string; valor: string; nota?: string }) {
  return (
    <div className="min-w-0">
      <dt className="text-xs font-semibold uppercase tracking-[0.12em] text-ink-soft">{etiqueta}</dt>
      <dd className="mt-0.5 font-display text-base font-semibold tabular-nums text-ink">{valor}</dd>
      {nota && <dd className="mt-0.5 text-xs leading-snug text-ink-soft">{nota}</dd>}
    </div>
  );
}

function BotonIcono({ titulo, onClick, children }: { titulo: string; onClick: () => void; children: React.ReactNode }) {
  return (
    <button
      type="button"
      onClick={onClick}
      title={titulo}
      aria-label={titulo}
      className="rounded-lg p-2 text-ink-soft transition-colors hover:bg-mist hover:text-ink"
    >
      <svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" aria-hidden="true">
        {children}
      </svg>
    </button>
  );
}
