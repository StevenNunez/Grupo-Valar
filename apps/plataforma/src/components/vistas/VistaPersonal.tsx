"use client";

import { useFiltro } from "@/lib/vista-guardada";
import { useMemo, useState } from "react";
import { Tabla, TituloGrupo, Total, type Columna } from "../ui/Tabla";
import { CampoFiltro, Contenido, Desplegable, Encabezado, Filtro, Panel, Resumen } from "../ui/Vista";
import { FormularioPersonal } from "../formularios/FormularioPersonal";
import { DialogoAdjuntos } from "../ui/Adjuntos";
import { AccionesFila, BotonNuevo, DialogoHistorial, useEdicion } from "../ui/Historial";
import { cargarAnexos, type Anexo } from "@/lib/anexos";
import { nombreDeUnidad, opcionesDeUnidad, tituloDeUnidad, unidadDe, unidades } from "@/lib/unidades";
import { useUsuario } from "@/lib/sesion";
import { BotonExcel, BotonImprimir, Impresion } from "../ui/Impresion";
import { costoParadaDe, InformePersonalImprimible, type FiniquitoInforme, type RegistroInforme } from "../InformePersonalImprimible";
import { causalesFiniquito } from "@/lib/finiquitos";
import { descargarCsv, nombreDeArchivo } from "@/lib/csv";
import { cargarCampos, type CampoContrato } from "@/lib/campos";
import { cargarCategorias, type Categoria } from "@/lib/categorias";
import { useConsulta } from "@/lib/consulta";
import { cargarContratosBreve, type ContratoBreve } from "@/lib/contratos";
import { formatearMonto, formatearNumero, formatearPesos, mesLargo, enPeriodo, gruposDePeriodo } from "@/lib/formato";
import { cargarPersonal, type CostoPersonal } from "@/lib/egresos";
import { cargarFiniquitos, type Finiquito } from "@/lib/finiquitos";
import { motivosHhExtra } from "@/lib/haberes";
import { PanelFiniquitos } from "../Finiquitos";

type Datos = {
  personal: CostoPersonal[];
  finiquitos: Finiquito[];
  contratos: ContratoBreve[];
  campos: CampoContrato[];
  categorias: Categoria[];
  anexos: Anexo[];
};

async function cargar(): Promise<Datos> {
  const [personal, finiquitos, contratos, campos, categorias, anexos] = await Promise.all([
    cargarPersonal(),
    cargarFiniquitos("contratos"),
    cargarContratosBreve(),
    cargarCampos(),
    cargarCategorias(),
    cargarAnexos().catch(() => [] as Anexo[]),
  ]);
  return { personal, finiquitos, contratos, campos, categorias, anexos };
}

