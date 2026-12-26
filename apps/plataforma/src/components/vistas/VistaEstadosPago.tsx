"use client";

import { useFiltro } from "@/lib/vista-guardada";
import { useMemo, useState } from "react";
import { FichaEstadoPago } from "../FichaEstadoPago";
import { EstadoPagoImprimible } from "../DocumentosDelCiclo";
import { FormularioEstadoPago } from "../formularios/FormularioEstadoPago";
import { DialogoAdjuntos } from "../ui/Adjuntos";
import { BotonNuevo } from "../ui/Historial";
import { Impresion } from "../ui/Impresion";
import { Chip } from "../ui/Chip";
import { CampoFiltro, Contenido, Desplegable, Encabezado, Filtro, Panel, Resumen } from "../ui/Vista";
import { cargarCampos, type CampoContrato } from "@/lib/campos";
import { useConsulta } from "@/lib/consulta";
import { cargarContratosBreve, type ContratoBreve } from "@/lib/contratos";
import { useUsuario } from "@/lib/sesion";
import { formatearMonto, mesLargo } from "@/lib/formato";
import { cargarCiclo, nombreEdp, pagadoPorMandante, situacionEp, type Ciclo, type SituacionEp } from "@/lib/ingresos";

/**
 * Estados de pago: qué se presentó y qué ya pagó el mandante.
 *
 * Al presentarlo cuenta como cobrado. Después solo cambia una cosa, si está
 * pagado o pendiente de pago, y se marca en la misma ficha con su fecha.
 */

type Filtrado = "todos" | SituacionEp;

const opciones: { id: Filtrado; titulo: string }[] = [
  { id: "todos", titulo: "Todos" },
  { id: "pendiente", titulo: "Pendientes de pago" },
  { id: "pagado", titulo: "Pagados" },
  { id: "rechazado", titulo: "Rechazados" },
];

/* El período de un EP puede venir con cualquier día del mes; el filtro cuenta meses. */
const delMes = (fecha: string) => `${fecha.slice(0, 7)}-01`;
const vivos = (ls: Ciclo[]) => ls.filter((c) => situacionEp(c) !== "rechazado");
const presentadoDe = (ls: Ciclo[]) => vivos(ls).reduce((t, c) => t + c.montoNeto, 0);
const pagadoDe = (ls: Ciclo[]) => ls.reduce((t, c) => t + pagadoPorMandante(c), 0);

type Datos = { ciclos: Ciclo[]; contratos: ContratoBreve[]; campos: CampoContrato[] };

async function cargar(): Promise<Datos> {
  const [ciclos, contratos, campos] = await Promise.all([
    cargarCiclo(),
    cargarContratosBreve(),
    cargarCampos(),
  ]);
  return { ciclos, contratos, campos };
}

export function VistaEstadosPago() {
  const usuario = useUsuario();
  const { estado, recargar } = useConsulta<Datos>(cargar, `${usuario.id}:${usuario.empresa}:estados-de-pago-v3`);

  /* Solo una ficha abierta a la vez: con varias desplegadas el listado deja de
     servir para lo que se usa, que es encontrar el EP que falta. */
  const [abierta, setAbierta] = useState<string | null>(null);
  const [editando, setEditando] = useState<Ciclo | "nuevo" | null>(null);
  const [adjuntos, setAdjuntos] = useState<Ciclo | null>(null);
  /* La hoja que se está mirando antes de guardarla en PDF. Vive acá y no dentro
     de la ficha porque tiene que colgar del body para que la impresión no salga
     en blanco; ver `ui/Impresion`. */
  const [documento, setDocumento] = useState<{ ep: Ciclo; campos: CampoContrato[] } | null>(null);

  return (
    <>
      <Encabezado
        titulo="Estados de Pago"
        descripcion="Lo que se le presenta al mandante en cada contrato. Al presentarlo cuenta como cobrado; cuando paga, se marca pagado con su fecha."
        acciones={
          <BotonNuevo permiso="gestion.editar" onClick={() => setEditando("nuevo")}>Nuevo estado de pago</BotonNuevo>
        }
      />

      <Contenido consulta={estado}>
        {(datos) => (
          <>
            <Listado
              ciclos={datos.ciclos}
              contratos={datos.contratos}
              campos={datos.campos}
              abierta={abierta}
              alAbrir={(id) => setAbierta((a) => (a === id ? null : id))}
              alCambiar={recargar}
              alEditar={setEditando}
              alVerAdjuntos={setAdjuntos}
              alImprimir={(ep) => setDocumento({ ep, campos: datos.campos })}
            />

            {editando && (
              <FormularioEstadoPago
                estadoPago={editando === "nuevo" ? null : editando}
                existentes={datos.ciclos}
                contratos={datos.contratos}
                campos={datos.campos}
                alCerrar={() => setEditando(null)}
                alGuardado={recargar}
              />
            )}

          </>
        )}
      </Contenido>

      {documento && (
        <Impresion titulo={tituloDe(documento.ep)} alCerrar={() => setDocumento(null)}>
          <EstadoPagoImprimible ciclo={documento.ep} campos={documento.campos} />
        </Impresion>
      )}

      {adjuntos && (
        <DialogoAdjuntos
          tabla="estados_pago"
          registroId={adjuntos.id}
          titulo={tituloDe(adjuntos)}
          abierto
          alCerrar={() => setAdjuntos(null)}
          alCambiar={recargar}
        />
      )}
    </>
  );
}

