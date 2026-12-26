"use client";

import Link from "next/link";
import { useMemo, useState } from "react";
import { InformeImprimible } from "./InformeImprimible";
import { FiltrosDashboard, OFICINA, type Alcance, type GrupoContrato, type Periodo } from "./control-de-gestion/FiltrosDashboard";
import { ComposicionDelConsumo, TendenciaDelConsumo } from "./control-de-gestion/GraficosConsumo";
import { TablaUnidades } from "./control-de-gestion/TablaUnidades";
import { ValorUf } from "./control-de-gestion/ValorUf";
import { BotonImprimir, Impresion } from "./ui/Impresion";
import { Contenido, Panel } from "./ui/Vista";
import { SumarActivos, useSumarActivos } from "./control-de-gestion/SumarActivos";
import { cargarCifras, resultadoDe, quedaDe, sumarCifras, textoUtilidadPct, tituloUtilidad, tonoUtilidad, utilidadDe, type DatosCifras, type Resultado } from "@/lib/cifras";
import { useConsulta } from "@/lib/consulta";
import { formatearMonto, mesEnCurso, mesLargo } from "@/lib/formato";
import { cargarResumenOficina, sumarOficina, type MesOficina } from "@/lib/oficina-resumen";
import { useUsuario } from "@/lib/sesion";
import { useVistaGuardada } from "@/lib/vista-guardada";

/**
 * Dashboard de Control de Gestión.
 *
 * Cuatro preguntas, en orden: cuánto se vendió, cuánto se gastó, cuánto queda y
 * en qué contrato. Todo sale de `lib/cifras`, la misma cuenta que usan Contratos
 * y la ficha de cierre.
 */

type Datos = { cifras: DatosCifras; oficina: MesOficina[] };

async function cargar(): Promise<Datos> {
  const [{ unidades, filas }, oficina] = await Promise.all([
    cargarCifras(),
    /* Oficina Central es una línea aparte: si falla o no se tiene acceso, el resto sale igual. */
    cargarResumenOficina().catch(() => [] as MesOficina[]),
  ]);
  return { cifras: { unidades, filas }, oficina };
}

export function ControlDeGestion() {
  const usuario = useUsuario();
  /* Con clave, el Dashboard abre al instante con lo último que se vio y se
     actualiza por detrás: las vistas de las que sale son pesadas. */
  const { estado } = useConsulta<Datos>(cargar, `${usuario.id}:${usuario.empresa}:dashboard-v6`);

  return (
    <>
      <header className="mb-8">
        <h1 className="font-display text-3xl font-semibold text-ink">Dashboard General</h1>
        <p className="mt-2 max-w-2xl text-sm leading-relaxed text-ink-soft">
          Lo vendido, lo gastado y lo que queda de cada contrato. Todas las cifras son netas de IVA y salen de lo que se
          carga en Ingresos y Egresos.
        </p>
      </header>

      <ValorUf />

      <Contenido consulta={estado}>{(datos) => <Tablero datos={datos} />}</Contenido>
    </>
  );
}

