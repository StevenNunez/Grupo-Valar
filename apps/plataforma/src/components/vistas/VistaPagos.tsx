"use client";

import { mensajeParaPersona } from "@/lib/errores";

import { useFiltro } from "@/lib/vista-guardada";
import { useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { useAvisoParecidos } from "../ui/AvisoParecidos";
import { Chip, type Tono } from "../ui/Chip";
import { Boton as BotonBase } from "../ui/Boton";
import {
  CampoFecha,
  CampoTexto,
  Campos,
  Dialogo,
  Pie,
  useFormulario,
} from "../ui/Formulario";
import { Buscador, coincide } from "../ui/Buscador";
import { Tabla, Total, type Columna } from "../ui/Tabla";
import { Contenido, Encabezado, Filtro, Panel, Resumen } from "../ui/Vista";
import { BotonImprimir, Impresion } from "../ui/Impresion";
import { CuadroDePago } from "../CuadroDePago";
import { CicloOrden } from "../CicloOrden";
import { FacturasSii } from "../FacturasSii";
import { PagosDeFactura } from "../PagosDeFactura";
import { ParametrosDePago } from "../ParametrosDePago";
import { PagosMensuales } from "../PagosMensuales";
import { PagosPorRevisar } from "../PagosPorRevisar";
import { cargarPagosPorRevisar, type PagoPorRevisar } from "@/lib/pagos-por-revisar";
import { useConsulta } from "@/lib/consulta";
import { formatearFecha, formatearMonto, formatearPesos } from "@/lib/formato";
import { formatearRut } from "@/lib/abastecimiento";
import { cargarOrden } from "@/lib/ordenes";
import { usePuede } from "@/lib/sesion";
import {
  armarNomina,
  atrasoDeCobro,
  cambiarEstadoPago,
  cargarCuentasPorPagar,
  cargarFlujoDePagos,
  cargarParametrosPago,
  cambiarFechaDePago,
  marcarPagada,
  montoAPagar,
  nombreEstadoCuenta,
  pagarProximaCuota,
  nombreEstadoDocumento,
  programarPago,
  proximasFechasDePago,
  registrarFactura,
  type CuentaPorPagar,
  type EstadoDocumento,
  type ParametrosPago,
  type ProveedorPorPagar,
} from "@/lib/pagos";

/**
 * Pagos a proveedores.
 *
 * Es la planilla semanal de Valar, con su misma regla: **sin factura no se
 * paga**. Lo que se le debe a un proveedor aparece igual —una OC emitida es
 * plata comprometida— pero separado en dos columnas, exigible y bloqueado,
 * porque son dos conversaciones distintas: una con el banco y otra con el
 * proveedor, para que mande la factura.
 *
 * El tope semanal avisa y no impide. Una factura grande y vencida se paga
 * igual; lo que no puede pasar es que la semana se pase de $20 millones sin
 * que nadie lo note.
 */

const tonos: Record<EstadoDocumento, Tono> = {
  vencido: "critico",
  por_vencer: "aviso",
  pendiente: "info",
  no_facturado: "neutro",
  retenido: "aviso",
  pagado: "bueno",
  anulado: "neutro",
};

type Datos = {
  cuentas: CuentaPorPagar[];
  proveedores: ProveedorPorPagar[];
  parametros: ParametrosPago;
  /** Pagado de más o sin factura (0169), también los ya resueltos. */
  porRevisar: PagoPorRevisar[];
};

async function cargar(): Promise<Datos> {
  const [cuentas, proveedores, parametros, porRevisar] = await Promise.all([
    cargarCuentasPorPagar(),
    cargarFlujoDePagos(),
    cargarParametrosPago(),
    cargarPagosPorRevisar(),
  ]);
  return { cuentas, proveedores, parametros, porRevisar };
}

type Pestana = "vencimiento" | "proveedor" | "semana" | "sii" | "revisar";

const pestanasFijas: { id: Pestana; titulo: string }[] = [
  { id: "vencimiento", titulo: "Por vencimiento" },
  { id: "proveedor", titulo: "Por proveedor" },
  { id: "semana", titulo: "Cuadro de la semana" },
  { id: "sii", titulo: "Facturas del SII" },
];

export function VistaPagos() {
  const { estado, recargar } = useConsulta<Datos>(cargar);
  const puedeParametros = usePuede("parametros.editar");
  const puedeProgramarPagos = usePuede("pagos.programar");
  const [editandoParametros, setEditandoParametros] = useState(false);
  const [viendoMensuales, setViendoMensuales] = useState(false);

  return (
    <>
      <Encabezado
        titulo="Pagos a proveedores"
        descripcion="Lo que se le debe a cada proveedor y qué se paga esta semana. Una línea sin factura registrada aparece, pero no se paga: es la regla con la que Valar ya trabaja."
        acciones={
          estado.estado === "listo" && (
            <div className="flex flex-wrap gap-2">
              <button type="button" onClick={() => setViendoMensuales(true)}
                className="rounded-full border border-mist-deep px-5 py-2.5 text-sm font-semibold text-ink hover:border-ink">
                Pagos mensuales
              </button>
              {puedeParametros && (
                <button type="button" onClick={() => setEditandoParametros(true)}
                  className="rounded-full border border-mist-deep px-5 py-2.5 text-sm font-semibold text-ink hover:border-ink">
                  Parámetros
                </button>
              )}
            </div>
          )
        }
      />
      {editandoParametros && estado.estado === "listo" && (
        <ParametrosDePago parametros={estado.datos.parametros} alCerrar={() => setEditandoParametros(false)} alGuardado={recargar} />
      )}
      {viendoMensuales && <PagosMensuales puedeEditar={puedeProgramarPagos} alCerrar={() => setViendoMensuales(false)} />}

      <Contenido consulta={estado}>
        {(datos) => <Tablero datos={datos} recargar={recargar} />}
      </Contenido>
    </>
  );
}

function Tablero({ datos, recargar }: { datos: Datos; recargar: () => void }) {
  const [pestana, setPestana] = useFiltro<Pestana>("pagos:pestana", "vencimiento");
  const [facturando, setFacturando] = useState<CuentaPorPagar | null>(null);
  /* La orden abierta desde «Por revisar». */
  const [viendoOrden, setViendoOrden] = useState<{ id: string; modo: "ver" | "facturar" } | null>(null);
  const sinResolver = datos.porRevisar.filter((c) => !c.resuelto);
  const deMas = sinResolver.filter((c) => c.tipo === "de_mas");
  const sinFactura = sinResolver.filter((c) => c.tipo === "sin_factura");
  const pestanas: { id: Pestana; titulo: string }[] = [
    ...pestanasFijas,
    { id: "revisar", titulo: sinResolver.length > 0 ? `Por revisar (${sinResolver.length})` : "Por revisar" },
  ];
  /* El correo de alerta llega con ?vista=revisar. */
  useEffect(() => {
    const url = new URL(window.location.href);
    if (url.searchParams.get("vista") !== "revisar") return;
    setPestana("revisar");
    url.searchParams.delete("vista");
    window.history.replaceState(null, "", url);
  }, [setPestana]);
  const emiteOrdenes = usePuede("ordenes.emitir");
  const cargaGestion = usePuede("gestion.editar");
  const puedeCargarSii = emiteOrdenes || cargaGestion;
  const [imprimiendo, setImprimiendo] = useState(false);

  const fechas = useMemo(
    () => proximasFechasDePago(datos.parametros.diaPagoSemanal),
    [datos.parametros.diaPagoSemanal],
  );
  const [semana, setSemana] = useState(fechas[0]);

  const abiertas = datos.cuentas.filter(
    (c) => c.estadoDocumento !== "pagado" && c.estadoDocumento !== "anulado",
  );
  const vencido = suma(abiertas.filter((c) => c.estadoDocumento === "vencido"));
  const porVencer = suma(abiertas.filter((c) => c.estadoDocumento === "por_vencer"));
  const bloqueado = suma(abiertas.filter((c) => c.estadoDocumento === "no_facturado"));
  const sinFacturaVencidas = abiertas.filter((c) => (atrasoDeCobro(c) ?? 0) > 0).length;
  /* Lo agendado para esa fecha y todavía sin pagar: el cuadro de la semana es
     lo que hay que transferir, no un histórico de lo que ya se transfirió. */
  const deLaSemana = datos.cuentas.filter(
    (c) =>
      c.fechaPagoProgramada === semana &&
      c.estadoDocumento !== "pagado" &&
      c.estadoDocumento !== "anulado",
  );

  if (datos.cuentas.length === 0 && datos.porRevisar.length === 0) {
    return (
      <div className="rounded-2xl border border-dashed border-mist-deep bg-white p-10 text-center">
        <p className="font-display text-lg font-semibold text-ink">
          No hay nada pendiente de pago
        </p>
        <p className="mx-auto mt-2 max-w-lg text-sm leading-relaxed text-ink-soft">
          Acá van a aparecer las facturas de proveedor por pagar y las órdenes emitidas
          que todavía no facturan. Se llena solo a medida que se emiten órdenes.
        </p>
      </div>
    );
  }

  return (
    <>
      <Resumen
        datos={[
          {
            etiqueta: "Vencido",
            valor: formatearMonto(vencido),
            nota: "Pasó su fecha y sigue impago",
            acento: vencido > 0 ? "critico" : "bueno",
          },
          {
            etiqueta: "Por vencer",
            valor: formatearMonto(porVencer),
            nota: `Dentro de ${datos.parametros.diasAlertaVencimiento} días`,
            acento: porVencer > 0 ? "aviso" : undefined,
          },
          {
            etiqueta: "Bloqueado sin factura",
            valor: formatearMonto(bloqueado),
            nota: sinFacturaVencidas > 0
              ? `${sinFacturaVencidas} ${sinFacturaVencidas === 1 ? "orden" : "órdenes"} vencida${sinFacturaVencidas === 1 ? "" : "s"} sin factura: pide la factura o págala sin factura en la nómina`
              : "Comprometido, todavía no pagable",
            acento: sinFacturaVencidas > 0 ? "critico" : bloqueado > 0 ? "aviso" : undefined,
          },
          {
            etiqueta: `Programado al ${formatearFecha(semana)}`,
            valor: formatearMonto(sumaSemana(deLaSemana)),
            nota: `Tope semanal ${formatearMonto(datos.parametros.topeSemanal)}`,
            acento:
              sumaSemana(deLaSemana) > datos.parametros.topeSemanal ? "critico" : undefined,
          },
        ]}
      />

      {sinResolver.length > 0 && pestana !== "revisar" && (
        <button type="button" onClick={() => setPestana("revisar")}
          className={`mb-6 flex w-full flex-wrap items-center justify-between gap-2 rounded-2xl px-5 py-3.5 text-left text-sm font-medium hover:brightness-95 ${deMas.length > 0 ? "bg-peligro-suave text-peligro" : "bg-alerta-suave text-alerta"}`}>
          <span>
            {[
              deMas.length > 0 && `${deMas.length} ${deMas.length === 1 ? "pago" : "pagos"} de más por ${formatearPesos(deMas.reduce((t, c) => t + c.monto, 0))}`,
              sinFactura.length > 0 && `${sinFactura.length} ${sinFactura.length === 1 ? "orden pagada" : "órdenes pagadas"} sin factura por ${formatearPesos(sinFactura.reduce((t, c) => t + c.monto, 0))}`,
            ].filter(Boolean).join(" · ")}
          </span>
          <span className="font-semibold">Revisar →</span>
        </button>
      )}

      {pestana === "revisar" && (
        <PagosPorRevisar
          casos={datos.porRevisar}
          filtros={<Filtro etiqueta="Vista" opciones={pestanas} valor={pestana} alCambiar={setPestana} />}
          alVerOrden={(id, modo) => setViendoOrden({ id, modo })}
          alCambiar={recargar}
        />
      )}
      {viendoOrden && (
        <FacturaDeOrden ordenId={viendoOrden.id} modo={viendoOrden.modo} alCerrar={() => setViendoOrden(null)} alCambiar={recargar} />
      )}

      {pestana === "vencimiento" && (
        <PorVencimiento
          datos={datos}
          pestanas={pestanas}
          semana={semana}
          fechas={fechas}
          alCambiarSemana={setSemana}
          pestana={pestana}
          alCambiarPestana={setPestana}
          alFacturar={setFacturando}
          recargar={recargar}
        />
      )}

      {pestana === "proveedor" && (
        <Panel
          titulo="Por proveedor"
          nota="Lo exigible es lo que tiene factura. Lo bloqueado espera que el proveedor la mande."
          filtros={
            <Filtro
              etiqueta="Vista"
              opciones={pestanas}
              valor={pestana}
              alCambiar={setPestana}
            />
          }
        >
          <Tabla
            columnas={columnasProveedor}
            filas={datos.proveedores}
            claveDe={(p) => p.clave}
            vacio="Sin deuda con proveedores."
            pie={
              <>
                <Total>Total</Total>
                <Total derecha>
                  {formatearMonto(datos.proveedores.reduce((t, p) => t + p.exigible, 0))}
                </Total>
                <Total derecha>
                  {formatearMonto(datos.proveedores.reduce((t, p) => t + p.bloqueado, 0))}
                </Total>
                <Total derecha>
                  {formatearMonto(datos.proveedores.reduce((t, p) => t + p.pendienteTotal, 0))}
                </Total>
                <Total />
              </>
            }
          />
        </Panel>
      )}

      {pestana === "semana" && (
        <Panel
          titulo={`Cuadro de pago · ${formatearFecha(semana)}`}
          nota={
            sumaSemana(deLaSemana) > datos.parametros.topeSemanal
              ? `Se pasa ${formatearPesos(sumaSemana(deLaSemana) - datos.parametros.topeSemanal)} del tope semanal.`
              : `${formatearPesos(datos.parametros.topeSemanal - sumaSemana(deLaSemana))} disponibles bajo el tope.`
          }
          filtros={
            <div className="flex flex-wrap items-center gap-2">
              <SelectorSemana fechas={fechas} valor={semana} alCambiar={setSemana} />
              <BotonImprimir onClick={() => setImprimiendo(true)}>Cuadro PDF</BotonImprimir>
              <Filtro
                etiqueta="Vista"
                opciones={pestanas}
                valor={pestana}
                alCambiar={setPestana}
              />
            </div>
          }
        >
          <Semana lineas={deLaSemana} recargar={recargar} semana={semana} />
        </Panel>
      )}

      {pestana === "sii" && (
        <FacturasSii
          cuentas={datos.cuentas}
          puedeCargar={puedeCargarSii}
          alCambiarPagos={recargar}
          selectorDeVista={<Filtro etiqueta="Vista" opciones={pestanas} valor={pestana} alCambiar={setPestana} />}
        />
      )}

      {facturando?.origen === "orden" && facturando.ordenId && (
        <FacturaDeOrden
          ordenId={facturando.ordenId}
          alCerrar={() => setFacturando(null)}
          alCambiar={recargar}
        />
      )}

      {facturando && facturando.origen !== "orden" && (
        <DialogoFactura
          linea={facturando}
          plazoPorDefecto={datos.parametros.plazoPagoDias}
          alCerrar={() => setFacturando(null)}
          alGuardado={recargar}
        />
      )}

      {imprimiendo && (
        <Impresion titulo={`Cuadro de pago · ${formatearFecha(semana)}`} alCerrar={() => setImprimiendo(false)}>
          <CuadroDePago
            fecha={semana}
            lineas={deLaSemana}
            nomina={armarNomina(deLaSemana)}
            tope={datos.parametros.topeSemanal}
          />
        </Impresion>
      )}
    </>
  );
}

/* ── Por vencimiento ──────────────────────────────────────────────────────── */

type FiltroEstado = "abiertas" | "vencidas" | "sin_factura" | "programadas" | "todas";

const filtrosEstado: { id: FiltroEstado; titulo: string }[] = [
  { id: "abiertas", titulo: "Abiertas" },
  { id: "vencidas", titulo: "Vencidas" },
  { id: "sin_factura", titulo: "Sin factura" },
  { id: "programadas", titulo: "Programadas" },
  { id: "todas", titulo: "Todas" },
];

function PorVencimiento({
  datos,
  pestanas,
  semana,
  fechas,
  alCambiarSemana,
  pestana,
  alCambiarPestana,
  alFacturar,
  recargar,
}: {
  datos: Datos;
  pestanas: { id: Pestana; titulo: string }[];
  semana: string;
  fechas: string[];
  alCambiarSemana: (v: string) => void;
  pestana: Pestana;
  alCambiarPestana: (v: Pestana) => void;
  alFacturar: (linea: CuentaPorPagar) => void;
  recargar: () => void;
}) {
  const [filtro, setFiltro] = useFiltro<FiltroEstado>("pagos:estado", "abiertas");
  const puedeProgramar = usePuede("pagos.programar");
  const puedeMarcar = usePuede("pagos.marcar");
  const [trabajando, setTrabajando] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [texto, setTexto] = useState("");
  /** La factura cuyos pagos en cuotas se están viendo. */
  const [conPagos, setConPagos] = useState<CuentaPorPagar | null>(null);
  /* Pagar pide el día en que se transfirió: puede ser anterior a hoy. */
  const [pagando, setPagando] = useState<{ linea: CuentaPorPagar; corrigiendo: boolean } | null>(null);

  const visibles = useMemo(() => {
    const cs = datos.cuentas;
    let r = cs;
    if (filtro === "vencidas") r = cs.filter((c) => c.estadoDocumento === "vencido");
    else if (filtro === "sin_factura") r = cs.filter((c) => c.estadoDocumento === "no_facturado");
    else if (filtro === "programadas") r = cs.filter((c) => c.fechaPagoProgramada !== null);
    else if (filtro === "abiertas")
      r = cs.filter((c) => c.estadoDocumento !== "pagado" && c.estadoDocumento !== "anulado");

    /* Busca en el N° de la OC, el proveedor, su RUT, el documento y el detalle. */
    return r.filter((c) => coincide(texto, [c.ordenNumero, c.ordenId, c.proveedor, c.rut, c.documento, c.detalle, c.contratoId, c.contrato]));
  }, [datos.cuentas, filtro, texto]);

  async function accion(id: string, hacer: () => Promise<void>) {
    setError(null);
    setTrabajando(id);
    try {
      await hacer();
      recargar();
    } catch (e) {
      setError(mensajeParaPersona(e, "VistaPagos"));
    } finally {
      setTrabajando(null);
    }
  }

  return (
    <Panel
      titulo="Cuentas por pagar"
      nota={`${visibles.length} de ${datos.cuentas.length} líneas · se programa para el ${formatearFecha(semana)}`}
      filtros={
        <div className="flex flex-wrap items-center gap-2">
          <SelectorSemana fechas={fechas} valor={semana} alCambiar={alCambiarSemana} />
          <Filtro etiqueta="Estado" opciones={filtrosEstado} valor={filtro} alCambiar={setFiltro} />
          <Filtro
            etiqueta="Vista"
            opciones={pestanas}
            valor={pestana}
            alCambiar={alCambiarPestana}
          />
        </div>
      }
    >
      {error && (
        <p role="alert" className="mx-6 mt-5 rounded-xl bg-peligro-suave px-4 py-3 text-sm font-medium text-peligro lg:mx-8">
          {error}
        </p>
      )}

      <Buscador valor={texto} alCambiar={setTexto} etiqueta="Buscar cuentas por pagar" placeholder="Buscar por N° de OC, proveedor, RUT, factura o contrato…" />

      <Tabla
        columnas={columnasLinea({ semana, trabajando, accion, alFacturar, alPagos: setConPagos, alPagar: (linea, corrigiendo) => setPagando({ linea, corrigiendo }), puedeProgramar, puedeMarcar })}
        filas={visibles}
        claveDe={(c) => c.id}
        vacio={texto.trim() ? "Ninguna cuenta coincide con la búsqueda." : "Nada en este estado."}
        pie={
          <>
            <Total>Total</Total>
            <Total />
            <Total />
            <Total derecha>{formatearMonto(suma(visibles))}</Total>
            <Total />
            <Total />
          </>
        }
      />
      {pagando && pagando.linea.compraId && (
        <DialogoPagar
          linea={pagando.linea}
          corrigiendo={pagando.corrigiendo}
          alCerrar={() => setPagando(null)}
          alConfirmar={async (fecha, referencia) => {
            const compraId = pagando.linea.compraId as string;
            if (pagando.corrigiendo) await cambiarFechaDePago(compraId, fecha);
            else if (pagando.linea.cuotas > 0) await pagarProximaCuota(compraId, fecha, referencia);
            else await marcarPagada(compraId, fecha);
            setPagando(null);
            recargar();
          }}
        />
      )}
      {conPagos && conPagos.compraId && (
        <PagosDeFactura
          linea={conPagos}
          fechas={fechas}
          umbral={datos.parametros.umbralCuotas}
          puedeProgramar={puedeProgramar}
          puedeMarcar={puedeMarcar}
          alCerrar={() => setConPagos(null)}
          alCambiar={recargar}
        />
      )}
    </Panel>
  );
}

function columnasLinea({
  semana,
  trabajando,
  accion,
  alFacturar,
  puedeProgramar,
  puedeMarcar,
  alPagos,
  alPagar,
}: {
  semana: string;
  trabajando: string | null;
  /** Abrir los pagos en cuotas de una factura. */
  alPagos: (linea: CuentaPorPagar) => void;
  /** Pedir el día del pago (o, con `corrigiendo`, cambiar el de una factura ya pagada). */
  alPagar: (linea: CuentaPorPagar, corrigiendo: boolean) => void;
  /** Registrar la factura y agendarla en una semana. */
  puedeProgramar: boolean;
  /** Retener, soltar y dar por pagada. */
  puedeMarcar: boolean;
  accion: (id: string, hacer: () => Promise<void>) => Promise<void>;
  alFacturar: (linea: CuentaPorPagar) => void;
}): Columna<CuentaPorPagar>[] {
  return [
    {
      clave: "proveedor",
      titulo: "Proveedor",
      encabezado: true,
      celda: (c) => (
        <>
          <span className="block font-semibold text-ink">{c.proveedor}</span>
          <span className="mt-0.5 block text-xs text-ink-soft">
            {formatearRut(c.rut)} · {c.contrato}
          </span>
        </>
      ),
    },
    {
      clave: "documento",
      titulo: "Documento",
      celda: (c) => (
        <>
          <span className="block text-ink">
            {c.origen === "servicio"
              ? `Servicio · ${c.documento ?? "sin documento"}`
              : c.origen === "oficina"
                ? `Oficina Central · ${c.documento ?? "gasto al contado"}`
                : c.documento ? `Factura ${c.documento}` : "Sin factura"}
          </span>
          <span className="mt-0.5 block text-xs text-ink-soft">
            {c.ordenNumero ? `${c.ordenNumero} · ` : ""}
            {c.detalle.slice(0, 46)}
          </span>
        </>
      ),
    },
    {
      clave: "vencimiento",
      titulo: "Vence",
      celda: (c) =>
        c.vencimiento ? (
          <>
            <span className="block text-ink">{formatearFecha(c.vencimiento)}</span>
            <span className="mt-0.5 block text-xs text-ink-soft">
              {c.diasParaVencer === null
                ? ""
                : c.diasParaVencer < 0
                  ? `${Math.abs(c.diasParaVencer)} días de atraso`
                  : `en ${c.diasParaVencer} días`}
            </span>
          </>
        ) : (
          (() => {
            const atraso = atrasoDeCobro(c);
            if (atraso === null) {
              return (
                <>
                  <span className="block text-ink-soft">—</span>
                  <span className="mt-0.5 block text-xs text-alerta">{c.diasSinFacturar ?? 0} días sin facturar</span>
                </>
              );
            }
            // Fecha desde la que el proveedor ya puede cobrar: hoy menos el atraso.
            const desde = sumarDias(new Date().toISOString().slice(0, 10), -atraso);
            return (
              <>
                <span className="block text-ink">{formatearFecha(desde)} <span className="text-xs text-ink-soft">(estimado)</span></span>
                <span className={`mt-0.5 block text-xs ${atraso > 0 ? "font-semibold text-peligro" : "text-alerta"}`}>
                  {atraso > 0 ? `Sin factura · ${atraso} días de atraso` : atraso === 0 ? "Sin factura · cobra desde hoy" : `Sin factura · cobra en ${-atraso} días`}
                </span>
              </>
            );
          })()
        ),
    },
    {
      clave: "monto",
      titulo: "Monto",
      derecha: true,
      celda: (c) =>
        c.pagado > 0 && c.estadoDocumento !== "pagado" ? (
          <>
            <span className="block font-semibold text-ink">{formatearMonto(c.saldo)}</span>
            <span className="mt-0.5 block text-xs text-ink-soft">
              de {formatearMonto(c.total)} · pagado {formatearMonto(c.pagado)}
            </span>
          </>
        ) : (
          <span className="font-semibold text-ink">{formatearMonto(c.total)}</span>
        ),
    },
    {
      clave: "estado",
      titulo: "Estado",
      celda: (c) => (
        <>
          <Chip tono={(atrasoDeCobro(c) ?? 0) > 0 ? "critico" : tonos[c.estadoDocumento]}>
            {(atrasoDeCobro(c) ?? 0) > 0 ? "Vencida sin factura" : nombreEstadoDocumento[c.estadoDocumento]}
          </Chip>
          {/* 0161: una OC por vencer o vencida se puede pagar antes de su factura. */}
          {c.origen === "orden" && (c.porAnticipar ?? 0) > 0 && c.estadoDocumento !== "pagado" && (
            <Link
              href="/abastecimiento/pagos/nominas/"
              className="mt-1 block text-xs font-semibold text-cyan-deep underline-offset-2 hover:underline"
            >
              Pagar sin factura en la nómina →
            </Link>
          )}
          {c.cuotas > 0 && c.cuotaNumero !== null && (
            <span className="mt-1 block text-xs text-ink-soft">
              Cuota {c.cuotaNumero} de {c.cuotas} · {formatearMonto(c.cuotaMonto ?? 0)}
            </span>
          )}
          {c.fechaPagoProgramada && (
            <span className="mt-1 block text-xs text-ink-soft">
              Programado {formatearFecha(c.fechaPagoProgramada)}
            </span>
          )}
          {c.estadoCuenta !== "creada" && c.aptoParaPago && (
            <span className="mt-1 block text-xs text-alerta">
              {nombreEstadoCuenta[c.estadoCuenta]}
            </span>
          )}
        </>
      ),
    },
    {
      clave: "acciones",
      titulo: "",
      derecha: true,
      celda: (c) => {
        const ocupado = trabajando === c.id;

        /* Un servicio (0143) se registra y corrige en Egresos → Servicios y se
           paga entero por la nómina: acá no lleva las acciones de una factura
           (cuotas, retener, registrar factura). */
        /* Un egreso de Oficina Central (0146), igual: se corrige en Oficina Central. */
        if (c.origen === "servicio" || c.origen === "oficina") {
          return c.estadoDocumento === "pagado" ? (
            <span className="text-xs text-ink-soft">{formatearFecha(c.fechaPago)}</span>
          ) : (
            <span className="text-xs text-ink-soft">Se paga en la nómina</span>
          );
        }

        if (!c.documento) {
          /* Una compra directa sin documento también se paga en partes por fuera. */
          const pagos = c.compraId && (puedeMarcar || c.cuotas > 0) && (
            <Boton secundario disabled={ocupado} onClick={() => alPagos(c)}>Pagos</Boton>
          );
          if (!puedeProgramar) return pagos || <span className="text-xs text-ink-soft">Sin factura</span>;
          return (
            <div className="flex items-center justify-end gap-2">
              {pagos}
              <Boton onClick={() => alFacturar(c)} disabled={ocupado}>
                Registrar factura
              </Boton>
            </div>
          );
        }

        if (c.estadoDocumento === "pagado") {
          return (
            <div className="flex items-center justify-end gap-2">
              <span className="text-xs text-ink-soft">{formatearFecha(c.fechaPago)}</span>
              {c.cuotas === 0 && c.compraId && puedeMarcar && (
                <Boton secundario disabled={ocupado} onClick={() => alPagar(c, true)}>Cambiar fecha</Boton>
              )}
              {c.cuotas > 0 ? (
                <Boton secundario disabled={ocupado} onClick={() => alPagos(c)}>Ver pagos</Boton>
              ) : (
                /* Se dio por pagada entera pero en realidad se pagó en partes: anotar los pagos la reabre por su saldo. */
                c.compraId && puedeMarcar && <Boton secundario disabled={ocupado} onClick={() => alPagos(c)}>Pagó en partes</Boton>
              )}
            </div>
          );
        }

        if (!c.compraId) return null;
        const compraId = c.compraId;

        /* Retenida: la factura existe pero hay una razón para no pagarla —una
           diferencia, un respaldo que falta—. Sale de la lista de exigibles sin
           desaparecer, que es lo que pasaba cuando esto se resolvía borrándola. */
        if (c.estadoDocumento === "retenido") {
          if (!puedeMarcar) return null;
          return (
            <Boton
              secundario
              disabled={ocupado}
              onClick={() => accion(c.id, () => cambiarEstadoPago(compraId, "pendiente"))}
            >
              Soltar
            </Boton>
          );
        }

        return (
          <div className="flex items-center justify-end gap-2">
            {puedeMarcar && (
            <Boton
              secundario
              disabled={ocupado}
              onClick={() => accion(c.id, () => cambiarEstadoPago(compraId, "retenida"))}
            >
              Retener
            </Boton>
            )}
            {puedeProgramar && (
            <>
            {c.fechaPagoProgramada === semana ? (
              <Boton
                secundario
                disabled={ocupado}
                onClick={() => accion(c.id, () => programarPago(compraId, null))}
              >
                Quitar
              </Boton>
            ) : (
              <Boton
                secundario
                disabled={ocupado}
                onClick={() => accion(c.id, () => programarPago(compraId, semana))}
              >
                Programar
              </Boton>
            )}
            </>
            )}
            {/* Abonos hechos por fuera (cualquier monto) y, desde el umbral, el plan de cuotas. */}
            {(puedeProgramar || puedeMarcar) && (
              <Boton secundario disabled={ocupado} onClick={() => alPagos(c)}>
                {c.cuotas > 0 ? `Pagos (${c.cuotas})` : "Pagos"}
              </Boton>
            )}
            {puedeMarcar && (
            <Boton
              disabled={ocupado}
              onClick={() => alPagar(c, false)}
            >
              {c.cuotas > 0 ? `Pagar cuota ${c.cuotaNumero ?? ""}`.trim() : "Pagar"}
            </Boton>
            )}
          </div>
        );
      },
    },
  ];
}

/* ── El día del pago ──────────────────────────────────────────────────────── */

/**
 * «Pagar» no da por hecho que se pagó hoy: la transferencia pudo hacerse hace
 * días y se anota ahora. Sin el día real, después no cuadra con el banco.
 */
function DialogoPagar({ linea, corrigiendo, alCerrar, alConfirmar }: {
  linea: CuentaPorPagar;
  corrigiendo: boolean;
  alCerrar: () => void;
  alConfirmar: (fecha: string, referencia: string) => Promise<void>;
}) {
  const hoy = new Date().toISOString().slice(0, 10);
  const enCuotas = linea.cuotas > 0 && !corrigiendo;
  const f = useFormulario({ fecha: corrigiendo ? linea.fechaPago ?? hoy : hoy, referencia: "" });
  return (
    <Dialogo abierto alCerrar={alCerrar}
      titulo={corrigiendo ? `Fecha de pago · factura ${linea.documento ?? ""}` : enCuotas ? `Pagar cuota ${linea.cuotaNumero ?? ""} · factura ${linea.documento ?? ""}` : `Pagar factura ${linea.documento ?? ""}`}
      descripcion={corrigiendo ? "Cambia el día en que se transfirió, para que cuadre con el banco." : "Indica el día en que se hizo la transferencia: puede ser anterior a hoy."}>
      <form onSubmit={(e) => {
        e.preventDefault();
        if (!f.datos.fecha) return f.setError("Indica el día del pago.");
        if (f.datos.fecha > hoy) return f.setError("El día del pago no puede ser futuro.");
        void f.enviar(() => alConfirmar(f.datos.fecha, f.datos.referencia), () => undefined);
      }}>
        <Campos>
          <CampoFecha etiqueta="Día del pago" requerido {...f.campo("fecha")} />
          {enCuotas && <CampoTexto etiqueta="N° de transferencia (opcional)" {...f.campo("referencia")} />}
        </Campos>
        <Pie error={f.error} guardando={f.guardando} alCancelar={alCerrar} textoGuardar={corrigiendo ? "Guardar fecha" : "Confirmar pago"} />
      </form>
    </Dialogo>
  );
}

/** Lo mismo para toda la semana: una sola fecha real para todas las transferencias. */
function DialogoPagarTodo({ cantidad, semana, alCerrar, alConfirmar }: {
  cantidad: number;
  semana: string;
  alCerrar: () => void;
  alConfirmar: (fecha: string) => Promise<void>;
}) {
  const hoy = new Date().toISOString().slice(0, 10);
  // La semana programada puede ser futura; el pago real no.
  const f = useFormulario({ fecha: semana > hoy ? hoy : semana });
  return (
    <Dialogo abierto alCerrar={alCerrar} titulo={`Marcar ${cantidad} como pagadas`}
      descripcion="Indica el día en que se hicieron las transferencias: puede ser anterior a hoy. Las facturas en cuotas pagan su próxima cuota.">
      <form onSubmit={(e) => {
        e.preventDefault();
        if (!f.datos.fecha) return f.setError("Indica el día del pago.");
        if (f.datos.fecha > hoy) return f.setError("El día del pago no puede ser futuro.");
        void f.enviar(() => alConfirmar(f.datos.fecha), () => undefined);
      }}>
        <Campos>
          <CampoFecha etiqueta="Día del pago" requerido {...f.campo("fecha")} />
        </Campos>
        <Pie error={f.error} guardando={f.guardando} alCancelar={alCerrar} textoGuardar="Confirmar pagos" />
      </form>
    </Dialogo>
  );
}

/* ── Por proveedor ────────────────────────────────────────────────────────── */

const columnasProveedor: Columna<ProveedorPorPagar>[] = [
  {
    clave: "proveedor",
    titulo: "Proveedor",
    encabezado: true,
    celda: (p) => (
      <>
        <span className="block font-semibold text-ink">{p.proveedor}</span>
        <span className="mt-0.5 block text-xs text-ink-soft">
          {formatearRut(p.rut)} · {p.lineas} {p.lineas === 1 ? "línea" : "líneas"}
        </span>
      </>
    ),
  },
  {
    clave: "exigible",
    titulo: "Exigible",
    derecha: true,
    celda: (p) => <span className="font-semibold text-ink">{formatearMonto(p.exigible)}</span>,
  },
  {
    clave: "bloqueado",
    titulo: "Sin factura",
    derecha: true,
    celda: (p) => <span className="text-ink-soft">{formatearMonto(p.bloqueado)}</span>,
  },
  {
    clave: "pendiente",
    titulo: "Total pendiente",
    derecha: true,
    celda: (p) => <span className="text-ink-soft">{formatearMonto(p.pendienteTotal)}</span>,
  },
  {
    clave: "cuenta",
    titulo: "Cuenta",
    celda: (p) => (
      <>
        <Chip tono={p.estadoCuenta === "creada" ? "bueno" : "aviso"}>
          {nombreEstadoCuenta[p.estadoCuenta]}
        </Chip>
        {p.vencido > 0 && (
          <span className="mt-1 block text-xs text-peligro">
            {formatearMonto(p.vencido)} vencido
          </span>
        )}
      </>
    ),
  },
];

/* ── El cuadro de la semana ───────────────────────────────────────────────── */

function Semana({
  lineas,
  semana,
  recargar,
}: {
  lineas: CuentaPorPagar[];
  semana: string;
  recargar: () => void;
}) {
  const [trabajando, setTrabajando] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const grupos = useMemo(() => agrupar(lineas), [lineas]);
  const puedeMarcar = usePuede("pagos.marcar");

  const [confirmando, setConfirmando] = useState(false);

  async function pagarTodo(fecha: string) {
    setError(null);
    setTrabajando(true);
    try {
      for (const l of lineas) {
        if (!l.compraId) continue;
        // Con plan de cuotas se paga la próxima cuota; la factura se cierra sola al completar el total.
        if (l.cuotas > 0) await pagarProximaCuota(l.compraId, fecha);
        else await marcarPagada(l.compraId, fecha);
      }
      setConfirmando(false);
      recargar();
    } catch (e) {
      setConfirmando(false);
      setError(mensajeParaPersona(e, "VistaPagos"));
    } finally {
      setTrabajando(false);
    }
  }

  if (lineas.length === 0) {
    return (
      <p className="px-6 py-14 text-center text-sm text-ink-soft lg:px-8">
        Nada programado para esta fecha. Se agrega desde «Por vencimiento», con el botón
        Programar de cada línea.
      </p>
    );
  }

  return (
    <>
      {error && (
        <p role="alert" className="mx-6 mt-5 rounded-xl bg-peligro-suave px-4 py-3 text-sm font-medium text-peligro lg:mx-8">
          {error}
        </p>
      )}

      <div className="flex flex-col gap-5 px-6 py-6 lg:px-8">
        {grupos.map((g) => (
          <div key={g.proveedor} className="rounded-xl border border-mist-deep">
            <div className="flex flex-wrap items-center justify-between gap-3 border-b border-mist px-5 py-4">
              <div>
                <p className="font-semibold text-ink">{g.proveedor}</p>
                <p className="mt-0.5 text-xs text-ink-soft">
                  {formatearRut(g.rut)} · {g.banco ?? "Sin banco"}{" "}
                  {g.numeroCuenta ? `· ${g.numeroCuenta}` : ""}
                </p>
              </div>
              <div className="flex items-center gap-3">
                <Chip tono={g.estadoCuenta === "creada" ? "bueno" : "aviso"}>
                  {nombreEstadoCuenta[g.estadoCuenta]}
                </Chip>
                <span className="font-display text-lg font-semibold text-ink">
                  {formatearPesos(g.total)}
                </span>
              </div>
            </div>
            <ul className="divide-y divide-mist">
              {g.lineas.map((l) => (
                <li key={l.id} className="flex flex-wrap items-center gap-3 px-5 py-3 text-sm">
                  <span className="min-w-0 flex-1 text-ink">
                    {l.documento ? `Factura ${l.documento}` : "Sin factura"}
                    <span className="text-ink-soft"> · {l.contrato}</span>
                  </span>
                  <Chip tono={tonos[l.estadoDocumento]}>
                    {nombreEstadoDocumento[l.estadoDocumento]}
                  </Chip>
                  <span className="w-32 text-right font-semibold tabular-nums text-ink">
                    {formatearPesos(montoAPagar(l))}
                  </span>
                </li>
              ))}
            </ul>
          </div>
        ))}

        {puedeMarcar && (
          <div className="flex justify-end">
            <Boton onClick={() => setConfirmando(true)} disabled={trabajando}>
              {trabajando ? "Marcando…" : `Marcar las ${lineas.length} como pagadas`}
            </Boton>
          </div>
        )}
      </div>
      {confirmando && (
        <DialogoPagarTodo cantidad={lineas.length} semana={semana} alCerrar={() => setConfirmando(false)} alConfirmar={pagarTodo} />
      )}
    </>
  );
}

export type GrupoDePago = {
  proveedor: string;
  rut: string | null;
  banco: string | null;
  numeroCuenta: string | null;
  estadoCuenta: CuentaPorPagar["estadoCuenta"];
  total: number;
  lineas: CuentaPorPagar[];
};

/** Una transferencia por proveedor: es como se paga y como se revisa. */
export function agrupar(lineas: CuentaPorPagar[]): GrupoDePago[] {
  const mapa = new Map<string, GrupoDePago>();

  for (const l of lineas) {
    const clave = l.proveedorId ?? l.proveedor;
    const grupo = mapa.get(clave) ?? {
      proveedor: l.proveedor,
      rut: l.rut,
      banco: l.banco,
      numeroCuenta: l.numeroCuenta,
      estadoCuenta: l.estadoCuenta,
      total: 0,
      lineas: [],
    };
    grupo.total += montoAPagar(l);
    grupo.lineas.push(l);
    mapa.set(clave, grupo);
  }

  return [...mapa.values()].sort((a, b) => b.total - a.total);
}

/* ── Registrar la factura ─────────────────────────────────────────────────── */

function DialogoFactura({
  linea,
  plazoPorDefecto,
  alCerrar,
  alGuardado,
}: {
  linea: CuentaPorPagar;
  plazoPorDefecto: number;
  alCerrar: () => void;
  alGuardado: () => void;
}) {
  const hoy = new Date().toISOString().slice(0, 10);
  const plazo = linea.plazoDias || plazoPorDefecto;

  const f = useFormulario({
    documento: "",
    fechaFactura: hoy,
    vencimiento: sumarDias(hoy, plazo),
  });
  /* Antes de guardar, si esta factura ya está cargada en otro lado (0151): solo avisa. */
  const parecidos = useAvisoParecidos();

  return (
    <>
    <Dialogo
      titulo="Registrar factura del proveedor"
      descripcion={`${linea.proveedor} · ${linea.ordenNumero ?? linea.contrato}. Con el número registrado, la línea pasa a ser pagable.`}
      abierto
      alCerrar={alCerrar}
    >
      <form
        onSubmit={(e) => {
          e.preventDefault();
          const documento = [{
            clave: "factura", proveedorId: linea.proveedorId, nombre: linea.proveedor, documento: f.datos.documento,
            total: linea.total, fecha: f.datos.fechaFactura,
          }];
          void parecidos.revisarYGuardar(documento, linea.compraId, () => f.enviar(async () => {
            await registrarFactura(linea.compraId!, {
              documento: f.datos.documento,
              fechaFactura: f.datos.fechaFactura,
              vencimiento: f.datos.vencimiento || null,
            });
          }, () => {
            alGuardado();
            alCerrar();
          }));
        }}
      >
        <Campos>
          <CampoTexto
            etiqueta="N° de factura"
            requerido
            marcador="117249"
            {...f.campo("documento")}
          />
          <CampoFecha
            etiqueta="Fecha de la factura"
            requerido
            ayuda="De acá se cuenta el plazo de pago."
            valor={f.datos.fechaFactura}
            alCambiar={(v) => {
              f.cambiar("fechaFactura", v);
              f.cambiar("vencimiento", sumarDias(v, plazo));
            }}
          />
          <CampoFecha
            etiqueta="Vence"
            ayuda={`${plazo} días desde la factura. Se puede cambiar si se pactó otra cosa.`}
            {...f.campo("vencimiento")}
          />
        </Campos>

        <Pie
          error={f.error}
          guardando={f.guardando || parecidos.revisando}
          alCancelar={alCerrar}
          textoGuardar="Registrar factura"
        />
      </form>
    </Dialogo>
    {parecidos.aviso}
    </>
  );
}

/* ── Piezas chicas ────────────────────────────────────────────────────────── */

function SelectorSemana({
  fechas,
  valor,
  alCambiar,
}: {
  fechas: string[];
  valor: string;
  alCambiar: (v: string) => void;
}) {
  return (
    <label className="flex items-center gap-2 text-xs font-semibold text-ink-soft">
      <span className="uppercase tracking-[0.12em]">Semana</span>
      <select
        value={valor}
        onChange={(e) => alCambiar(e.target.value)}
        className="rounded-full border border-mist-deep bg-white px-4 py-1.5 text-xs font-semibold text-ink"
      >
        {fechas.map((f) => (
          <option key={f} value={f}>
            {formatearFecha(f)}
          </option>
        ))}
      </select>
    </label>
  );
}

function Boton({
  children,
  onClick,
  disabled,
  secundario,
}: {
  children: React.ReactNode;
  onClick: () => unknown;
  disabled?: boolean;
  secundario?: boolean;
}) {
  return (
    <BotonBase variante={secundario ? "secundario" : "primario"} tamano="chico" onClick={onClick} disabled={disabled} className="whitespace-nowrap">
      {children}
    </BotonBase>
  );
}

/** Lo que falta pagar de cada línea (el total menos lo pagado en cuotas). */
const suma = (ls: CuentaPorPagar[]) => ls.reduce((t, l) => t + l.saldo, 0);
/** Lo que hay que transferir esa semana: la próxima cuota de cada plan, o lo que falte de la factura. */
const sumaSemana = (ls: CuentaPorPagar[]) => ls.reduce((t, l) => t + montoAPagar(l), 0);

function sumarDias(iso: string, dias: number) {
  const f = new Date(`${iso}T12:00:00`);
  f.setDate(f.getDate() + dias);
  return f.toISOString().slice(0, 10);
}

/* ── La factura de una OC ─────────────────────────────────────────────────── */

/**
 * La factura que llega contra una OC se registra por líneas: puede cubrir una
 * parte, y la orden puede tener varias. Se abre el ciclo de la orden directo en
 * "Agregar factura", el mismo que se usa desde Compras y desde Órdenes.
 */
function FacturaDeOrden({ ordenId, modo = "facturar", alCerrar, alCambiar }: { ordenId: string; modo?: "ver" | "facturar"; alCerrar: () => void; alCambiar: () => void }) {
  const { estado } = useConsulta(() => cargarOrden(ordenId));
  if (estado.estado === "error") {
    return (
      <Dialogo titulo={modo === "ver" ? "Orden de compra" : "Registrar factura"} abierto alCerrar={alCerrar}>
        <p className="px-6 py-10 text-center text-sm text-peligro">{estado.mensaje}</p>
      </Dialogo>
    );
  }
  if (estado.estado !== "listo") return null;
  return <CicloOrden orden={estado.datos} modoInicial={modo} alCerrar={alCerrar} alCambiar={alCambiar} />;
}