const tituloDe = (ep: Ciclo) => `${nombreEdp(ep.numero, ep.tipoEdp)} · ${ep.unidadNombre}`;

/**
 * Los estados de pago de un contrato, juntos. La cabecera dice cuánto falta que
 * pague el mandante; abierta por defecto si queda algo pendiente.
 */
function TarjetaDeContrato({ ciclos, children }: { ciclos: Ciclo[]; children: React.ReactNode }) {
  const primero = ciclos[0];
  const pendientes = ciclos.filter((c) => situacionEp(c) === "pendiente");
  const [abierta, setAbierta] = useState(pendientes.length > 0);
  const porPagar = presentadoDe(ciclos) - pagadoDe(ciclos);

  return (
    <section className="overflow-hidden rounded-2xl border border-mist-deep bg-mist/20">
      <button
        type="button"
        onClick={() => setAbierta((a) => !a)}
        aria-expanded={abierta}
        className="flex w-full flex-col gap-3 px-5 py-4 text-left transition-colors hover:bg-mist/40 sm:flex-row sm:items-center"
      >
        <span className="min-w-0 flex-1">
          <span className="block font-display text-base font-semibold text-ink">{primero.unidadNombre}</span>
          <span className="mt-0.5 block text-xs text-ink-soft">
            {primero.anexoNombre ? `Anexo de ${primero.contrato}` : primero.contratoId}{primero.cliente ? ` · ${primero.cliente}` : ""} · {ciclos.length} {ciclos.length === 1 ? "estado de pago" : "estados de pago"}
          </span>
        </span>
        <span className="flex flex-wrap items-center gap-2">
          {pendientes.length > 0 && <Chip tono="aviso">{pendientes.length} {pendientes.length === 1 ? "pendiente" : "pendientes"} · {formatearMonto(porPagar)}</Chip>}
          {pendientes.length === 0 && <Chip tono="bueno">Todo pagado</Chip>}
          <svg
            width="18"
            height="18"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            strokeWidth="2"
            aria-hidden="true"
            className={`shrink-0 text-ink-soft transition-transform ${abierta ? "rotate-90" : ""}`}
          >
            <path d="m9 6 6 6-6 6" strokeLinecap="round" strokeLinejoin="round" />
          </svg>
        </span>
      </button>
      {abierta && <ul className="flex flex-col gap-3 border-t border-mist-deep px-4 py-4">{children}</ul>}
    </section>
  );
}