function Tablero({ datos }: { datos: Datos }) {
  const { unidades, filas } = datos.cifras;
  /* Lo elegido se recuerda en la pestaña: ir a otra pantalla y volver no
     reinicia el análisis. Vacío = todos los contratos y anexos. */
  const [vista, cambiarVista] = useVistaGuardada<{ periodo: Periodo; alcance: Alcance; seleccion: string[] }>("dashboard-v2", {
    periodo: "fecha",
    alcance: "vigentes",
    seleccion: [],
  });
  const { alcance } = vista;
  const [imprimiendo, setImprimiendo] = useState(false);
  const [conActivos] = useSumarActivos();
  const usuario = useUsuario();

  const enAlcance = useMemo(
    () => unidades.filter((u) => alcance === "todos" || u.cerrado === (alcance === "cerrados")),
    [unidades, alcance],
  );
  const hayOficina = datos.oficina.length > 0;

  const grupos = useMemo(() => {
    const lista: GrupoContrato[] = enAlcance
      .filter((u) => u.anexoId === null)
      .map((u) => ({
        id: u.id,
        nombre: u.nombre,
        anexos: enAlcance.filter((a) => a.contratoId === u.contratoId && a.anexoId !== null).map((a) => ({ id: a.id, nombre: a.nombre })),
      }))
      // Un anexo abierto de un contrato ya cerrado (o al revés) se elige por sí solo (0176).
      .concat(
        enAlcance
          .filter((u) => u.anexoId !== null && !enAlcance.some((c) => c.id === u.contratoId))
          .map((u) => ({ id: u.id, nombre: `${u.nombre} (${u.contrato})`, anexos: [] })),
      )
      .sort((a, b) => a.nombre.localeCompare(b.nombre, "es"));
    if (hayOficina) lista.push({ id: OFICINA, nombre: "Oficina Central", anexos: [] });
    return lista;
  }, [enAlcance, hayOficina]);

  const seleccion = vista.seleccion.filter((id) => id === OFICINA || enAlcance.some((u) => u.id === id));
  const elegidas = seleccion.filter((id) => id !== OFICINA);
  const soloOficina = seleccion.length > 0 && elegidas.length === 0;
  const conOficina = hayOficina && (seleccion.length === 0 || seleccion.includes(OFICINA));
  const visibles = soloOficina ? [] : enAlcance.filter((u) => elegidas.length === 0 || elegidas.includes(u.id));
  const ids = new Set(visibles.map((u) => u.id));
  const filasVisibles = filas.filter((f) => ids.has(f.unidadId));

  /* Solo se ofrecen meses con movimiento; el que está corriendo también. */
  const meses = useMemo(
    () =>
      [...new Set([...filas.map((f) => f.periodo), ...datos.oficina.map((m) => m.periodo), mesEnCurso()])]
        .filter(Boolean)
        .sort()
        .reverse()
        .map((p) => ({ id: `mes:${p}` as Periodo, titulo: p === mesEnCurso() ? `${mesLargo(p)} · en curso` : mesLargo(p) })),
    [filas, datos.oficina],
  );
  const periodo = meses.some((m) => m.id === vista.periodo) ? vista.periodo : "fecha";
  const mes = periodo === "fecha" ? null : periodo.slice(4);

  const r = resultadoDe(visibles, filas, mes);
  const contratos = visibles.filter((u) => u.anexoId === null);
  const anexos = visibles.filter((u) => u.anexoId !== null);
  const tendencia = [...new Set(filasVisibles.map((f) => f.periodo).filter(Boolean))].sort().map((p) => ({
    periodo: p,
    consumo: sumarCifras(filasVisibles.filter((f) => f.periodo === p)).consumo,
  }));
  const oficina = sumarOficina(datos.oficina, mes);

  const nombreDe = (id: string) => (id === OFICINA ? "Oficina Central" : (unidades.find((u) => u.id === id)?.nombre ?? id));
  const textoPeriodo = mes ? mesLargo(mes) : "A la fecha";
  const alcanceTexto =
    seleccion.length > 0
      ? seleccion.map(nombreDe).join(" + ")
      : alcance === "cerrados"
        ? "Contratos cerrados"
        : alcance === "todos"
          ? "Todos los contratos, cerrados incluidos"
          : "Todos los contratos en curso";

  return (
    <>
      <FiltrosDashboard
        grupos={grupos}
        seleccion={seleccion}
        alCambiarSeleccion={(s) => cambiarVista({ seleccion: s })}
        alcance={alcance}
        alCambiarAlcance={(a) => cambiarVista({ alcance: a })}
        hayCerrados={unidades.some((u) => u.cerrado)}
        periodo={periodo}
        alCambiarPeriodo={(p) => cambiarVista({ periodo: p })}
        mesesDisponibles={meses}
        /* El informe sale con los filtros puestos: lo que se ve es lo que se imprime. */
        acciones={<BotonImprimir onClick={() => setImprimiendo(true)} />}
      />

      {!soloOficina &&
        (visibles.length === 0 ? (
          <p className="mb-6 rounded-2xl border border-dashed border-mist-deep bg-white p-10 text-center text-sm text-ink-soft">
            No hay contratos en este filtro.
          </p>
        ) : (
          <>
            <TresGrupos r={r} mes={mes} aLaFecha={resultadoDe(visibles, filas)} todoCerrado={visibles.every((u) => u.cerrado)} />

            {contratos.length > 0 && (
              <TablaUnidades
                titulo="Contratos"
                nota={mes ? `Cobrado, consumo y margen de ${textoPeriodo.toLowerCase()}; lo demás, a la fecha.` : "Sin lo de sus anexos. Toca un contrato para ver su detalle y en qué se gastó."}
                unidades={contratos}
                filas={filas}
                mes={mes}
              />
            )}
            {anexos.length > 0 && (
              <TablaUnidades titulo="Anexos" nota="Cada anexo es un contrato más, con su propia venta y su propio consumo." unidades={anexos} filas={filas} mes={mes} />
            )}

            <div className="mb-6 grid gap-6 lg:grid-cols-2 [&>*]:min-w-0">
              <Panel titulo="En qué se gastó" nota={`Composición del consumo · ${textoPeriodo.toLowerCase()}`}>
                <ComposicionDelConsumo cifras={r} unidadId={visibles.length === 1 ? visibles[0].id : null} mes={mes} />
              </Panel>
              <Panel titulo="Consumo por mes" nota="Neto, con el mes en curso">
                <TendenciaDelConsumo meses={tendencia} elegido={mes} />
              </Panel>
            </div>
          </>
        ))}

      {conOficina && <LineaOficina o={oficina} periodo={textoPeriodo} />}

      {imprimiendo && (
        <Impresion titulo="Vista previa del informe" alCerrar={() => setImprimiendo(false)}>
          <InformeImprimible
            contratos={contratos}
            anexos={anexos}
            filas={filas}
            mes={mes}
            tendencia={tendencia}
            oficina={conOficina ? oficina : null}
            conActivos={conActivos}
            alcance={alcanceTexto}
            emitidoPor={usuario.nombre}
          />
        </Impresion>
      )}
    </>
  );
}