export function VistaPersonal() {
  const { estado, recargar } = useConsulta<Datos>(cargar);
  const edicion = useEdicion<CostoPersonal>("costos_personal");

  return (
    <>
      <Encabezado
        titulo="Personal"
        descripcion="Lo que cuesta el personal de cada contrato, mes a mes. La nómina que lo respalda se adjunta con el clip de la fila."
        acciones={<BotonNuevo permiso="personal.editar" onClick={edicion.abrirNuevo}>Nuevo registro</BotonNuevo>}
      />

      <Contenido consulta={estado}>
        {(datos) => (
          <>
            <Contenidos datos={datos} edicion={edicion} alCambiar={recargar} />
            {edicion.editando && (
              <FormularioPersonal
                registro={edicion.registro}
                registros={datos.personal}
                campos={datos.campos}
                categorias={datos.categorias}
                contratos={datos.contratos}
                alCerrar={edicion.cerrar}
                alGuardado={recargar}
              />
            )}
          </>
        )}
      </Contenido>

      {edicion.historial && (
        <DialogoHistorial
          tabla="costos_personal"
          registroId={edicion.historial.id}
          titulo={edicion.historial.titulo}
          abierto
          alCerrar={edicion.cerrarHistorial}
        />
      )}

      {edicion.adjuntos && (
        <DialogoAdjuntos
          tabla="costos_personal"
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

type Estatus = "todos" | "hhExtra" | "finiquitos" | "reserva";

const estatusPersonal: { id: Estatus; titulo: string }[] = [
  { id: "todos", titulo: "Todos" },
  { id: "hhExtra", titulo: "Con HH extra" },
  { id: "finiquitos", titulo: "Con finiquitos" },
  { id: "reserva", titulo: "Finiquito con reserva" },
];

const delMes = (fecha: string) => `${fecha.slice(0, 7)}-01`;

function Contenidos({
  datos,
  edicion,
  alCambiar,
}: {
  datos: Datos;
  edicion: ReturnType<typeof useEdicion<CostoPersonal>>;
  alCambiar: () => void;
}) {
  const { anexos } = datos;
  const [mes, setMes] = useFiltro<string>("personal:mes", "todos");
  const [contrato, setContrato] = useFiltro("personal:contrato", "todos");
  const [estatus, setEstatus] = useFiltro<Estatus>("personal:estatus", "todos");
  const [imprimiendo, setImprimiendo] = useState(false);
  const usuario = useUsuario();

  const meses = useMemo(() => {
    const unicos = [...new Set([...datos.personal, ...datos.finiquitos].map((f) => delMes(f.periodo)))].sort().reverse();
    return unicos.map((m) => ({ id: m, titulo: mesLargo(m) }));
  }, [datos.personal, datos.finiquitos]);

  /* Un anexo se controla como un contrato aparte: Carpas tiene su propia opción. */
  const opcionesContrato = useMemo(
    () =>
      opcionesDeUnidad(unidades(datos.contratos, anexos), [
        ...datos.personal.map((f) => unidadDe(anexos, f.contratoId, f.anexoId)),
        ...datos.finiquitos.filter((f) => f.contratoId).map((f) => unidadDe(anexos, f.contratoId as string, f.anexoId)),
      ]),
    [datos.contratos, datos.personal, datos.finiquitos, anexos],
  );

  // Período y contrato recortan los dos orígenes; el estatus decide qué se mira.
  const filas = useMemo(
    () =>
      datos.personal
        .filter(
          (f) =>
            enPeriodo(mes, delMes(f.periodo)) &&
            (contrato === "todos" || unidadDe(anexos, f.contratoId, f.anexoId) === contrato),
        )
        // Por mes, del más nuevo al más antiguo, y en cada mes primero lo que más cuesta.
        .sort((a, b) => delMes(b.periodo).localeCompare(delMes(a.periodo)) || b.costoTotal - a.costoTotal),
    [datos.personal, anexos, mes, contrato],
  );
  const finiquitosDelFiltro = useMemo(
    () =>
      datos.finiquitos.filter(
        (f) =>
          enPeriodo(mes, delMes(f.periodo)) &&
          (contrato === "todos" || (f.contratoId !== null && unidadDe(anexos, f.contratoId, f.anexoId) === contrato)),
      ),
    [datos.finiquitos, anexos, mes, contrato],
  );

  const visibles = useMemo(() => {
    if (estatus === "hhExtra") return filas.filter((f) => f.horasExtraCantidad > 0 || f.horasExtraMonto > 0);
    if (estatus === "finiquitos" || estatus === "reserva") return [];
    return filas;
  }, [filas, estatus]);
  const finiquitosVisibles = useMemo(() => {
    if (estatus === "hhExtra") return [];
    if (estatus === "reserva") return finiquitosDelFiltro.filter((f) => f.conReserva);
    return finiquitosDelFiltro;
  }, [finiquitosDelFiltro, estatus]);

  const remuneraciones = visibles.reduce((t, f) => t + f.remuneraciones, 0);
  const aporte = visibles.reduce((t, f) => t + f.aportePatronal, 0);
  const costoHhExtra = visibles.reduce((t, f) => t + f.horasExtraMonto, 0);
  const costo = visibles.reduce((t, f) => t + f.costoTotal, 0);
  /* Solo la parada de planta es extraordinaria; el resto (planta y otras HH extra) es ordinario. */
  const costoParada = visibles.reduce((t, f) => t + Math.min(f.montosHh.monto_hh_parada_planta, f.horasExtraMonto), 0);
  const costoOrdinario = costo - costoParada;
  const finiquitos = finiquitosVisibles.reduce((t, f) => t + f.total, 0);
  const proyectados = finiquitosVisibles.filter((f) => f.estado === "proyectado").reduce((t, f) => t + f.total, 0);
  const conReserva = finiquitosVisibles.filter((f) => f.conReserva);
  const horas = visibles.reduce((t, f) => t + f.horasHombre, 0);

  // La dotación del último mes es la foto de hoy; sumar todos los meses daría
  // un número sin sentido (la misma persona contada nueve veces).
  const ultimoMes = visibles.reduce<string | null>((u, f) => (u === null || f.periodo > u ? f.periodo : u), null);
  const dotacionActual = visibles
    .filter((f) => f.periodo === ultimoMes)
    .reduce((t, f) => t + f.dotacion, 0);

  // Solo con los registros que traen sus horas: dividir también lo que no las trae inflaba el valor.
  const conHoras = visibles.filter((f) => f.horasHombre > 0);
  const sinHoras = visibles.length - conHoras.length;
  const costoPorHora = horas > 0 ? conHoras.reduce((t, f) => t + f.costoTotal, 0) / horas : 0;

  const nombre = (f: { contratoId: string | null; anexoId: string | null }) =>
    nombreDeUnidad(opcionesContrato, datos.contratos, unidadDe(anexos, f.contratoId ?? "", f.anexoId));
  const alcance = [
    contrato === "todos" ? "Todos los contratos" : nombreDeUnidad(opcionesContrato, datos.contratos, contrato).titulo,
    mes === "todos" ? "Todos los meses" : mes === "cerrados" ? "Meses cerrados" : mesLargo(mes),
    estatus !== "todos" && estatusPersonal.find((e) => e.id === estatus)?.titulo,
  ].filter(Boolean).join(" · ");
  const soloFiniquitos = estatus === "finiquitos" || estatus === "reserva";
  const conHhExtra = visibles.filter((f) => f.horasExtraCantidad > 0 || f.horasExtraMonto > 0);

  const grupoDelMes = (f: CostoPersonal) => {
    const del = visibles.filter((x) => delMes(x.periodo) === delMes(f.periodo));
    const personas = del.reduce((t, x) => t + x.dotacion, 0);
    return {
      clave: delMes(f.periodo),
      contenido: <TituloGrupo titulo={mesLargo(f.periodo)} suma={`${formatearNumero(personas)} personas · ${formatearMonto(del.reduce((t, x) => t + x.costoTotal, 0))}`} />,
    };
  };
  const grupoHhExtra = (f: CostoPersonal) => ({
    clave: delMes(f.periodo),
    contenido: <TituloGrupo titulo={mesLargo(f.periodo)} suma={formatearMonto(conHhExtra.filter((x) => delMes(x.periodo) === delMes(f.periodo)).reduce((t, x) => t + x.horasExtraMonto, 0))} />,
  });

  /* ── El informe: lo mismo que está a la vista, para imprimir o llevar a Excel ── */
  const tituloUnidad = (id: string) => tituloDeUnidad(opcionesContrato, datos.contratos, id);
  const textoUnidad = tituloUnidad(contrato);
  const textoPeriodo = (() => {
    const ms = [...new Set([...visibles, ...finiquitosVisibles].map((f) => delMes(f.periodo)))].sort();
    const rango = ms.length === 0 ? "" : ms.length === 1 ? mesLargo(ms[0]) : `${mesLargo(ms[0])} — ${mesLargo(ms[ms.length - 1])}`;
    if (mes === "todos") return rango ? `Todos los meses (${rango})` : "Todos los meses";
    if (mes === "cerrados") return rango ? `Meses cerrados (${rango})` : "Meses cerrados";
    return mesLargo(mes);
  })();
  const textoFiltros = estatus !== "todos" ? `Estatus: ${estatusPersonal.find((e) => e.id === estatus)?.titulo}` : null;
  const registrosInforme: RegistroInforme[] = visibles.map((f) => ({ ...f, unidad: tituloUnidad(unidadDe(anexos, f.contratoId, f.anexoId)) }));
  const finiquitosInforme: FiniquitoInforme[] = finiquitosVisibles.map((f) => ({
    ...f,
    unidad: f.contratoId ? tituloUnidad(unidadDe(anexos, f.contratoId, f.anexoId)) : "Oficina Central",
  }));
  const descargar = () => {
    const filasPersonal = [...registrosInforme]
      .sort((a, b) => a.periodo.localeCompare(b.periodo) || a.unidad.localeCompare(b.unidad, "es"))
      .map((f) => [
        f.periodo.slice(0, 7), f.unidad, f.faena, f.dotacion, f.horasHombre, f.sueldoBruto,
        f.horasExtraCantidad, f.horasExtraMonto, costoParadaDe(f), f.totalNoImponible, f.otrosHaberes,
        f.otrosHaberesDetalle.map((o) => `${o.concepto}: ${o.monto}`).join(" / "),
        f.remuneraciones, f.leyesSociales, f.descuentoTrabajador, f.aportePatronal, f.costoTotal,
      ]);
    /* Los finiquitos van debajo, con su propio encabezado: suman a Recursos humanos, pero no a la nómina del mes. */
    const filasFiniquitos = finiquitosInforme.length === 0 ? [] : [
      [],
      ["FINIQUITOS (aparte de la nómina; suman a Recursos humanos)"],
      ["Período", "Contrato / anexo", "Trabajador", "RUT", "Cargo", "Causal", "Estado", "Fecha de pago", "Indemnización años de servicio", "Indemnización aviso previo", "Feriado proporcional", "Otros", "Total", "Con reserva", "Detalle de la reserva"],
      ...[...finiquitosInforme].sort((a, b) => a.periodo.localeCompare(b.periodo)).map((f) => [
        f.periodo.slice(0, 7), f.unidad, f.trabajador, f.rut, f.cargo, causalesFiniquito.find((c) => c.id === f.causal)?.titulo ?? "",
        f.estado === "proyectado" ? "Proyectado" : "Pagado", f.fechaPago, f.indemnizacionAnios, f.indemnizacionAviso, f.feriadoProporcional, f.otrosMontos, f.total, f.conReserva ? "Sí" : "No", f.reservaDetalle,
      ]),
    ];
    descargarCsv(
      `personal-${nombreDeArchivo(`${textoUnidad.split(" · ")[0]} ${mes === "todos" ? "todos los meses" : mes === "cerrados" ? "meses cerrados" : mes.slice(0, 7)}`)}`,
      ["Período", "Contrato / anexo", "Faena", "Dotación", "Horas hombre", "Imponible", "HH extra (horas)", "HH extra (costo)", "De ello parada de planta", "No imponible", "Otros haberes", "Detalle otros haberes", "Total haberes", "Imposiciones del trabajador", "Descuentos del trabajador", "Aporte patronal", "Costo total"],
      [...filasPersonal, ...filasFiniquitos],
    );
  };

  return (
    <>
      {imprimiendo && (
        <Impresion titulo="Vista previa del informe de Personal" alCerrar={() => setImprimiendo(false)}>
          <InformePersonalImprimible
            registros={registrosInforme}
            finiquitos={finiquitosInforme}
            unidad={textoUnidad}
            periodo={textoPeriodo}
            filtros={textoFiltros}
            emitidoPor={usuario.nombre}
          />
        </Impresion>
      )}

      <div className="mb-6 flex flex-wrap items-end gap-x-6 gap-y-4">
        <CampoFiltro etiqueta="Período">
          <Desplegable
            etiqueta="Período"
            valor={mes}
            alCambiar={setMes}
            grupos={gruposDePeriodo(meses)}
          />
        </CampoFiltro>
        <CampoFiltro etiqueta="Contrato">
          <Desplegable
            etiqueta="Contrato"
            valor={contrato}
            alCambiar={setContrato}
            grupos={[{ opciones: opcionesContrato.map((o) => ({ ...o, titulo: o.id === "todos" ? "Todos los contratos" : o.titulo })) }]}
          />
        </CampoFiltro>
        <CampoFiltro etiqueta="Estatus">
          <Filtro etiqueta="Estatus" opciones={estatusPersonal} valor={estatus} alCambiar={setEstatus} />
        </CampoFiltro>
        {/* El informe sale con estos mismos filtros: Carpas + Todos los meses = todo el personal de Carpas. */}
        <div className="flex flex-wrap gap-2 sm:ml-auto">
          <BotonImprimir onClick={() => setImprimiendo(true)} />
          <BotonExcel onClick={descargar} disabled={registrosInforme.length === 0 && finiquitosInforme.length === 0} />
        </div>
      </div>

      <h2 className="mb-3 font-display text-lg font-semibold text-ink">{alcance}</h2>
      <Resumen
        datos={[
          {
            etiqueta: "Pago de personal",
            valor: formatearMonto(costo),
            nota: `Haberes ${formatearMonto(remuneraciones)} + aporte patronal ${formatearMonto(aporte)}`,
          },
          {
            etiqueta: "Parada de planta",
            valor: formatearMonto(costoParada),
            nota: `Extraordinario, dentro del pago. Lo ordinario: ${formatearMonto(costoOrdinario)}`,
          },
          {
            etiqueta: "Dotación actual",
            valor: formatearNumero(dotacionActual),
            nota: ultimoMes ? `Personas en ${mesLargo(ultimoMes)}` : "Sin registro",
          },
          {
            etiqueta: "Horas hombre",
            valor: formatearNumero(horas),
            nota: [horas > 0 && `${formatearPesos(Math.round(costoPorHora))} por hora${sinHoras > 0 ? `, sin contar ${sinHoras} ${sinHoras === 1 ? "registro" : "registros"} sin horas` : ""}`, costoHhExtra > 0 && `HH extra ${formatearMonto(costoHhExtra)}`].filter(Boolean).join(" · ") || "Sin horas cargadas",
          },
          {
            etiqueta: "Finiquitos",
            valor: formatearMonto(finiquitos),
            nota: `${proyectados > 0 ? `${formatearMonto(proyectados)} proyectados · ` : ""}${finiquitosVisibles.length} ${finiquitosVisibles.length === 1 ? "finiquito" : "finiquitos"}, aparte del pago${conReserva.length > 0 ? ` · ${conReserva.length} con reserva de derechos` : ""}`,
            acento: conReserva.length > 0 ? "aviso" : undefined,
          },
        ]}
      />

      {!soloFiniquitos && (
      <Panel
        titulo="Detalle por contrato"
        nota={`${visibles.length} de ${datos.personal.length} registros, por mes`}
      >
        <Tabla
          columnas={columnas(edicion, nombre)}
          filas={visibles}
          claveDe={(f) => f.id}
          grupoDe={grupoDelMes}
          vacio="Ningún registro con este filtro."
          pie={
            <>
              <Total colSpan={2}>Total</Total>
              <Total derecha>{formatearNumero(horas)}</Total>
              <Total derecha>{formatearMonto(remuneraciones)}</Total>
              <Total derecha>{formatearMonto(aporte)}</Total>
              <Total derecha>{formatearMonto(costoHhExtra)}</Total>
              <Total derecha>{formatearMonto(costo)}</Total>
              <Total />
            </>
          }
        />
      </Panel>
      )}

      {estatus !== "hhExtra" && (
      <div className={soloFiniquitos ? "" : "mt-6"}>
        <PanelFiniquitos
          de="contratos"
          filas={finiquitosVisibles}
          contratos={datos.contratos}
          categorias={datos.categorias}
          unidad={nombre}
          alCambiar={alCambiar}
        />
      </div>
      )}

      {conHhExtra.length > 0 && (
        <div className="mt-6">
          <Panel titulo="Desglose de horas extra" nota="Cuántas horas y cuánto costó cada motivo.">
            <Tabla
              filas={conHhExtra}
              grupoDe={grupoHhExtra}
              claveDe={(f) => f.id}
              columnas={columnasHorasExtra(nombre)}
            />
          </Panel>
        </div>
      )}
    </>
  );
}

/** El nombre con el que se conoce al contrato o anexo; el completo, al pasar el mouse. */
type Nombre = (f: CostoPersonal) => ReturnType<typeof nombreDeUnidad>;

function CeldaUnidad({ titulo, detalle, completo }: ReturnType<Nombre>) {
  return (
    <span title={completo}>
      <span className="block font-semibold text-ink">{titulo}</span>
      <span className="mt-0.5 block text-xs font-normal text-ink-soft">{detalle}</span>
    </span>
  );
}

const columnasHorasExtra = (nombre: Nombre): Columna<CostoPersonal>[] => [
  { clave: "contrato", titulo: "Contrato", encabezado: true, celda: (f) => <CeldaUnidad {...nombre(f)} /> },
  ...motivosHhExtra.map((m) => ({
    clave: m.horas,
    titulo: m.corto,
    derecha: true,
    celda: (f: CostoPersonal) => <HorasYCosto horas={horasDe(f)[m.horas]} costo={f.montosHh[m.monto]} />,
  })),
  { clave: "total", titulo: "Total", derecha: true, fija: true, celda: (f) => <strong className="text-ink"><HorasYCosto horas={f.horasExtraCantidad} costo={f.horasExtraMonto} /></strong> },
];

const horasDe = (f: CostoPersonal) => ({
  hh_reemplazo: f.hhReemplazo,
  hh_parada_planta: f.hhParadaPlanta,
  hh_feriado_compensado: f.hhFeriadoCompensado,
  hh_apoyo_oficina: f.hhApoyoOficina,
  hh_otras: f.hhOtras,
});

/** Una celda del desglose: las horas y, debajo, lo que costaron. */
export function HorasYCosto({ horas, costo }: { horas: number; costo: number }) {
  if (!horas && !costo) return <span className="text-ink-soft">—</span>;
  return (
    <>
      <span className="block whitespace-nowrap">{horas ? `${formatearNumero(horas)} HH` : "Sin horas"}</span>
      <span className="text-xs text-ink-soft">{formatearPesos(costo)}</span>
    </>
  );
}

const columnas = (
  edicion: ReturnType<typeof useEdicion<CostoPersonal>>,
  nombre: Nombre,
): Columna<CostoPersonal>[] => [
  {
    clave: "contrato",
    titulo: "Contrato",
    encabezado: true,
    celda: (f) => <CeldaUnidad {...nombre(f)} />,
  },
  {
    clave: "dotacion",
    titulo: "Dotación",
    derecha: true,
    celda: (f) => <span className="text-ink-soft">{formatearNumero(f.dotacion)}</span>,
  },
  {
    clave: "hh",
    titulo: "Horas",
    derecha: true,
    celda: (f) => <span className="text-ink-soft">{f.horasHombre > 0 ? formatearNumero(f.horasHombre) : "—"}</span>,
  },
  {
    clave: "remuneraciones",
    titulo: "Haberes",
    derecha: true,
    celda: (f) => <span className="text-ink-soft">{formatearMonto(f.remuneraciones)}</span>,
  },
  {
    clave: "aporte",
    titulo: "Aporte",
    derecha: true,
    celda: (f) => <span className="text-ink-soft">{formatearMonto(f.aportePatronal)}</span>,
  },
  {
    clave: "hhExtra",
    titulo: "HH extra",
    derecha: true,
    celda: (f) => <span className="text-ink-soft">{f.horasExtraMonto > 0 ? formatearMonto(f.horasExtraMonto) : "—"}</span>,
  },
  {
    clave: "total",
    titulo: "Costo total",
    derecha: true,
    celda: (f) => <span className="font-semibold text-ink">{formatearMonto(f.costoTotal)}</span>,
  },
  {
    clave: "acciones",
    titulo: "",
    fija: true,
    derecha: true,
    celda: (f) => (
      <AccionesFila
          permiso="personal.editar"
        alEditar={() => edicion.abrirEdicion(f)}
        alVerHistorial={() => edicion.verHistorial(f.id, `${nombre(f).titulo} · ${mesLargo(f.periodo)}`)}
        alVerAdjuntos={() => edicion.verAdjuntos(f.id, `${nombre(f).titulo} · ${mesLargo(f.periodo)}`)}
        alVerRespaldo={() => edicion.abrirRespaldo(f.id, `${nombre(f).titulo} · ${mesLargo(f.periodo)}`)}
        cuantosAdjuntos={edicion.cuantosAdjuntos(f.id)}
      />
    ),
  },
];
