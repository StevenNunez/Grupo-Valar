"use client";

import { mensajeParaPersona } from "@/lib/errores";

import { useFiltro } from "@/lib/vista-guardada";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { Suspense, useEffect, useMemo, useState } from "react";
import { CotizacionesDeSolped } from "../CotizacionesDeSolped";
import { ExpedienteSolped } from "../ExpedienteSolped";
import { FormularioSolped } from "../formularios/FormularioSolped";
import { DialogoAdjuntos } from "../ui/Adjuntos";
import { Chip, type Tono } from "../ui/Chip";
import { Dialogo } from "../ui/Formulario";
import { AccionesFila, BotonNuevo, DialogoHistorial, useEdicion } from "../ui/Historial";
import { Tabla, type Columna } from "../ui/Tabla";
import { Contenido, Encabezado, Filtro, Panel, Resumen } from "../ui/Vista";
import { cargarArticulos, type Articulo } from "@/lib/articulos";
import { useConsulta } from "@/lib/consulta";
import {
  cargarAprobaciones,
  cargarNumerosSolped,
  cargarPaginaSolped,
  cargarPendientesPorSolped,
  cargarResumenSolped,
  cargarSolpedPorId,
  convertirSolcotEnSolped,
  COTIZACIONES_SOLCOT,
  enviarSolcot,
  firmar,
  nombreEstado,
  type Aprobacion,
  type TipoSolicitud,
  type EstadoSolped,
  type FiltrosSolped,
  type NumeroDeSolped,
  type OrdenDeListaSolped,
  type ResumenSolped,
  type Solped,
} from "@/lib/abastecimiento";
import { useListaServidor, useRetardado } from "@/lib/lista-servidor";
import { cargarContratosBreve, opcionesDeContrato, type ContratoBreve } from "@/lib/contratos";
import { anexoRaiz, cargarAnexos, type Anexo } from "@/lib/anexos";
import { actualizar } from "@/lib/crud";
import { cargarDashboard, type FilaCategoria } from "@/lib/dashboard";
import { formatearFecha, formatearNumero } from "@/lib/formato";
import { puede, usePuede, useUsuario } from "@/lib/sesion";

/**
 * Las solicitudes de pedido.
 *
 * El ciclo de una SOLPED empieza acá: alguien de faena pide, el administrador de
 * contrato aprueba la necesidad y recién entonces abastecimiento sale a cotizar.
 * Los precios no viven en este documento.
 */

const tonos: Record<EstadoSolped, Tono> = {
  borrador: "neutro",
  "en-aprobacion": "aviso",
  aprobada: "info",
  "en-cotizacion": "info",
  cotizada: "info",
  "en-compra": "info",
  parcial: "aviso",
  "por-entregar": "aviso",
  cerrada: "bueno",
  rechazada: "critico",
  anulada: "neutro",
};

type Filtrado =
  | "todas"
  | "por-aprobar"
  | "abiertas"
  | "en-cotizacion"
  | "en-compra"
  | "incompletas"
  | "por-entregar"
  | "cerradas"
  | "por-cotizar"
  | "cotizadas";

/* En el orden del camino de una solicitud: lo que se usa a diario primero y
   «Todas» al final, porque mirar las cerradas mezcladas casi nunca sirve. */
const opcionesPorTipo: Record<TipoSolicitud, { id: Filtrado; titulo: string }[]> = {
  solped: [
    { id: "abiertas", titulo: "Abiertas" },
    { id: "por-aprobar", titulo: "Por aprobar" },
    { id: "en-cotizacion", titulo: "En cotización" },
    { id: "en-compra", titulo: "En compra" },
    { id: "incompletas", titulo: "Faltan ítems" },
    { id: "por-entregar", titulo: "Por entregar" },
    { id: "cerradas", titulo: "Cerradas" },
    { id: "todas", titulo: "Todas" },
  ],
  solcot: [
    { id: "abiertas", titulo: "Abiertas" },
    { id: "por-cotizar", titulo: "Por cotizar" },
    { id: "cotizadas", titulo: "Cotizadas" },
    { id: "todas", titulo: "Todas" },
  ],
};

const CERRADAS: EstadoSolped[] = ["cerrada", "rechazada", "anulada"];
/** En una SOLCOT, «cotizada» es el final del camino. */
const CERRADAS_SOLCOT: EstadoSolped[] = ["cotizada", "anulada"];
/**
 * Qué estados deja ver cada filtro. Lo usan la consulta a la base y el número
 * de cada chip, así los dos nunca dicen cosas distintas.
 */
function reglaDeFiltro(filtro: Filtrado, tipo: TipoSolicitud) {
  const cerradas = tipo === "solcot" ? CERRADAS_SOLCOT : CERRADAS;
  const estados: EstadoSolped[] | null =
    filtro === "por-aprobar"
      ? ["en-aprobacion"]
      : filtro === "por-cotizar"
        ? ["aprobada"]
        : filtro === "cotizadas"
          ? ["cotizada"]
          : filtro === "en-cotizacion"
            ? ["aprobada", "en-cotizacion", "cotizada"]
            : filtro === "en-compra"
              ? ["en-compra", "parcial"]
              : filtro === "por-entregar"
                ? ["por-entregar"]
                : filtro === "cerradas"
                  ? cerradas
                  : null;
  return {
    estados,
    excluir: filtro === "abiertas" || filtro === "incompletas" ? cerradas : null,
    conCompra: filtro === "incompletas",
  };
}

const terminada = (s: Solped) => (s.tipo === "solcot" ? CERRADAS_SOLCOT : CERRADAS).includes(s.estado);