/* ── Lo vendido, lo gastado y el resultado ────────────────────────────────── */

const porcentaje = (n: number) => `${n.toLocaleString("es-CL", { minimumFractionDigits: 1, maximumFractionDigits: 1 })}%`;

function TresGrupos({ r, mes, aLaFecha: total, todoCerrado }: { r: Resultado; mes: string | null; aLaFecha: Resultado; todoCerrado: boolean }) {
  const [conActivos] = useSumarActivos();
  const utilidad = utilidadDe(total, conActivos);
  const aLaFecha = mes ? "A la fecha, no solo de este mes" : undefined;
  const activos = r.activosCapitalizados;
  return (
    <div className="mb-6 flex flex-col gap-4">
      <Grupo titulo="Lo vendido">
        <Tarjeta
          etiqueta="Venta vigente"
          valor={r.ventaVigente === null ? "—" : formatearMonto(r.ventaVigente)}
          nota={[r.adicionales !== 0 && `Base ${formatearMonto(r.base)} + adicionales ${formatearMonto(r.adicionales)}`, aLaFecha].filter(Boolean).join(" · ") || "Monto de los contratos"}
        />
        <Tarjeta etiqueta={mes ? "Cobrado en el mes" : "Cobrado"} valor={formatearMonto(r.cobrado)} nota={`EP presentados · el mandante pagó ${formatearMonto(r.pagadoMandante)}`} />
        <Tarjeta
          etiqueta="Por cobrar"
          valor={r.porCobrar === null ? "—" : formatearMonto(r.porCobrar)}
          nota={[r.porCobrar !== null && r.porCobrar < 0 ? "Se cobró más que lo vendido: falta un adicional" : "Venta vigente menos cobrado", aLaFecha].filter(Boolean).join(" · ")}
        />
      </Grupo>
      <Grupo titulo="Lo gastado">
        <Tarjeta
          etiqueta={mes ? "Consumo del mes" : "Consumo"}
          valor={formatearMonto(r.consumo)}
          nota={r.reembolsable > 0 ? `${formatearMonto(r.reembolsable)} reembolsables aparte` : "Recursos humanos, compras, servicios y activos"}
        />
        <Tarjeta etiqueta={mes ? "Pagado, de este mes" : "Pagado"} valor={formatearMonto(r.pagado)} nota="Parte del consumo que ya se pagó" />
        <Tarjeta
          etiqueta="Por pagar"
          valor={formatearMonto(r.porPagarTotal)}
          nota={mes ? `A la fecha · de este mes, ${formatearMonto(r.porPagar)}` : "Parte del consumo que falta pagar"}
        />
      </Grupo>
      <Grupo titulo="El resultado" columnas={mes ? "sm:grid-cols-3" : "sm:grid-cols-2"}>
        {mes && (
          <Tarjeta
            etiqueta="Margen del mes"
            valor={formatearMonto(r.margen)}
            nota={`Cobrado menos consumo${r.margenPct === null ? "" : ` · ${porcentaje(r.margenPct)} de lo cobrado`}`}
            tono={r.margen < 0 ? "text-peligro" : "text-ink"}
          />
        )}
        <Tarjeta
          etiqueta={tituloUtilidad(todoCerrado)}
          valor={formatearMonto(utilidad)}
          aparte={textoUtilidadPct(total, utilidad, todoCerrado)}
          nota={[
            todoCerrado ? "Cobrado menos gastado" : "Venta menos lo gastado hasta hoy",
            conActivos && `más ${formatearMonto(activos.valor)} en activos · sin ellos, ${formatearMonto(quedaDe(total))}`,
            mes && "todos los meses, no solo este",
          ].filter(Boolean).join(" · ")}
          tono={tonoUtilidad(utilidad)}
        />
        <Tarjeta
          etiqueta="Activos comprados, solo como dato"
          valor={formatearMonto(activos.valor)}
          nota={[
            activos.cantidad > 0 && `${activos.cantidad} ${activos.cantidad === 1 ? "activo" : "activos"} a valor de compra`,
            activos.sinValor > 0 && `${activos.sinValor} sin valor cargado`,
            activos.anotado && "incluye un valor anotado sin detalle",
          ].filter(Boolean).join(" · ") || "Sin activos comprados"}
        >
          {activos.valor > 0 && <SumarActivos />}
        </Tarjeta>
      </Grupo>
    </div>
  );
}

