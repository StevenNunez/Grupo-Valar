"use client";

import { useMemo, useState } from "react";
import { AnexosDelContrato, FormularioAnexo } from "../AnexosDelContrato";
import { CifrasUnidad } from "../control-de-gestion/CifrasUnidad";
import { SumarActivos, useSumarActivos } from "../control-de-gestion/SumarActivos";
import { FichaCierre } from "../FichaCierre";
import { CategoriasDelContrato } from "../CategoriasDelContrato";
import { PlantillaDelContrato } from "../PlantillaDelContrato";
import { FormularioContrato } from "../formularios/FormularioContrato";
import { AnexosDesplegados, ChipEstadoAnexo, DetalleContrato } from "../FichaContrato";
import { Chip, type Tono } from "../ui/Chip";
import { DialogoAdjuntos } from "../ui/Adjuntos";
import { AccionesFila, BotonNuevo, DialogoHistorial, useEdicion } from "../ui/Historial";
import { Contenido, Encabezado, Resumen } from "../ui/Vista";
import { useConsulta } from "@/lib/consulta";
import type { Anexo } from "@/lib/anexos";
import { titularAnexo, titularContrato, type TitularCierre } from "@/lib/cierre-contrato";
import { cargarCifras, quedaDe, resultadoDe, textoPlazo, textoUtilidadPct, tituloUtilidad, tonoUtilidad, utilidadDe, type DatosContratos, type FilaCifras, type Resultado, type Unidad } from "@/lib/cifras";
import { usePuede } from "@/lib/sesion";
import { diasHastaFecha, formatearFecha, formatearMonto, formatearUf } from "@/lib/formato";
import {
  estaCerrado,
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
 * Vigentes: todo lo que nadie ha cerrado, aunque se haya cumplido su plazo.
 * Cerrados: se cerraron a mano o se cancelaron.
 */
type Vista = "vigentes" | "cerrados";

const enVista: Record<Vista, (c: Contrato) => boolean> = {
  vigentes: (c) => !terminado(c),
  cerrados: terminado,
};

const textosVista: Record<Vista, { titulo: string; descripcion: string; vacio: string }> = {
  vigentes: {
    titulo: "Contratos vigentes",
    descripcion: "La base del módulo: todo lo demás —estados de pago, facturas, compras y personal— cuelga de un contrato. La venta se ingresa a mano; lo cobrado y el consumo salen de lo que se carga.",
    vacio: "No hay contratos vigentes.",
  },
  cerrados: {
    titulo: "Contratos cerrados",
    descripcion: "Cierre económico: lo cobrado, el consumo y la utilidad final de cada contrato que terminó. Cerrar no borra nada; la venta histórica sigue en los informes.",
    vacio: "Ningún contrato cerrado todavía.",
  },
};

/** Lo abierto → por comenzar → cerrado; dentro de cada uno, por nombre. */
const porEstado = (a: Contrato, b: Contrato) =>
  ordenVigencia[a.vigencia] - ordenVigencia[b.vigencia] || a.nombre.localeCompare(b.nombre, "es");

/** Qué parte de la venta vigente representa un monto. Nulo si no hay monto total contra qué medir. */
const parteDeLaVenta = (r: Resultado, monto: number) => (r.ventaVigente ? (monto / r.ventaVigente) * 100 : null);

const tonoConsumo = (pct: number) => (pct > 100 ? "peligro" : pct > 85 ? "alerta" : "exito");

/**
 * Un porcentaje de la venta vigente con su barra. El consumo se pinta por semáforo (pasarse es malo);
 * lo cobrado va siempre en el color de la marca, porque cobrar más es bueno.
 */
function Indicador({
  titulo,
  pct,
  tono,
}: {
  titulo: string;
  pct: number;
  tono: "exito" | "alerta" | "peligro" | "marca";
}) {
  const texto = { exito: "text-exito", alerta: "text-alerta", peligro: "text-peligro", marca: "text-cyan-deep" }[tono];
  const barra = { exito: "bg-exito", alerta: "bg-alerta-vivo", peligro: "bg-peligro", marca: "bg-cyan-deep" }[tono];
  return (
    <div>
      <div className="flex items-baseline justify-between gap-2 text-xs">
        <span className="text-ink-soft">{titulo}</span>
        <span className={`font-semibold tabular-nums ${texto}`}>{pct.toFixed(0)}%</span>
      </div>
      <div
        className={`mt-1 overflow-hidden rounded-full bg-mist h-1.5`}
        role="progressbar"
        aria-label={titulo}
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={Math.round(Math.min(100, pct))}
      >
        <div className={`h-full rounded-full ${barra}`} style={{ width: `${Math.min(100, Math.max(0, pct))}%` }} />
      </div>
    </div>
  );
}

export function VistaContratos({ vista }: { vista: Vista }) {
  const { estado, recargar } = useConsulta<DatosContratos>(() => cargarCifras());
  const edicion = useEdicion<Contrato>("contratos");
  const [anexos, setAnexos] = useState<Contrato | null>(null);
  /* A qué se le agrega un adicional: al contrato, o a uno de sus anexos. */
  const [adicional, setAdicional] = useState<{ contrato: Contrato; anexoId: string } | null>(null);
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
              datos={datos}
              alAgregarAdicional={(contrato, anexoId = "") => setAdicional({ contrato, anexoId })}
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
            {adicional && (
              <FormularioAnexo
                contrato={adicional.contrato}
                anexo={null}
                existentes={datos.anexos.filter((a) => a.contratoId === adicional.contrato.id)}
                padreInicial={adicional.anexoId}
                adicional
                alCerrar={() => setAdicional(null)}
                alGuardado={recargar}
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

function Contenidos({
  vista,
  datos,
  alAgregarAdicional,
  edicion,
  alVerAnexos,
  alCambiar,
  alVerPlantilla,
  alVerCategorias,
}: {
  vista: Vista;
  datos: DatosContratos;
  alAgregarAdicional: (c: Contrato, anexoId?: string) => void;
  edicion: ReturnType<typeof useEdicion<Contrato>>;
  alVerAnexos: (c: Contrato) => void;
  alCambiar: () => void;
  alVerPlantilla: (c: Contrato) => void;
  alVerCategorias: (c: Contrato) => void;
}) {
  const { contratos: filas, anexos: anexosTodos, unidades, filas: movimientos } = datos;
  const [cierre, setCierre] = useState<TitularCierre | null>(null);

  const visibles = useMemo(
    () => filas.filter(enVista[vista]).sort(porEstado),
    [filas, vista],
  );

  const porId = new Map(filas.map((c) => [c.id, c]));
  const unidadDe = new Map(unidades.map((u) => [u.id, u]));
  const deContratos = visibles.map((c) => unidadDe.get(c.id)).filter((u): u is Unidad => u !== undefined);
  // Cada anexo va donde le toca por su propio cierre, esté donde esté su contrato (0176).
  const deAnexos = unidades.filter((u) => u.anexoId !== null && u.cerrado === (vista === "cerrados"));
  const cerrarAnexo = (u: Unidad) => {
    const a = anexosTodos.find((x) => x.id === u.anexoId);
    if (a) setCierre(titularAnexo(porId.get(u.contratoId)!, a));
  };

  const vigentes = filas.filter((c) => c.vigencia === "vigente" || c.vigencia === "vencido");
  const conPlazoCumplido = filas.filter((c) => c.vigencia === "vencido").length;
  const porVencer = filas.filter((c) => c.vigencia === "por-vencer");
  const porComenzar = filas.filter((c) => c.vigencia === "por-comenzar");
  const cerrados = filas.filter(terminado);
  // El anexo es un contrato más: sus cifras van aparte, nunca sumadas a las del contrato.
  const conMonto = filas.filter((c) => c.presupuesto > 0).length;
  const montoContratos = filas.reduce((t, c) => t + c.presupuesto, 0);
  /* Los adicionales no se cuentan: son parte de lo que aumentan. Lo mismo que
     lista la sección Anexos. */
  const principales = anexosTodos.filter((a) => a.padreId === null && !a.sumaAlContrato);
  const anexosVigentes = principales.filter((a) => a.estado === "vigente");
  const anexosCerrados = unidades.filter((u) => u.anexoId !== null && u.cerrado).length;
  const enNegociacion = principales.filter((a) => a.estado === "borrador").length;
  const anulados = principales.filter((a) => a.estado === "anulado").length;
  const montoAnexos = unidades.filter((u) => u.anexoId !== null).reduce((t, u) => t + (u.ventaVigente ?? 0), 0);

  return (
    <>
      <Resumen
        datos={[
          {
            etiqueta: "N° de contratos",
            valor: String(filas.length),
            nota: [
              `${vigentes.length} vigentes${conPlazoCumplido > 0 ? ` (${conPlazoCumplido} con el plazo cumplido)` : ""}`,
              `${porVencer.length} por vencer`,
              porComenzar.length > 0 && `${porComenzar.length} por comenzar`,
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
            valor: String(principales.length),
            nota: principales.length === 0
              ? "Sin anexos"
              : [
                  `${anexosVigentes.length - anexosCerrados} vigentes`,
                  anexosCerrados > 0 && `${anexosCerrados} ${anexosCerrados === 1 ? "cerrado" : "cerrados"}`,
                  `${enNegociacion} en negociación`,
                  `${anulados} anulados`,
                ].filter(Boolean).join(" · "),
          },
          {
            etiqueta: "Monto de anexos",
            valor: anexosVigentes.length > 0 ? formatearMonto(montoAnexos) : "—",
            nota: anexosVigentes.length === 0 ? "Sin anexos vigentes" : "Venta vigente, con sus adicionales",
          },
        ]}
      />

      <div className="mb-4 flex justify-end">
        <SumarActivos />
      </div>

      {visibles.length === 0 && deAnexos.length > 0 ? null : visibles.length === 0 ? (
        <p className="rounded-2xl border border-dashed border-mist-deep bg-white px-6 py-14 text-center text-sm text-ink-soft">
          {filas.length === 0
            ? "Todavía no hay contratos. Crea el primero para poder cargar movimientos."
            : textosVista[vista].vacio}
        </p>
      ) : (
        <Seccion titulo="Contratos" cerrado={vista === "cerrados"} cuantos={visibles.length} r={resultadoDe(deContratos, movimientos)}>
          {/* Tarjetas y no tabla: un nombre de contrato largo («Obras Civiles
              Acceso Vial y Refuerzo Gasoducto Taltal…») deformaba todas las
              columnas. En la tarjeta el nombre ocupa lo que necesita. */}
          {visibles.map((c) => vista === "cerrados" ? (
            <TarjetaCierre key={c.id} c={c} alAbrir={() => setCierre(titularContrato(c))} />
          ) : (
            <TarjetaContrato
              key={c.id}
              c={c}
              u={unidadDe.get(c.id)}
              movimientos={movimientos}
              alAgregarAdicional={() => alAgregarAdicional(c)}
              alCerrarContrato={() => setCierre(titularContrato(c))}
              edicion={edicion}
              alGestionarAnexos={() => alVerAnexos(c)}
              alCambiar={alCambiar}
              alVerPlantilla={() => alVerPlantilla(c)}
              alVerCategorias={() => alVerCategorias(c)}
            />
          ))}
        </Seccion>
      )}

      {deAnexos.length > 0 && (
        <Seccion titulo="Anexos" cerrado={vista === "cerrados"} cuantos={deAnexos.length} r={resultadoDe(deAnexos, movimientos)}>
          {deAnexos.map((u) => (
            <TarjetaDeAnexo
              key={u.id}
              u={u}
              anexos={anexosTodos}
              movimientos={movimientos}
              alAgregarAdicional={vista === "cerrados" ? undefined : () => alAgregarAdicional(porId.get(u.contratoId)!, u.anexoId!)}
              alGestionar={() => alVerAnexos(porId.get(u.contratoId)!)}
              alVerCierre={() => cerrarAnexo(u)}
            />
          ))}
        </Seccion>
      )}

      {cierre && <FichaCierre titular={cierre} alCerrar={() => setCierre(null)} alCambiar={alCambiar} />}
    </>
  );
}

/**
 * Los contratos y los anexos van en secciones separadas, cada una con sus
 * propias cifras: un anexo es un contrato más y no se suma al del que cuelga.
 */
function Seccion({ titulo, cuantos, r, cerrado, children }: { titulo: string; cuantos: number; r: Resultado; cerrado: boolean; children: React.ReactNode }) {
  const [abierta, setAbierta] = useState(true);
  const [conActivos] = useSumarActivos();
  const cifras: [string, number | null][] = [
    ["Venta vigente", r.ventaVigente],
    ["Cobrado", r.cobrado],
    ["Por cobrar", r.porCobrar],
    ["Consumo", r.consumo],
    ["Por pagar", r.porPagar],
    [`${tituloUtilidad(cerrado)}${conActivos ? " + activos" : ""}`, utilidadDe(r, conActivos)],
  ];
  return (
    <section className="mb-8">
      <button
        type="button"
        onClick={() => setAbierta((v) => !v)}
        aria-expanded={abierta}
        className="flex w-full flex-col gap-4 rounded-2xl border border-mist-deep bg-white p-5 text-left transition-colors hover:border-ink lg:p-6"
      >
        <span className="flex w-full items-center justify-between gap-3">
          <span className="font-display text-lg font-semibold text-ink">
            {titulo} <span className="text-sm font-normal tabular-nums text-ink-soft">({cuantos})</span>
          </span>
          <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true"
            className={`shrink-0 text-ink-soft transition-transform ${abierta ? "rotate-180" : ""}`}>
            <path d="m6 9 6 6 6-6" strokeLinecap="round" strokeLinejoin="round" />
          </svg>
        </span>
        <span className="grid w-full grid-cols-2 gap-x-4 gap-y-3 sm:grid-cols-3 xl:grid-cols-6">
          {cifras.map(([etiqueta, monto]) => (
            <span key={etiqueta} className="min-w-0">
              <span className="block text-xs text-ink-soft">{etiqueta}</span>
              <span className={`mt-0.5 block font-display text-base font-semibold tabular-nums ${monto !== null && monto < 0 ? "text-peligro" : "text-ink"}`}>
                {monto === null ? "—" : formatearMonto(monto)}
              </span>
            </span>
          ))}
        </span>
      </button>
      {abierta && <div className="mt-4 grid items-start gap-4 lg:grid-cols-2">{children}</div>}
    </section>
  );
}

/** Lo que se mira de un contrato o de un anexo sin abrir nada: lo vendido, lo cobrado y lo gastado. */
function CifrasDeTarjeta({ u, r, notaDelMonto }: { u: Unidad; r: Resultado; notaDelMonto?: string }) {
  const [conActivos] = useSumarActivos();
  const utilidad = utilidadDe(r, conActivos);
  const pct = textoUtilidadPct(r, utilidad, u.cerrado);
  const activos = r.activosCapitalizados.valor;
  const consumo = parteDeLaVenta(r, r.consumo);
  const cobrado = parteDeLaVenta(r, r.cobrado);
  return (
    <>
      <dl className="mt-4 grid grid-cols-3 gap-3 border-t border-mist pt-4">
        <Cifra
          etiqueta="Venta vigente"
          valor={r.ventaVigente === null ? "—" : formatearMonto(r.ventaVigente)}
          nota={r.ventaVigente === null ? "sin monto total" : r.adicionales !== 0 ? `base ${formatearMonto(u.base ?? 0)} + adicionales ${formatearMonto(r.adicionales)}` : notaDelMonto}
        />
        <Cifra etiqueta="Cobrado" valor={formatearMonto(r.cobrado)} nota={r.porCobrar === null ? undefined : `por cobrar ${formatearMonto(r.porCobrar)}`} />
        <Cifra etiqueta="Consumo" valor={formatearMonto(r.consumo)} nota={`por pagar ${formatearMonto(r.porPagar)}`} />
      </dl>
      <p className="mt-3 flex flex-wrap items-baseline justify-between gap-x-3 rounded-xl bg-mist/50 px-3 py-2 text-sm">
        <span className="font-semibold text-ink">{tituloUtilidad(u.cerrado)}</span>
        <span className={`font-display font-semibold tabular-nums ${tonoUtilidad(utilidad)}`}>
          {formatearMonto(utilidad)}
          {pct && <span className="ml-2 text-xs">{pct}</span>}
        </span>
        <span className="w-full text-xs text-ink-soft">
          {u.cerrado || r.ventaVigente === null ? "cobrado" : "venta"} menos gastado{conActivos && activos > 0 ? ` ${formatearMonto(quedaDe(r))} + activos ${formatearMonto(activos)}` : activos > 0 ? ` · aparte, ${formatearMonto(activos)} en activos` : ""}
        </span>
      </p>
      {consumo !== null && cobrado !== null && (
        <div className="mt-3 grid gap-3 sm:grid-cols-2">
          <Indicador titulo="Cobrado de la venta" pct={cobrado} tono="marca" />
          <Indicador titulo="Consumo de la venta" pct={consumo} tono={tonoConsumo(consumo)} />
        </div>
      )}
    </>
  );
}

/** Un anexo principal, con la misma tarjeta que un contrato. */
function TarjetaDeAnexo({
  u,
  anexos,
  movimientos,
  alAgregarAdicional,
  alGestionar,
  alVerCierre,
}: {
  u: Unidad;
  anexos: Anexo[];
  movimientos: FilaCifras[];
  alAgregarAdicional?: () => void;
  alGestionar: () => void;
  /** Su ficha de cierre, aparte de la del contrato. */
  alVerCierre: () => void;
}) {
  const [abierto, setAbierto] = useState(false);
  const a = anexos.find((x) => x.id === u.anexoId);
  const r = resultadoDe([u], movimientos);
  return (
    <article className="flex flex-col rounded-2xl border border-mist-deep bg-white p-5 lg:p-6">
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <h3 className="font-display text-base font-semibold leading-snug text-ink">{u.nombre}</h3>
          <p className="mt-1 text-xs text-ink-soft">
            Anexo{a ? ` N° ${a.numero}` : ""} de {u.contrato} · {u.contratoId}
          </p>
        </div>
        {a && <ChipEstadoAnexo a={a} todos={anexos} />}
      </div>
      <p className="mt-2 text-xs text-ink-soft">
        {textoPlazo(u)}
        {a?.cerradoEn ? ` · cerrado el ${formatearFecha(a.cerradoEn)}` : ""}
      </p>
      <CifrasDeTarjeta u={u} r={r} />
      <div className="mt-4 flex flex-wrap gap-2 border-t border-mist pt-3">
        <Desplegar abierto={abierto} onClick={() => setAbierto((v) => !v)}>Detalle</Desplegar>
        {alAgregarAdicional && <BotonTarjeta onClick={alAgregarAdicional}>Agregar adicional</BotonTarjeta>}
        <BotonTarjeta onClick={alGestionar} permiso={null}>Ver anexos del contrato</BotonTarjeta>
        <BotonTarjeta onClick={alVerCierre} permiso={u.cerrado ? null : "contratos.editar"}>{u.cerrado ? "Abrir ficha de cierre" : "Cerrar anexo"}</BotonTarjeta>
      </div>
      {abierto && (
        <div className="mt-3 rounded-xl bg-mist/40 p-4">
          <CifrasUnidad u={u} r={r} />
        </div>
      )}
    </article>
  );
}

/** Contrato que ya salió de la operación: no mide el mes, abre su cierre económico. */
function TarjetaCierre({ c, alAbrir }: { c: Contrato; alAbrir: () => void }) {
  return (
    <article className="flex flex-col rounded-2xl border border-mist-deep bg-mist/30 p-5 lg:p-6">
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <h3 className="font-display text-base font-semibold leading-snug text-ink">{c.nombreCorto || c.nombre}</h3>
          <p className="mt-1 text-xs text-ink-soft">
            {c.nombreCorto && <span className="block">{c.nombre}</span>}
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

function BotonTarjeta({ onClick, permiso = "contratos.editar", children }: { onClick: () => void; permiso?: "contratos.editar" | null; children: React.ReactNode }) {
  const puede = usePuede("contratos.editar");
  if (permiso && !puede) return null;
  return (
    <button
      type="button"
      onClick={onClick}
      className="min-h-9 rounded-full border border-mist-deep px-3 py-1.5 text-xs font-semibold text-ink-soft transition-colors hover:border-ink hover:text-ink"
    >
      {children}
    </button>
  );
}

function TarjetaContrato({
  c,
  u,
  movimientos,
  alAgregarAdicional,
  edicion,
  alGestionarAnexos,
  alCambiar,
  alVerPlantilla,
  alVerCategorias,
  alCerrarContrato,
}: {
  c: Contrato;
  u: Unidad | undefined;
  movimientos: FilaCifras[];
  alAgregarAdicional: () => void;
  alCerrarContrato: () => void;
  edicion: ReturnType<typeof useEdicion<Contrato>>;
  alGestionarAnexos: () => void;
  alCambiar: () => void;
  alVerPlantilla: () => void;
  alVerCategorias: () => void;
}) {
  const r = u ? resultadoDe([u], movimientos) : null;
  // Una sola ficha abierta a la vez: detalle o anexos.
  const [abierto, setAbierto] = useState<"detalle" | "anexos" | null>(null);
  const alternar = (que: "detalle" | "anexos") => setAbierto((a) => (a === que ? null : que));

  return (
    <article className="flex flex-col rounded-2xl border border-mist-deep bg-white p-5 lg:p-6">
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <h3 className="font-display text-base font-semibold leading-snug text-ink">{c.nombreCorto || c.nombre}</h3>
          <p className="mt-1 text-xs text-ink-soft">
            {c.nombreCorto && <span className="block">{c.nombre}</span>}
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
          {u && c.vigencia !== "por-comenzar" && c.inicio && ` · ${textoPlazo(u)}`}
        </span>
      </p>

      {u && r && (
        <CifrasDeTarjeta u={u} r={r} notaDelMonto={c.moneda === "UF" && c.montoUf ? `${formatearUf(c.montoUf)} UF a la UF de hoy` : undefined} />
      )}

      <div className="mt-4 flex flex-wrap items-center justify-between gap-2 border-t border-mist pt-3">
        <div className="flex flex-wrap gap-2">
          <Desplegar abierto={abierto === "detalle"} onClick={() => alternar("detalle")}>Detalle</Desplegar>
          <Desplegar abierto={abierto === "anexos"} onClick={() => alternar("anexos")}>
            Anexos{c.anexos > 0 ? ` (${c.anexos})` : ""}
          </Desplegar>
          <BotonTarjeta onClick={alAgregarAdicional}>Agregar adicional</BotonTarjeta>
          <BotonTarjeta onClick={alCerrarContrato}>Cerrar contrato</BotonTarjeta>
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

      {abierto === "detalle" && u && r && (
        <div className="mt-3 rounded-xl bg-mist/40 p-4">
          <CifrasUnidad u={u} r={r} />
        </div>
      )}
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