/** Lo que cambia entre la pantalla de SOLPED y la de SOLCOT. */
const textos: Record<TipoSolicitud, { ruta: string; titulo: string; descripcion: string; nuevo: string; buscar: string }> = {
  solped: {
    ruta: "/abastecimiento/solped/",
    titulo: "Solicitudes de pedido",
    descripcion:
      "Lo que faena necesita comprar. Se aprueba la necesidad, no el monto: los precios aparecen al cotizar, y el monto se autoriza después.",
    nuevo: "Nueva solicitud",
    buscar: "Buscar por N° de solicitud, solicitante, área o contrato…",
  },
  solcot: {
    ruta: "/abastecimiento/solcot/",
    titulo: "Solicitudes de cotización (SOLCOT)",
    descripcion: `Cuando solo se necesita saber cuánto cuesta algo. Va directo a Abastecimiento, sin aprobación, y queda cotizada con ${COTIZACIONES_SOLCOT} precios. Si se decide comprar, se convierte en SOLPED.`,
    nuevo: "Nueva SOLCOT",
    buscar: "Buscar por N° de SOLCOT, solicitante, área o contrato…",
  },
};

const opcionesOrden: { id: OrdenDeListaSolped; titulo: string }[] = [
  { id: "numero-desc", titulo: "N° mayor a menor" },
  { id: "numero-asc", titulo: "N° menor a mayor" },
  { id: "fecha-desc", titulo: "Más recientes" },
  { id: "fecha-asc", titulo: "Más antiguas" },
  { id: "requerida", titulo: "Fecha requerida (más próxima)" },
  { id: "antiguedad", titulo: "Más días abiertas" },
  { id: "solicitante", titulo: "Solicitante A–Z" },
];

const nombreMes = (aaaamm: string) => {
  const [a, m] = aaaamm.split("-").map(Number);
  const t = new Date(a, m - 1, 1).toLocaleDateString("es-CL", { month: "long", year: "numeric" });
  return t.charAt(0).toUpperCase() + t.slice(1);
};

type Datos = {
  contratos: ContratoBreve[];
  /** Para filtrar por anexo (Carpas): se controla como un contrato aparte. */
  anexos: Anexo[];
  categorias: FilaCategoria[];
  /** El maestro, para autocompletar los ítems al armar la solicitud. */
  articulos: Articulo[];
  /** Ítems que todavía faltan por comprar, por solicitud. */
  pendientes: Record<string, number>;
  /** Solo para proponer el siguiente N° al crear una solicitud. */
  numeros: NumeroDeSolped[];
  /** Las cifras de arriba, sobre todas las solicitudes (la lista trae solo las recientes). */
  resumen: ResumenSolped;
};

async function cargar(tipo: TipoSolicitud): Promise<Datos> {
  const [contratos, anexos, dashboard, articulos, pendientes, numeros, resumen] = await Promise.all([
    cargarContratosBreve({ conOficina: true }),
    // Sin anexos, el filtro ofrece solo los contratos, como antes.
    cargarAnexos().catch(() => [] as Anexo[]),
    cargarDashboard(),
    /* El catálogo no puede tumbar la pantalla: si la 0027 todavía no está
       aplicada, la solicitud se sigue armando escribiendo a mano. */
    cargarArticulos().catch(() => [] as Articulo[]),
    // Un dato de apoyo: si falla, la lista se ve igual, sin el aviso de faltantes.
    cargarPendientesPorSolped().catch(() => ({}) as Record<string, number>),
    cargarNumerosSolped(),
    cargarResumenSolped(tipo),
  ]);
  return { contratos, anexos, categorias: dashboard.categorias, articulos, pendientes, numeros, resumen };
}

/**
 * Abre el expediente de la solicitud que viene en la dirección (`?solped=SP-…`).
 *
 * Así llegan los avisos de la campana y del teléfono (0123): antes llevaban a la
 * lista y había que buscar la solicitud a mano. La solicitud se pide por su
 * código, porque puede no estar en la página de la lista que se ve. Después se
 * limpia la dirección, para que el mismo aviso se pueda volver a abrir.
 *
 * Va en su propio componente y dentro de `Suspense` porque lee la dirección.
 */