function Grupo({ titulo, columnas = "sm:grid-cols-3", children }: { titulo: string; columnas?: string; children: React.ReactNode }) {
  return (
    <section aria-label={titulo}>
      <h2 className="mb-2 font-display text-base font-semibold text-ink">{titulo}</h2>
      <dl className={`grid gap-4 ${columnas}`}>{children}</dl>
    </section>
  );
}

function Tarjeta({ etiqueta, valor, aparte, nota, tono = "text-ink", children }: { etiqueta: string; valor: string; aparte?: string | null; nota: string; tono?: string; children?: React.ReactNode }) {
  return (
    <div className="rounded-2xl border border-mist-deep bg-white p-5">
      <dt className="text-sm font-semibold text-ink-soft">{etiqueta}</dt>
      <dd className={`mt-2 font-display text-2xl font-semibold leading-none ${tono}`}>
        {valor}
        {aparte && <span className="ml-3 inline-block text-base">{aparte}</span>}
      </dd>
      <dd className="mt-2 text-xs leading-relaxed text-ink-soft">{nota}</dd>
      {children && <dd className="mt-2">{children}</dd>}
    </div>
  );
}

/** Oficina Central, en una línea y aparte: no es un contrato ni baja el resultado de ninguno. */
function LineaOficina({ o, periodo }: { o: MesOficina; periodo: string }) {
  const operativos = o.operativos + o.personal + o.finiquitos;
  return (
    <section aria-label="Oficina Central" className="flex flex-wrap items-baseline justify-between gap-x-6 gap-y-2 rounded-2xl border border-mist-deep bg-white px-6 py-5 text-sm lg:px-8">
      <h2 className="font-display text-base font-semibold text-ink">
        Oficina Central <span className="text-xs font-normal text-ink-soft">· {periodo.toLowerCase()}, aparte de los contratos</span>
      </h2>
      <p className="flex flex-wrap gap-x-6 gap-y-1 text-ink-soft">
        <span>
          Gastos operativos <strong className="font-semibold tabular-nums text-ink">{formatearMonto(operativos)}</strong>
          {o.personal > 0 && ` (personal ${formatearMonto(o.personal)}${o.finiquitos > 0 ? `, finiquitos ${formatearMonto(o.finiquitos)}` : ""})`}
        </span>
        <span>
          Compra de activos <strong className="font-semibold tabular-nums text-ink">{formatearMonto(o.activos)}</strong>
        </span>
        <Link href="/control-de-gestion/egresos/oficina-central/" className="font-semibold text-cyan-deep hover:underline">
          Ver movimientos
        </Link>
      </p>
    </section>
  );
}