function Listado({
  ciclos,
  contratos,
  campos,
  abierta,
  alAbrir,
  alCambiar,
  alEditar,
  alVerAdjuntos,
  alImprimir,
}: {
  ciclos: Ciclo[];
  contratos: ContratoBreve[];
  campos: CampoContrato[];
  abierta: string | null;
  alAbrir: (id: string) => void;
  alCambiar: () => void;
  alEditar: (ep: Ciclo) => void;
  alVerAdjuntos: (ep: Ciclo) => void;
  alImprimir: (ep: Ciclo) => void;
}) {
  const [filtro, setFiltro] = useFiltro<Filtrado>("estados-de-pago:situacion", "todos");
  const [periodo, setPeriodo] = useFiltro("estados-de-pago:periodo", "todos");
  const [contrato, setContrato] = useFiltro("estados-de-pago:contrato", "todos");

  const periodos = useMemo(
    () => [
      { id: "todos", titulo: "Todos" },
      ...[...new Set(ciclos.map((c) => delMes(c.periodo)))].sort().reverse()
        .map((p) => ({ id: p, titulo: mesLargo(p) })),
    ],
    [ciclos],
  );
  const opcionesContrato = useMemo(() => {
    /* Cada anexo es su propio contrato: aparece aparte en el filtro. */
    const alias = new Map(contratos.map((c) => [c.id, c.nombreCorto || c.nombre]));
    const vistos = new Map<string, string>();
    for (const c of ciclos) vistos.set(c.unidadId, c.anexoNombre ?? alias.get(c.contratoId) ?? c.contrato);
    return [
      { id: "todos", titulo: "Todos" },
      ...[...vistos].map(([id, titulo]) => ({ id, titulo })).sort((a, b) => a.titulo.localeCompare(b.titulo, "es")),
    ];
  }, [ciclos, contratos]);

  /* Período y contrato recortan todo, KPIs incluidos; la barra de estatus
     solo recorta la lista. */
  const delRecorte = useMemo(
    () => ciclos.filter((c) => (periodo === "todos" || delMes(c.periodo) === periodo) && (contrato === "todos" || c.unidadId === contrato)),
    [ciclos, periodo, contrato],
  );

  const visibles = useMemo(() => {
    return filtro === "todos" ? delRecorte : delRecorte.filter((c) => situacionEp(c) === filtro);
  }, [delRecorte, filtro]);

  /* Una tarjeta por contrato: con todos los EDP en una sola lista se
     mezclaban los números (el EP 30 de un contrato junto al EP 30 de otro). */
  const porContrato = useMemo(() => {
    const grupos = new Map<string, Ciclo[]>();
    for (const c of visibles) grupos.set(c.unidadId, [...(grupos.get(c.unidadId) ?? []), c]);
    return [...grupos.values()].sort((a, b) =>
      a[0].contrato.localeCompare(b[0].contrato, "es") || (a[0].anexoNombre ?? "").localeCompare(b[0].anexoNombre ?? "", "es"));
  }, [visibles]);

  const cuentan = vivos(delRecorte);
  const presentado = presentadoDe(delRecorte);
  const cobrado = pagadoDe(delRecorte);
  const pendiente = presentado - cobrado;
  const nPendientes = cuentan.filter((c) => situacionEp(c) === "pendiente").length;
  const rechazados = delRecorte.length - cuentan.length;
  const pctPagado = presentado > 0 ? Math.round((cobrado / presentado) * 100) : 0;

  return (
    <>
      <Resumen
        datos={[
          {
            etiqueta: "Cobrado",
            valor: formatearMonto(presentado),
            nota: `${cuentan.length} ${cuentan.length === 1 ? "estado de pago presentado" : "estados de pago presentados"}${rechazados > 0 ? ` · ${rechazados} rechazados aparte` : ""}`,
          },
          {
            etiqueta: "Pagado por el mandante",
            valor: formatearMonto(cobrado),
            nota: `${pctPagado}% de lo cobrado`,
            acento: presentado > 0 && cobrado === presentado ? "bueno" : undefined,
          },
          {
            etiqueta: "Pendiente de pago",
            valor: formatearMonto(pendiente),
            nota: `${nPendientes} ${nPendientes === 1 ? "estado de pago" : "estados de pago"}`,
            acento: pendiente > 0 ? "aviso" : undefined,
          },
        ]}
      />

      <Panel
        titulo="Por contrato"
        nota={`${visibles.length} de ${delRecorte.length} estados de pago · ${porContrato.length} ${porContrato.length === 1 ? "contrato" : "contratos"}`}
        filtrosAbajo
        filtros={
          <>
            <CampoFiltro etiqueta="Período">
              <Desplegable
                etiqueta="Período"
                valor={periodo}
                alCambiar={setPeriodo}
                grupos={[{ opciones: periodos.map((o) => ({ ...o, titulo: o.id === "todos" ? "Todos los meses" : o.titulo })) }]}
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
              <Filtro etiqueta="Estatus" opciones={opciones} valor={filtro} alCambiar={setFiltro} />
            </CampoFiltro>
          </>
        }
      >
        {visibles.length === 0 ? (
          <p className="px-6 py-12 text-center text-sm text-ink-soft lg:px-8">
            Ningún estado de pago en este filtro.
          </p>
        ) : (
          <div className="flex flex-col gap-5 px-6 py-6 lg:px-8">
            {porContrato.map((grupo) => (
              <TarjetaDeContrato key={grupo[0].unidadId} ciclos={grupo}>
                {grupo.map((c) => (
                  <FichaEstadoPago
                    key={c.id}
                    ep={c}
                    campos={campos}
                    abierta={abierta === c.id}
                    alAbrir={() => alAbrir(c.id)}
                    alCambiar={alCambiar}
                    alEditar={() => alEditar(c)}
                    alVerAdjuntos={() => alVerAdjuntos(c)}
                    alImprimir={() => alImprimir(c)}
                  />
                ))}
              </TarjetaDeContrato>
            ))}
          </div>
        )}
      </Panel>
    </>
  );
}