function AbrirDesdeAviso({ alAbrir, ruta }: { alAbrir: (s: Solped) => void; ruta: string }) {
  const router = useRouter();
  const id = useSearchParams().get("solped");

  useEffect(() => {
    if (!id) return;
    let vigente = true;
    cargarSolpedPorId(id)
      .then((s) => {
        if (vigente && s) alAbrir(s);
      })
      .catch(() => {})
      .finally(() => {
        if (vigente) router.replace(ruta);
      });
    return () => {
      vigente = false;
    };
    // `alAbrir` es un setState: no cambia entre renders.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [id]);

  return null;
}

/**
 * Los contratos del filtro, cada uno seguido de sus anexos («Carpas»): un anexo
 * se controla como un contrato aparte y tiene sus propias solicitudes. Elegir
 * el contrato muestra todo, anexos incluidos.
 */
function opcionesConAnexos(contratos: ContratoBreve[], anexos: Anexo[]) {
  return opcionesDeContrato(contratos).flatMap((c) => [
    c,
    ...anexos
      .filter((a) => a.contratoId === c.id && a.estado !== "anulado" && anexoRaiz(anexos, a.id) === a.id)
      .map((a) => ({ id: `${c.id}#${a.id}`, titulo: `  ↳ ${a.nombre?.trim() || `Anexo N°${a.numero}`}` })),
  ]);
}

/** En compra a medias: ya salió alguna orden y todavía faltan ítems por cubrir. */
const enCompraIncompleta = (s: Solped, pendientes: Record<string, number>) =>
  s.tipo === "solped" && !CERRADAS.includes(s.estado) && s.cantidadComprada > 0 && (pendientes[s.id] ?? 0) > 0;

export function VistaSolped({ tipo = "solped" }: { tipo?: TipoSolicitud }) {
  const usuario = useUsuario();
  const t = textos[tipo];
  // Con clave, la pantalla abre al tiro con lo último que se vio y se refresca por detrás.
  const { estado, recargar: recargarBase } = useConsulta<Datos>(
    () => cargar(tipo),
    `${usuario.id}:${usuario.empresa}:${tipo}-v4`,
  );
  const edicion = useEdicion<Solped>("solped");
  const [firmando, setFirmando] = useState<Solped | null>(null);
  const [expediente, setExpediente] = useState<Solped | null>(null);
  const [cotizando, setCotizando] = useState<Solped | null>(null);
  const [convirtiendo, setConvirtiendo] = useState<Solped | null>(null);

  /* La clave cambió (16-12-2026) para que todos partan en «Abiertas»: con la
     anterior, quien alguna vez tocó «Todas» seguía abriendo ahí. */
  const [filtroGuardado, setFiltro] = useFiltro<Filtrado>(`${tipo}:estado-v2`, "abiertas");
  // Un filtro que ya no existe en esta pantalla vuelve a «Abiertas».
  const filtro = opcionesPorTipo[tipo].some((o) => o.id === filtroGuardado) ? filtroGuardado : "abiertas";
  const [mias, setMias] = useFiltro(`${tipo}:mias`, false);
  const [mes, setMes] = useFiltro(`${tipo}:mes`, "");
  const [contrato, setContrato] = useFiltro(`${tipo}:contrato`, "");
  const [texto, setTexto] = useState("");
  const [orden, setOrden] = useState<OrdenDeListaSolped>("fecha-desc");
  const buscado = useRetardado(texto);

  const anexos = estado.estado === "listo" ? estado.datos.anexos : null;

  // Lo que la base resuelve. «Faltan ítems por comprar» además se afina acá abajo.
  const filtros = useMemo<FiltrosSolped>(() => {
    /* «contrato#anexo»: las solicitudes de ese anexo y de sus adendas. Mientras
       los anexos cargan, al menos el anexo mismo. */
    const [madre, raiz] = contrato.split("#");
    const delAnexo = raiz
      ? anexos
        ? anexos.filter((a) => a.contratoId === madre && anexoRaiz(anexos, a.id) === raiz).map((a) => a.id)
        : [raiz]
      : null;
    return {
      tipo,
      ...reglaDeFiltro(filtro, tipo),
      solicitante: mias ? usuario.id : null,
      contrato: madre ?? "",
      anexos: delAnexo,
      mes,
      texto: buscado,
      orden,
    };
  }, [tipo, filtro, mias, usuario.id, contrato, mes, buscado, orden, anexos]);

  const pendientes = estado.estado === "listo" ? estado.datos.pendientes : null;

  /* Cuántas hay detrás de cada chip, con el contrato, el mes y «Solo las mías»
     puestos (la búsqueda por texto no cuenta: cambia a cada letra). Sale de las
     filas livianas del resumen, sin otra consulta. */
  const filasResumen = estado.estado === "listo" ? estado.datos.resumen.filas : null;
  const conteos = useMemo(() => {
    if (!filasResumen) return null;
    const [madre, raiz] = contrato.split("#");
    const delAnexo =
      raiz && anexos ? new Set(anexos.filter((a) => a.contratoId === madre && anexoRaiz(anexos, a.id) === raiz).map((a) => a.id)) : null;
    const visibles = filasResumen.filter(
      (f) =>
        (!madre || f.contratoId === madre) &&
        (!raiz || (delAnexo ? delAnexo.has(f.anexoId ?? "") : f.anexoId === raiz)) &&
        (!mes || f.mes === mes) &&
        (!mias || f.solicitanteId === usuario.id),
    );
    const cuenta = {} as Record<Filtrado, number>;
    for (const o of opcionesPorTipo[tipo]) {
      const r = reglaDeFiltro(o.id, tipo);
      cuenta[o.id] = visibles.filter(
        (f) =>
          (!r.estados || r.estados.includes(f.estado)) &&
          (!r.excluir || !r.excluir.includes(f.estado)) &&
          (!r.conCompra || (f.cantidadComprada > 0 && (pendientes?.[f.id] ?? 0) > 0)),
      ).length;
    }
    return cuenta;
  }, [filasResumen, pendientes, contrato, anexos, mes, mias, usuario.id, tipo]);
  const soloIncompletas = useMemo(
    () => (filtro === "incompletas" && pendientes ? (s: Solped) => enCompraIncompleta(s, pendientes) : null),
    [filtro, pendientes],
  );

  const lista = useListaServidor<Solped, FiltrosSolped>({
    traer: cargarPaginaSolped,
    filtros,
    filtroLocal: soloIncompletas,
  });

  const recargar = () => {
    recargarBase();
    lista.recargar();
  };

  return (
    <>
      <Encabezado
        titulo={t.titulo}
        descripcion={t.descripcion}
        acciones={<BotonNuevo permiso="solped.crear" onClick={edicion.abrirNuevo}>{t.nuevo}</BotonNuevo>}
      />

      {/* Un aviso trae la solicitud en la dirección (`?solped=…`): se abre su expediente. */}
      <Suspense fallback={null}>
        <AbrirDesdeAviso alAbrir={setExpediente} ruta={t.ruta} />
      </Suspense>

      <Contenido consulta={estado}>
        {(datos) => (
          <>
            <Contenidos
              tipo={tipo}
              alConvertir={setConvirtiendo}
              alEnviado={recargar}
              datos={datos}
              lista={lista}
              filtro={filtro}
              alFiltrar={setFiltro}
              conteos={conteos}
              mias={mias}
              alCambiarMias={setMias}
              contratos={datos.contratos}
              contrato={contrato}
              alElegirContrato={setContrato}
              mes={mes}
              alElegirMes={setMes}
              texto={texto}
              alBuscar={setTexto}
              orden={orden}
              alOrdenar={setOrden}
              edicion={edicion}
              alFirmar={setFirmando}
              alVerExpediente={setExpediente}
              alCotizar={setCotizando}
            />

            {edicion.editando && (
              <FormularioSolped
                tipo={tipo}
                solped={edicion.registro}
                todas={datos.numeros}
                contratos={datos.contratos}
                categorias={datos.categorias}
                articulos={datos.articulos}
                alCerrar={edicion.cerrar}
                alGuardado={recargar}
              />
            )}

            {expediente && (
              <ExpedienteSolped
                solpedId={expediente.id}
                solicitud={expediente}
                titulo={`${expediente.numero} · ${expediente.contrato}`}
                alCerrar={() => setExpediente(null)}
                alCambiar={recargar}
                alConvertir={
                  expediente.tipo === "solcot"
                    ? () => {
                        setConvirtiendo(expediente);
                        setExpediente(null);
                      }
                    : undefined
                }
              />
            )}

            {convirtiendo && (
              <DialogoConvertir
                solcot={convirtiendo}
                datos={datos}
                alCerrar={() => setConvirtiendo(null)}
                alConvertida={recargar}
              />
            )}

            {cotizando && (
              <CotizacionesDeSolped
                solped={cotizando}
                alCerrar={() => setCotizando(null)}
                alCambiar={recargar}
              />
            )}

            {firmando && (
              <DialogoAprobacion
                solped={firmando}
                alCerrar={() => setFirmando(null)}
                alFirmado={recargar}
              />
            )}
          </>
        )}
      </Contenido>

      {edicion.historial && (
        <DialogoHistorial
          tabla="solped"
          registroId={edicion.historial.id}
          titulo={edicion.historial.titulo}
          abierto
          alCerrar={edicion.cerrarHistorial}
        />
      )}

      {edicion.adjuntos && (
        <DialogoAdjuntos
          tabla="solped"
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
  tipo,
  alConvertir,
  alEnviado,
  datos,
  lista,
  filtro,
  alFiltrar,
  conteos,
  mias,
  alCambiarMias,
  mes,
  contratos,
  contrato,
  alElegirContrato,
  alElegirMes,
  texto,
  alBuscar,
  orden,
  alOrdenar,
  edicion,
  alFirmar,
  alVerExpediente,
  alCotizar,
}: {
  tipo: TipoSolicitud;
  alConvertir: (s: Solped) => void;
  /** Una SOLCOT se mandó a Abastecimiento: la lista se relee. */
  alEnviado: () => void;
  datos: Datos;
  lista: ReturnType<typeof useListaServidor<Solped, FiltrosSolped>>;
  filtro: Filtrado;
  alFiltrar: (f: Filtrado) => void;
  /** Cuántas hay en cada chip; nulo mientras carga. */
  conteos: Record<Filtrado, number> | null;
  mias: boolean;
  alCambiarMias: (v: boolean) => void;
  contratos: ContratoBreve[];
  contrato: string;
  alElegirContrato: (c: string) => void;
  mes: string;
  alElegirMes: (m: string) => void;
  texto: string;
  alBuscar: (t: string) => void;
  orden: OrdenDeListaSolped;
  alOrdenar: (o: OrdenDeListaSolped) => void;
  edicion: ReturnType<typeof useEdicion<Solped>>;
  alFirmar: (s: Solped) => void;
  alVerExpediente: (s: Solped) => void;
  alCotizar: (s: Solped) => void;
}) {
  // Mandar a aprobar es de quien crea solicitudes; firmar, de quien aprueba.
  const permisos = { enviar: usePuede("solped.crear"), aprobar: usePuede("solped.aprobar") };
  const yo = useUsuario().id;
  const { resumen, pendientes } = datos;
  const solcot = tipo === "solcot";
  const t = textos[tipo];

  /* La SOLCOT no pasa por aprobación: «Enviar» la deja directo en manos de
     Abastecimiento, sin diálogo de firma. */
  const [enviando, setEnviando] = useState<string | null>(null);
  const [errorEnvio, setErrorEnvio] = useState<string | null>(null);
  async function enviar(s: Solped) {
    setEnviando(s.id);
    setErrorEnvio(null);
    try {
      await enviarSolcot(s.id);
      alEnviado();
    } catch (e) {
      setErrorEnvio(mensajeParaPersona(e, "VistaSolped"));
    } finally {
      setEnviando(null);
    }
  }

  if (resumen.cantidad === 0) {
    return (
      <div className="rounded-2xl border border-dashed border-mist-deep bg-white p-10 text-center">
        <p className="font-display text-lg font-semibold text-ink">
          {solcot ? "Todavía no hay SOLCOT" : "Todavía no hay solicitudes"}
        </p>
        <p className="mx-auto mt-2 max-w-md text-sm leading-relaxed text-ink-soft">
          {solcot
            ? `Cuando alguien necesite saber cuánto cuesta algo, lo pide acá. Va directo a Abastecimiento, que consigue ${COTIZACIONES_SOLCOT} cotizaciones; con la tercera queda cotizada y se le avisa a quien la pidió.`
            : "Cuando faena pida algo, se carga acá con sus ítems y queda esperando la aprobación del administrador de contrato."}
        </p>
      </div>
    );
  }

  return (
    <>
      {errorEnvio && (
        <p role="alert" className="mb-4 rounded-xl bg-peligro-suave px-4 py-3 text-sm font-medium text-peligro">
          {errorEnvio}
        </p>
      )}
      <Resumen
        datos={[
          solcot
            ? {
                etiqueta: "Por cotizar",
                valor: String(resumen.porAprobar),
                nota: resumen.porAprobar === 0 ? "Ninguna esperando a Abastecimiento" : "Enviadas y sin pedir precios todavía",
                acento: resumen.porAprobar > 0 ? "aviso" : "bueno",
              }
            : {
                etiqueta: "Esperando aprobación",
                valor: String(resumen.porAprobar),
                nota: resumen.porAprobar === 0 ? "Nada pendiente de firma" : "No se puede cotizar hasta que se firmen",
                acento: resumen.porAprobar > 0 ? "aviso" : "bueno",
              },
          {
            etiqueta: "Abiertas",
            valor: String(resumen.abiertas),
            nota: `de ${resumen.cantidad} ${solcot ? "SOLCOT" : "solicitudes"} en total`,
          },
          {
            etiqueta: "Trabadas",
            valor: String(resumen.trabadas),
            // Una solicitud que lleva más de una semana esperando ya es un problema, no una demora.
            nota: "Más de 7 días sin cerrarse",
            acento: resumen.trabadas > 0 ? "critico" : "bueno",
          },
          {
            etiqueta: "Urgentes",
            valor: String(resumen.urgentes),
            nota: "Marcadas como urgentes y todavía abiertas",
            acento: resumen.urgentes > 0 ? "aviso" : undefined,
          },
        ]}
      />

      <Panel
        titulo="Detalle"
        nota={`${lista.filas.length}${lista.hayMas ? "+" : ""} mostradas · ${resumen.cantidad} en total`}
        filtros={
          <Filtro
            etiqueta="Estado"
            opciones={opcionesPorTipo[tipo].map((o) => ({
              id: o.id,
              titulo: conteos ? `${o.titulo} (${formatearNumero(conteos[o.id])})` : o.titulo,
            }))}
            valor={filtro}
            alCambiar={alFiltrar}
          />
        }
      >
        <div className="flex flex-wrap items-center gap-3 border-b border-mist px-6 py-4 lg:px-8">
          <input
            type="search"
            value={texto}
            onChange={(e) => alBuscar(e.target.value)}
            placeholder={t.buscar}
            aria-label="Buscar solicitudes"
            className="min-w-[16rem] flex-1 rounded-full border border-mist-deep bg-white px-4 py-2 text-sm text-ink outline-none transition-colors placeholder:text-ink-soft/60 focus:border-cyan focus:ring-2 focus:ring-cyan/20"
          />
          <button
            type="button"
            onClick={() => alCambiarMias(!mias)}
            aria-pressed={mias}
            className={`rounded-full border px-4 py-2 text-sm font-semibold transition-colors ${
              mias ? "border-ink bg-ink text-white" : "border-mist-deep bg-white text-ink-soft hover:text-ink"
            }`}
          >
            Solo las mías
          </button>
          <select
            value={contrato}
            onChange={(e) => alElegirContrato(e.target.value)}
            aria-label="Contrato"
            className="max-w-[16rem] rounded-full border border-mist-deep bg-white px-4 py-2 text-sm font-semibold text-ink-soft"
          >
            <option value="">Todos los contratos</option>
            {opcionesConAnexos(contratos, datos.anexos).map((c) => (
              <option key={c.id} value={c.id}>
                {c.titulo}
              </option>
            ))}
          </select>
          <select
            value={mes}
            onChange={(e) => alElegirMes(e.target.value)}
            aria-label="Mes de emisión"
            className="rounded-full border border-mist-deep bg-white px-4 py-2 text-sm font-semibold text-ink-soft"
          >
            <option value="">Todos los meses</option>
            {resumen.meses.map((m) => (
              <option key={m} value={m}>
                {nombreMes(m)}
              </option>
            ))}
          </select>
          <select
            value={orden}
            onChange={(e) => alOrdenar(e.target.value as OrdenDeListaSolped)}
            aria-label="Ordenar por"
            className="rounded-full border border-mist-deep bg-white px-4 py-2 text-sm font-semibold text-ink-soft"
          >
            {opcionesOrden.map((o) => (
              <option key={o.id} value={o.id}>
                {o.titulo}
              </option>
            ))}
          </select>
        </div>

        {lista.error ? (
          <p role="alert" className="px-6 py-10 text-center text-sm text-peligro lg:px-8">
            No se pudo cargar la lista: {lista.error}{" "}
            <button type="button" onClick={lista.recargar} className="font-semibold underline">
              Reintentar
            </button>
          </p>
        ) : lista.cargando && lista.filas.length === 0 ? (
          <p className="px-6 py-14 text-center text-sm text-ink-soft lg:px-8">Cargando solicitudes…</p>
        ) : (
          <Tabla
            columnas={columnas(edicion, alFirmar, alVerExpediente, alCotizar, permisos, pendientes, {
              solcot,
              enviando,
              alEnviar: (s) => void enviar(s),
              alConvertir,
            }, yo)}
            filas={lista.filas}
            claveDe={(s) => s.id}
            vacio={texto || mes || mias || filtro !== "todas" ? "Ninguna solicitud con este filtro." : "Ninguna solicitud."}
          />
        )}

        {lista.hayMas && !lista.error && (
          <div className="flex justify-center border-t border-mist px-6 py-4">
            <button
              type="button"
              onClick={lista.cargarMas}
              disabled={lista.cargandoMas}
              className="rounded-full border border-mist-deep px-5 py-2 text-sm font-semibold text-ink-soft transition-colors hover:border-ink hover:text-ink disabled:opacity-60"
            >
              {lista.cargandoMas ? "Cargando…" : "Cargar más"}
            </button>
          </div>
        )}
      </Panel>
    </>
  );
}

const columnas = (
  edicion: ReturnType<typeof useEdicion<Solped>>,
  alFirmar: (s: Solped) => void,
  alVerExpediente: (s: Solped) => void,
  alCotizar: (s: Solped) => void,
  permisos: { enviar: boolean; aprobar: boolean },
  pendientes: Record<string, number>,
  solcot: {
    solcot: boolean;
    /** La SOLCOT que se está mandando a Abastecimiento. */
    enviando: string | null;
    alEnviar: (s: Solped) => void;
    alConvertir: (s: Solped) => void;
  },
  /** Quien mira: en sus propias solicitudes, «Por entregar» se dice «Por recibir tú». */
  yo: string | null = null,
): Columna<Solped>[] => [
  {
    clave: "numero",
    titulo: solcot.solcot ? "SOLCOT" : "Solicitud",
    encabezado: true,
    celda: (s) => (
      <button
        type="button"
        onClick={() => alVerExpediente(s)}
        className="text-left"
        title="Ver el expediente completo"
      >
        <span className="block font-semibold text-ink underline decoration-mist-deep underline-offset-4 hover:decoration-ink">
          {s.numero}
        </span>
        <span className="mt-0.5 block text-xs text-ink-soft">{s.contratoId}</span>
        {/* El enlace entre los dos documentos, a la vista en las dos listas. */}
        {s.origenSolcotNumero && (
          <span className="mt-0.5 block text-xs text-cyan-deep">Desde {s.origenSolcotNumero}</span>
        )}
        {s.solpedGeneradaNumero && (
          <span className="mt-0.5 block text-xs text-cyan-deep">Pasó a {s.solpedGeneradaNumero}</span>
        )}
      </button>
    ),
  },
  {
    clave: "solicita",
    titulo: "Solicita",
    celda: (s) => (
      <>
        <span className="block text-ink">{s.solicitanteNombre}</span>
        <span className="mt-0.5 block text-xs text-ink-soft">
          {[s.solicitanteCargo, s.area].filter(Boolean).join(" · ") || "—"}
        </span>
      </>
    ),
  },
  {
    clave: "items",
    titulo: "Ítems",
    derecha: true,
    celda: (s) => (
      <>
        <span className="block text-ink">{formatearNumero(s.items)}</span>
        <span className="mt-0.5 block text-xs text-ink-soft">
          {formatearNumero(s.cantidadPedida)} un
        </span>
      </>
    ),
  },
  ...(solcot.solcot
    ? [
        {
          clave: "cotizaciones",
          titulo: "Cotizaciones",
          derecha: true,
          celda: (s: Solped) => (
            <span
              className={
                s.cotizacionesRecibidas >= COTIZACIONES_SOLCOT ? "font-semibold text-exito" : "text-ink-soft"
              }
            >
              {s.cotizacionesRecibidas} de {COTIZACIONES_SOLCOT}
            </span>
          ),
        } satisfies Columna<Solped>,
      ]
    : []),
  {
    clave: "requerida",
    titulo: "Requerida",
    celda: (s) => (
      <span className="whitespace-nowrap text-ink-soft">{formatearFecha(s.fechaRequerida)}</span>
    ),
  },
  {
    clave: "dias",
    titulo: "Abierta",
    derecha: true,
    celda: (s) => {
      if (terminada(s)) return <span className="text-ink-soft">—</span>;
      const alerta = s.diasAbierta > 7;
      return (
        <span className={alerta ? "font-semibold text-peligro" : "text-ink-soft"}>
          {s.diasAbierta} d
        </span>
      );
    },
  },
  {
    clave: "estado",
    titulo: "Estado",
    celda: (s) => (
      <>
        <Chip tono={s.tipo === "solcot" && s.estado === "cotizada" ? "bueno" : tonos[s.estado]}>
          {s.estado === "por-entregar" && yo && s.solicitanteId === yo ? "Por recibir tú" : nombreEstado(s)}
        </Chip>
        {enCompraIncompleta(s, pendientes) && (
          <span className="mt-1 block text-xs font-semibold text-alerta">
            Faltan {pendientes[s.id]} de {s.items} ítems por comprar
          </span>
        )}
        {s.prioridad !== "normal" && (
          <span className="mt-1 block text-xs font-semibold uppercase tracking-wide text-alerta">
            {s.prioridad}
          </span>
        )}
      </>
    ),
  },
  {
    clave: "acciones",
    titulo: "",
    derecha: true,
    celda: (s) => (
      <div className="flex items-center justify-end gap-1">
        {(["aprobada", "en-cotizacion", "cotizada"].includes(s.estado) || enCompraIncompleta(s, pendientes)) && (
          <button
            type="button"
            onClick={() => alCotizar(s)}
            className="rounded-full border border-mist-deep px-3 py-1.5 text-xs font-semibold text-ink-soft transition-colors hover:border-ink hover:text-ink"
          >
            {s.tipo === "solcot" && s.estado === "cotizada" ? "Ver precios" : "Cotizar"}
          </button>
        )}
        {s.tipo === "solped" && yo && s.solicitanteId === yo && s.estado === "por-entregar" && (
          <button
            type="button"
            onClick={() => alVerExpediente(s)}
            className="whitespace-nowrap rounded-full bg-cyan-deep px-3 py-1.5 text-xs font-semibold text-white transition-colors hover:bg-cyan-hondo"
          >
            ¿Te llegó?
          </button>
        )}
        {/* SOLCOT: con precios en la mano, se puede pasar a comprar. */}
        {s.tipo === "solcot" && permisos.enviar && s.cotizacionesRecibidas > 0 && !s.solpedGeneradaId && s.estado !== "anulada" && (
          <button
            type="button"
            onClick={() => solcot.alConvertir(s)}
            className="whitespace-nowrap rounded-full bg-cyan-deep px-3 py-1.5 text-xs font-semibold text-white transition-colors hover:bg-cyan-hondo"
          >
            Convertir en SOLPED
          </button>
        )}
        {s.tipo === "solcot" && s.estado === "borrador" && permisos.enviar && (
          <button
            type="button"
            onClick={() => solcot.alEnviar(s)}
            disabled={solcot.enviando === s.id}
            className="whitespace-nowrap rounded-full bg-cyan-deep px-3 py-1.5 text-xs font-semibold text-white transition-colors hover:bg-cyan-hondo disabled:cursor-wait disabled:opacity-70"
          >
            {solcot.enviando === s.id ? "Enviando…" : "Enviar a Abastecimiento"}
          </button>
        )}
        {s.tipo === "solped" && ((s.estado === "borrador" && permisos.enviar) ||
          (s.estado === "en-aprobacion" && permisos.aprobar) ||
          (s.estado === "rechazada" && permisos.aprobar)) && (
          <button
            type="button"
            onClick={() => alFirmar(s)}
            className="rounded-full border border-mist-deep px-3 py-1.5 text-xs font-semibold text-ink-soft transition-colors hover:border-ink hover:text-ink"
          >
            {s.estado === "borrador" ? "Enviar a aprobación" : s.estado === "rechazada" ? "Reabrir" : "Autorizar"}
          </button>
        )}
        <AccionesFila
          permiso="solped.crear"
          alEditar={() => edicion.abrirEdicion(s)}
          alVerHistorial={() => edicion.verHistorial(s.id, `${s.numero} · ${s.contrato}`)}
          alVerAdjuntos={() => edicion.verAdjuntos(s.id, `${s.numero} · ${s.contrato}`)}
          alVerRespaldo={() => edicion.abrirRespaldo(s.id, `${s.numero} · ${s.contrato}`)}
          cuantosAdjuntos={edicion.cuantosAdjuntos(s.id)}
        />
      </div>
    ),
  },
];

/* ── Convertir una SOLCOT en SOLPED ───────────────────────────────────────── */

/**
 * Con los precios en la mano, deciden comprar. No se vuelve a escribir nada: la
 * SOLPED nace con los mismos ítems y las cotizaciones que ya respondieron, y va
 * a aprobación del ADC como cualquier otra. Al aprobarla queda «Cotizada» y
 * Abastecimiento elige proveedor y emite la orden (0132).
 */
function DialogoConvertir({
  solcot,
  datos,
  alCerrar,
  alConvertida,
}: {
  solcot: Solped;
  datos: Datos;
  alCerrar: () => void;
  alConvertida: () => void;
}) {
  const [procesando, setProcesando] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [lista, setLista] = useState<{ numero: string } | null>(null);
  const contrato = datos.contratos.find((c) => c.id === solcot.contratoId);

  async function convertir() {
    setProcesando(true);
    setError(null);
    try {
      const hecha = await convertirSolcotEnSolped(solcot, datos.numeros, contrato);
      setLista(hecha);
      alConvertida();
    } catch (e) {
      setError(mensajeParaPersona(e, "VistaSolped"));
    } finally {
      setProcesando(false);
    }
  }

  return (
    <Dialogo
      titulo={`Convertir ${solcot.numero} en SOLPED`}
      descripcion={`${solcot.contrato} · ${solcot.items} ítems · ${solcot.cotizacionesRecibidas} ${solcot.cotizacionesRecibidas === 1 ? "cotización" : "cotizaciones"}`}
      abierto
      alCerrar={alCerrar}
      ancho="max-w-xl"
    >
      <div className="px-6 py-6">
        {lista ? (
          <div className="rounded-xl bg-exito-suave px-4 py-3 text-sm font-medium text-exito">
            Listo: se creó la <strong>{lista.numero}</strong> y quedó esperando la aprobación del administrador de
            contrato. Al aprobarla, Abastecimiento ya tiene los precios para elegir proveedor y emitir la orden.
          </div>
        ) : (
          <>
            <p className="text-sm leading-relaxed text-ink-soft">
              Se crea una <strong className="text-ink">solicitud de compra</strong> con los mismos ítems y las{" "}
              {solcot.cotizacionesRecibidas} cotizaciones que ya respondieron, enlazada a esta SOLCOT. Va a{" "}
              <strong className="text-ink">aprobación</strong> como cualquier otra: lo que se compra sí compromete
              plata.
            </p>
            <p className="mt-3 text-sm leading-relaxed text-ink-soft">
              Si hay que cambiar cantidades, se edita la SOLPED nueva antes de que la aprueben. Una SOLCOT se convierte
              una sola vez.
            </p>
          </>
        )}

        {error && (
          <p role="alert" className="mt-4 rounded-xl bg-peligro-suave px-4 py-3 text-sm font-medium text-peligro">
            {error}
          </p>
        )}
      </div>

      <div className="flex flex-wrap justify-end gap-3 border-t border-mist px-6 py-5">
        {lista ? (
          <Link
            href="/abastecimiento/solped/"
            className="rounded-full bg-cyan-deep px-6 py-2.5 text-sm font-semibold text-white transition-colors hover:bg-cyan-hondo"
          >
            Ir a Solicitudes de pedido
          </Link>
        ) : (
          <>
            <button
              type="button"
              onClick={alCerrar}
              disabled={procesando}
              className="rounded-full border border-mist-deep px-5 py-2.5 text-sm font-semibold text-ink-soft transition-colors hover:border-ink hover:text-ink disabled:opacity-50"
            >
              Cancelar
            </button>
            <button
              type="button"
              onClick={() => void convertir()}
              disabled={procesando}
              className="rounded-full bg-cyan-deep px-6 py-2.5 text-sm font-semibold text-white transition-colors hover:bg-cyan-hondo disabled:cursor-wait disabled:opacity-70"
            >
              {procesando ? "Creando…" : "Crear la SOLPED"}
            </button>
          </>
        )}
      </div>
    </Dialogo>
  );
}

/* ── Firmar ───────────────────────────────────────────────────────────────── */

/**
 * Enviar a aprobación y autorizar.
 *
 * Son dos cosas distintas y por eso el diálogo cambia: enviar solo mueve el
 * estado; autorizar deja una firma con nombre, cargo y motivo, que no se puede
 * editar ni borrar después. La base además exige que quien firma tenga rol de
 * administrador de contrato o de gerencia.
 */
function DialogoAprobacion({
  solped,
  alCerrar,
  alFirmado,
}: {
  solped: Solped;
  alCerrar: () => void;
  alFirmado: () => void;
}) {
  const usuario = useUsuario();
  const enviando = solped.estado === "borrador";
  const reabriendo = solped.estado === "rechazada";
  const { estado } = useConsulta<Aprobacion[]>(() => cargarAprobaciones("solped", solped.id));

  const [comentario, setComentario] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [procesando, setProcesando] = useState(false);

  // Firma quien tenga el permiso, sea cual sea su cargo. La base lo vuelve a
  // revisar al guardar la firma (`puede_aprobar`).
  const puedeFirmar = puede(usuario, "solped.aprobar");

  async function ejecutar(accion: "aprobado" | "rechazado" | "enviar" | "reabrir") {
    setError(null);
    setProcesando(true);
    try {
      if (accion === "reabrir") {
        if (comentario.trim().length < 5) throw new Error("Cuenta por qué se reabre (mínimo 5 caracteres): queda registrado.");
        // Queda la firma «Devolvió» con el motivo, y la solicitud vuelve a esperar autorización.
        await firmar({
          documento: "solped",
          registroId: solped.id,
          monto: null,
          accion: "devuelto",
          usuario: { id: usuario.id, nombre: usuario.nombre, cargo: usuario.cargo, rol: usuario.rol },
          comentario,
        });
        await actualizar("solped", solped.id, { estado: "en-aprobacion", motivo_cierre: null });
      } else if (accion === "enviar") {
        await actualizar("solped", solped.id, { estado: "en-aprobacion" });
      } else {
        await firmar({
          documento: "solped",
          registroId: solped.id,
          monto: null,
          accion,
          usuario: { id: usuario.id, nombre: usuario.nombre, cargo: usuario.cargo, rol: usuario.rol },
          comentario,
        });
        await actualizar("solped", solped.id, {
          estado: accion === "aprobado" ? "aprobada" : "rechazada",
        });
      }
      alFirmado();
      alCerrar();
    } catch (e) {
      setError(mensajeParaPersona(e, "VistaSolped"));
    } finally {
      setProcesando(false);
    }
  }

  return (
    <Dialogo
      titulo={enviando ? "Enviar a aprobación" : reabriendo ? `Reabrir ${solped.numero}` : `Autorizar ${solped.numero}`}
      descripcion={`${solped.numero} · ${solped.contrato} · ${solped.items} ítems`}
      abierto
      alCerrar={alCerrar}
      ancho="max-w-xl"
    >
      <div className="px-6 py-6">
        {enviando ? (
          <p className="text-sm leading-relaxed text-ink-soft">
            La solicitud queda esperando la firma del administrador de contrato. Hasta
            entonces no se puede salir a cotizar.
          </p>
        ) : (
          <>
            {reabriendo ? (
              <p className="text-sm leading-relaxed text-ink-soft">
                Esta solicitud está <strong className="text-ink">rechazada</strong>. Si fue un
                error, reábrela: vuelve a «Por aprobar» y la autorizas de nuevo. Queda una
                firma «Devolvió» con tu nombre y el motivo.
              </p>
            ) : (
              <p className="text-sm leading-relaxed text-ink-soft">
                Lo que se autoriza acá es la <strong className="text-ink">necesidad</strong>: si
                hace falta comprar esto o no. El monto se autoriza después, cuando haya
                cotizaciones y se sepa cuánto cuesta.
              </p>
            )}

            {!puedeFirmar && (
              <p className="mt-4 rounded-xl bg-alerta-suave px-4 py-3 text-sm text-alerta">
                Tu acceso no incluye <strong>Aprobar solicitudes</strong>. Pídeselo al
                administrador de Abastecimiento.
              </p>
            )}

            <label className="mt-5 block">
              <span className="text-xs font-semibold uppercase tracking-[0.12em] text-ink-soft">
                Comentario
              </span>
              <textarea
                value={comentario}
                onChange={(e) => setComentario(e.target.value)}
                rows={3}
                placeholder="Se aprueba con cargo al presupuesto de EPP del mes."
                className="mt-2 w-full rounded-xl border border-mist-deep bg-white px-3.5 py-2.5 text-sm text-ink outline-none transition-colors focus:border-cyan"
              />
              <span className="mt-1.5 block text-xs text-ink-soft">
                Queda guardado con tu nombre y la hora. Una firma no se edita después.
              </span>
            </label>
          </>
        )}

        {estado.estado === "listo" && estado.datos.length > 0 && (
          <div className="mt-6 border-t border-mist pt-5">
            <h4 className="text-xs font-semibold uppercase tracking-[0.12em] text-ink-soft">
              Firmas anteriores
            </h4>
            <ul className="mt-3 flex flex-col gap-2">
              {estado.datos.map((a) => (
                <li key={a.id} className="text-sm">
                  <span className="font-semibold text-ink">
                    {a.accion === "aprobado" ? "Aprobó" : a.accion === "rechazado" ? "Rechazó" : "Devolvió"}
                  </span>{" "}
                  <span className="text-ink-soft">
                    {a.usuarioNombre}
                    {a.usuarioCargo ? ` · ${a.usuarioCargo}` : ""} ·{" "}
                    {new Date(a.ocurridoEn).toLocaleString("es-CL", {
                      day: "2-digit",
                      month: "short",
                      hour: "2-digit",
                      minute: "2-digit",
                    })}
                  </span>
                  {a.comentario && (
                    <span className="mt-0.5 block text-ink-soft">“{a.comentario}”</span>
                  )}
                </li>
              ))}
            </ul>
          </div>
        )}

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
        <button
          type="button"
          onClick={alCerrar}
          disabled={procesando}
          className="rounded-full border border-mist-deep px-5 py-2.5 text-sm font-semibold text-ink-soft transition-colors hover:border-ink hover:text-ink disabled:opacity-50"
        >
          Cancelar
        </button>

        {enviando ? (
          <button
            type="button"
            onClick={() => void ejecutar("enviar")}
            disabled={procesando}
            className="rounded-full bg-cyan-deep px-6 py-2.5 text-sm font-semibold text-white transition-colors hover:bg-cyan-hondo disabled:cursor-wait disabled:opacity-70"
          >
            {procesando ? "Enviando…" : "Enviar a aprobación"}
          </button>
        ) : reabriendo ? (
          <button
            type="button"
            onClick={() => void ejecutar("reabrir")}
            disabled={procesando || !puedeFirmar}
            className="rounded-full bg-cyan-deep px-6 py-2.5 text-sm font-semibold text-white transition-colors hover:bg-cyan-hondo disabled:cursor-wait disabled:opacity-70"
          >
            {procesando ? "Reabriendo…" : "Reabrir solicitud"}
          </button>
        ) : (
          <>
            <button
              type="button"
              onClick={() => void ejecutar("rechazado")}
              disabled={procesando || !puedeFirmar}
              className="rounded-full border border-peligro-borde px-5 py-2.5 text-sm font-semibold text-peligro transition-colors hover:bg-peligro-suave disabled:opacity-50"
            >
              Rechazar
            </button>
            <button
              type="button"
              onClick={() => void ejecutar("aprobado")}
              disabled={procesando || !puedeFirmar}
              className="rounded-full bg-cyan-deep px-6 py-2.5 text-sm font-semibold text-white transition-colors hover:bg-cyan-hondo disabled:cursor-wait disabled:opacity-70"
            >
              {procesando ? "Firmando…" : "Aprobar"}
            </button>
          </>
        )}
      </div>
    </Dialogo>
  );
}
