"use client";

import { SeccionRespaldos, useRespaldos } from "@/components/ui/Respaldos";
import { useFiltro } from "@/lib/vista-guardada";
import { useEffect, useMemo, useState } from "react";
import { ActasDeArriendo } from "@/components/ActasDeArriendo";
import { DialogoAdjuntos } from "../ui/Adjuntos";
import { Boton } from "../ui/Boton";
import { Chip } from "../ui/Chip";
import {
  Ancho, CampoFecha, CampoNumero, CampoSeleccion, CampoTexto, Campos, Confirmacion, Dialogo, Pie,
  useBorrado, useFormulario,
} from "../ui/Formulario";
import { AccionesFila, BotonNuevo, DialogoHistorial, useEdicion } from "../ui/Historial";
import { SelectorAnexo } from "../ui/SelectorAnexo";
import { Tabla, Total, type Columna } from "../ui/Tabla";
import { CampoFiltro, Contenido, Desplegable, Encabezado, Filtro, Panel, Resumen } from "../ui/Vista";
import { cargarProveedores, type Proveedor } from "@/lib/abastecimiento";
import { cargarAnexos, type Anexo } from "@/lib/anexos";
import {
  cargarArriendos, cargarDocumentosRespaldo, cargarLineasDeOrden, costoMensual, cubiertoHasta, enUso, estadoDe,
  estadosArriendo, guardarRespaldos, modalidadesArriendo, periodoPropuesto, separable, separarArriendo, tiposArriendo, tiposRespaldo,
  type Arriendo, type DocumentoRespaldo, type EstadoArriendo, type ModalidadArriendo, type MonedaArriendo,
  type RespaldoBorrador, type TipoArriendo, type TipoRespaldo,
} from "@/lib/arriendos";
import { actualizar, crearConId } from "@/lib/crud";
import { useConsulta } from "@/lib/consulta";
import { cargarContratosBreve, opcionesDeContrato, type ContratoBreve } from "@/lib/contratos";
import { formatearFecha, formatearMonto, formatearNumero, formatearPesos, formatearUf } from "@/lib/formato";
import { usePuede, useUsuario } from "@/lib/sesion";
import { useUfHoy } from "@/lib/uf";
import { opcionesDeUnidad, unidadDe, unidades } from "@/lib/unidades";

/**
 * Abastecimiento → Arriendos (0135/0136): qué tiene arrendado la empresa,
 * dónde, a quién y si está al día. La vigencia la mandan sus respaldos —las
 * OC, los pagos al contado y los estados de pago que lo pagan, cada uno con el
 * período que cubre—. No suma costo: el costo ya está en esos documentos.
 * Lo edita Abastecimiento.
 */

const TABLA = "arriendos";
const PERMISO = "ordenes.emitir";

type Datos = { arriendos: Arriendo[]; contratos: ContratoBreve[]; anexos: Anexo[]; proveedores: Proveedor[] };

async function cargar(): Promise<Datos> {
  const [arriendos, contratos, anexos, proveedores] = await Promise.all([
    cargarArriendos(),
    cargarContratosBreve({ conOficina: true }),
    cargarAnexos().catch(() => [] as Anexo[]),
    cargarProveedores().catch(() => [] as Proveedor[]),
  ]);
  return { arriendos, contratos, anexos, proveedores };
}

type Estatus = "en_uso" | EstadoArriendo | "todos";

const estatus: { id: Estatus; titulo: string }[] = [
  { id: "en_uso", titulo: "En uso" },
  { id: "sin_oc", titulo: "Sin OC al día" },
  { id: "por_renovar", titulo: "Por renovar" },
  { id: "devuelto", titulo: "Devueltos" },
  { id: "todos", titulo: "Todos" },
];

const tonoEstado: Record<EstadoArriendo, "bueno" | "aviso" | "critico" | "neutro"> = {
  al_dia: "bueno",
  por_renovar: "aviso",
  sin_oc: "critico",
  sin_respaldo: "aviso",
  devuelto: "neutro",
};

const unidadDeModalidad = (m: ModalidadArriendo) => modalidadesArriendo.find((x) => x.id === m)!;
const cortoDe = (t: TipoRespaldo) => tiposRespaldo.find((x) => x.id === t)!.corto;

function tarifaTexto(a: { tarifa: number; moneda: MonedaArriendo; modalidad: ModalidadArriendo }) {
  const monto = a.moneda === "UF" ? `${formatearUf(a.tarifa)} UF` : formatearPesos(a.tarifa);
  return `${monto} / ${unidadDeModalidad(a.modalidad).unidad}`;
}

export function VistaArriendos() {
  const usuario = useUsuario();
  const { estado, recargar } = useConsulta<Datos>(cargar, `${usuario.id}:${usuario.empresa}:arriendos-v2`);
  const edicion = useEdicion<Arriendo>(TABLA);

  return (
    <>
      <Encabezado
        titulo="Arriendos"
        descripcion="Lo que la empresa tiene arrendado: vehículos, maquinaria, equipos y contenedores. Cada arriendo se respalda con las OC, los pagos al contado o los estados de pago que lo pagan, y de ellos sale si está al día: cuando el último período pagado termina y el equipo no se ha devuelto, falta la OC del período. No suma costo: el costo ya está en esos documentos. Cada equipo lleva sus actas de entrega y devolución (fotos y firma), que fijan cuándo llegó y cuándo se devolvió; el contrato del proveedor se adjunta con el clip."
        acciones={<BotonNuevo permiso={PERMISO} onClick={edicion.abrirNuevo}>Nuevo arriendo</BotonNuevo>}
      />

      <Contenido consulta={estado}>
        {(datos) => (
          <>
            <Contenidos datos={datos} edicion={edicion} recargar={recargar} />
            {edicion.editando && (
              <FormularioArriendo
                registro={edicion.registro}
                contratos={datos.contratos}
                proveedores={datos.proveedores}
                alCerrar={edicion.cerrar}
                alGuardado={recargar}
              />
            )}
          </>
        )}
      </Contenido>

      {edicion.historial && (
        <DialogoHistorial tabla={TABLA} registroId={edicion.historial.id} titulo={edicion.historial.titulo}
          abierto alCerrar={edicion.cerrarHistorial} />
      )}
      {edicion.adjuntos && (
        <DialogoAdjuntos tabla={TABLA} registroId={edicion.adjuntos.id} titulo={edicion.adjuntos.titulo}
          abierto alCerrar={edicion.cerrarAdjuntos} alCambiar={edicion.recontarAdjuntos} />
      )}
    </>
  );
}

function Contenidos({ datos, edicion, recargar }: { datos: Datos; edicion: ReturnType<typeof useEdicion<Arriendo>>; recargar: () => void }) {
  const { arriendos: todos, contratos, anexos } = datos;
  const uf = useUfHoy();
  const valorUf = uf?.valorHoy ?? null;
  const [centro, setCentro] = useFiltro("arriendos:centro", "todos");
  const [tipo, setTipo] = useFiltro<"todos" | TipoArriendo>("arriendos:tipo", "todos");
  const [filtro, setFiltro] = useFiltro<Estatus>("arriendos:estado", "en_uso");
  const [texto, setTexto] = useState("");
  const [actas, setActas] = useState<Arriendo | null>(null);
  const puedeEditar = usePuede(PERMISO);
  const [separando, setSeparando] = useState<Arriendo | null>(null);

  /* Carpas es un anexo de Misceláneos: cada anexo se mira como un centro de costo aparte. */
  const unidadDeFila = (a: Arriendo) => unidadDe(anexos, a.contratoId, a.anexoId);
  const opcionesCentro = useMemo(
    () => opcionesDeUnidad(unidades(contratos, anexos), todos.map((a) => unidadDe(anexos, a.contratoId, a.anexoId))),
    [contratos, anexos, todos],
  );
  const nombreCentro = useMemo(() => new Map(opcionesCentro.map((o) => [o.id, o.titulo])), [opcionesCentro]);

  const visibles = useMemo(() => {
    const buscado = texto.trim().toLowerCase();
    return todos.filter((a) => {
      if (centro !== "todos" && unidadDeFila(a) !== centro) return false;
      if (tipo !== "todos" && a.tipo !== tipo) return false;
      const e = estadoDe(a);
      if (filtro === "en_uso" ? !enUso(a) : filtro !== "todos" && e !== filtro) return false;
      if (buscado) {
        const documentos = a.respaldos.map((r) => r.etiqueta).join(" ");
        if (!`${a.descripcion} ${a.identificador ?? ""} ${a.proveedor} ${a.referencia ?? ""} ${a.faena ?? ""} ${documentos}`.toLowerCase().includes(buscado)) return false;
      }
      return true;
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [todos, anexos, centro, tipo, filtro, texto]);

  /* Las tarjetas siguen el centro y el tipo, pero miran siempre lo que está en uso. */
  const base = todos.filter((a) => enUso(a) && (centro === "todos" || unidadDeFila(a) === centro) && (tipo === "todos" || a.tipo === tipo));
  const equipos = base.reduce((t, a) => t + a.cantidad, 0);
  const costos = base.map((a) => costoMensual(a, valorUf));
  const mensual = costos.reduce<number>((t, c) => t + (c ?? 0), 0);
  const sinEstimar = costos.filter((c) => c === null).length;
  const porRenovar = base.filter((a) => estadoDe(a) === "por_renovar");
  const sinOc = base.filter((a) => estadoDe(a) === "sin_oc");
  const sinRespaldo = base.filter((a) => estadoDe(a) === "sin_respaldo");
  const sumaVisibles = visibles.reduce<number>((t, a) => t + (costoMensual(a, valorUf) ?? 0), 0);

  return (
    <>
      <Resumen
        datos={[
          {
            etiqueta: "Arrendado hoy",
            valor: formatearNumero(equipos),
            nota: `${base.length} ${base.length === 1 ? "ficha" : "fichas"} · ${resumenTipos(base)}`,
          },
          {
            etiqueta: "Costo mensual estimado",
            valor: formatearMonto(mensual),
            nota: `Neto, según la tarifa${sinEstimar > 0 ? ` · ${sinEstimar} sin estimar (por día u hora, sin días al mes)` : ""}`,
          },
          {
            etiqueta: "Por renovar",
            valor: String(porRenovar.length),
            nota: porRenovar.length > 0 ? "Su período pagado termina en 7 días: preparar la OC o la devolución" : "Ninguno en los próximos 7 días",
            acento: porRenovar.length > 0 ? "aviso" : undefined,
          },
          {
            etiqueta: "Sin OC al día",
            valor: String(sinOc.length),
            nota: sinOc.length > 0
              ? `Terminó su período pagado y no se ha devuelto${sinRespaldo.length > 0 ? ` · ${sinRespaldo.length} sin ningún respaldo` : ""}`
              : sinRespaldo.length > 0 ? `${sinRespaldo.length} sin ningún respaldo` : "Todo respaldado",
            acento: sinOc.length > 0 ? "critico" : sinRespaldo.length > 0 ? "aviso" : "bueno",
          },
        ]}
      />

      <Panel
        titulo="Detalle"
        nota={`${visibles.length} de ${todos.length} ${todos.length === 1 ? "arriendo" : "arriendos"} · tarifas y costos netos`}
        filtrosAbajo
        filtros={
          <>
            <CampoFiltro etiqueta="Centro de costo">
              <Desplegable etiqueta="Centro de costo" valor={centro} alCambiar={setCentro}
                grupos={[{ opciones: opcionesCentro.map((o) => ({ ...o, titulo: o.id === "todos" ? "Todos los centros" : o.titulo })) }]} />
            </CampoFiltro>
            <CampoFiltro etiqueta="Tipo">
              <Desplegable etiqueta="Tipo" valor={tipo} alCambiar={(v) => setTipo(v as "todos" | TipoArriendo)}
                grupos={[{ opciones: [{ id: "todos", titulo: "Todos los tipos" }, ...tiposArriendo] }]} />
            </CampoFiltro>
            <CampoFiltro etiqueta="Estado">
              <Filtro etiqueta="Estado" opciones={estatus} valor={filtro} alCambiar={setFiltro} />
            </CampoFiltro>
            <CampoFiltro etiqueta="Buscar">
              <input
                type="search"
                value={texto}
                onChange={(e) => setTexto(e.target.value)}
                placeholder="Equipo, patente, proveedor u OC…"
                aria-label="Buscar arriendos"
                className="w-56 rounded-full border border-mist-deep bg-white px-4 py-2 text-xs text-ink outline-none transition-colors placeholder:text-ink-soft/60 focus:border-cyan focus:ring-2 focus:ring-cyan/20"
              />
            </CampoFiltro>
          </>
        }
      >
        <Tabla
          columnas={columnas(edicion, (a) => nombreCentro.get(unidadDeFila(a)) ?? a.contratoId, valorUf, setActas, puedeEditar ? setSeparando : null)}
          filas={visibles}
          claveDe={(a) => a.id}
          vacio={todos.length === 0 ? "Todavía no hay arriendos registrados. Crea el primero con «Nuevo arriendo»." : "Ningún arriendo con estos filtros."}
          pie={visibles.length > 1 ? (
            <>
              <Total colSpan={4}>Total al mes</Total>
              <Total derecha>{formatearMonto(sumaVisibles)}</Total>
              <Total colSpan={3} />
            </>
          ) : undefined}
        />
      </Panel>
      {/* Firmar un acta cambia las fechas de la ficha (0160): al cerrar se vuelve a leer. */}
      {actas && <ActasDeArriendo arriendo={actas} alCerrar={() => { setActas(null); recargar(); }} />}
      {separando && <ConfirmarSeparar arriendo={separando} alCerrar={() => setSeparando(null)} alHecho={() => { setSeparando(null); recargar(); }} />}
    </>
  );
}

function resumenTipos(ls: Arriendo[]) {
  const partes = tiposArriendo
    .map((t) => ({ t, n: ls.filter((a) => a.tipo === t.id).reduce((s, a) => s + a.cantidad, 0) }))
    .filter((x) => x.n > 0)
    .map((x) => `${formatearNumero(x.n)} ${x.t.titulo.toLowerCase()}`);
  return partes.length > 0 ? partes.join(", ") : "nada en uso";
}

const columnas = (
  edicion: ReturnType<typeof useEdicion<Arriendo>>,
  centroDe: (a: Arriendo) => string,
  valorUf: number | null,
  alVerActas: (a: Arriendo) => void,
  alSeparar: ((a: Arriendo) => void) | null,
): Columna<Arriendo>[] => [
  {
    clave: "equipo",
    titulo: "Equipo",
    encabezado: true,
    celda: (a) => (
      <>
        <span className="block font-semibold text-ink">
          {a.cantidad !== 1 && <span className="text-ink-soft">{formatearNumero(a.cantidad)} × </span>}
          {a.descripcion}
        </span>
        <span className="mt-0.5 block text-xs text-ink-soft">
          {[tiposArriendo.find((t) => t.id === a.tipo)?.titulo, a.identificador, a.conOperador && "con operador", a.conCombustible && "con combustible"].filter(Boolean).join(" · ")}
        </span>
      </>
    ),
  },
  {
    clave: "proveedor",
    titulo: "Proveedor",
    celda: (a) => (
      <>
        <span className="block text-ink">{a.proveedor}</span>
        {a.referencia && <span className="mt-0.5 block text-xs text-ink-soft">{a.referencia}</span>}
      </>
    ),
  },
  {
    clave: "centro",
    titulo: "Centro de costo",
    celda: (a) => (
      <>
        <span className="block text-ink">{centroDe(a)}</span>
        {a.faena && <span className="mt-0.5 block text-xs text-ink-soft">{a.faena}</span>}
      </>
    ),
  },
  {
    clave: "tarifa",
    titulo: "Tarifa",
    derecha: true,
    celda: (a) => (
      <>
        <span className="block whitespace-nowrap text-ink">{tarifaTexto(a)}</span>
        {a.modalidad !== "mes" && a.unidadesMes && (
          <span className="mt-0.5 block text-xs text-ink-soft">{formatearNumero(a.unidadesMes)} {unidadDeModalidad(a.modalidad).plural} al mes</span>
        )}
      </>
    ),
  },
  {
    clave: "mensual",
    titulo: "Al mes",
    derecha: true,
    celda: (a) => {
      const c = costoMensual(a, valorUf);
      return c === null
        ? <span className="text-xs text-ink-soft">Sin estimar</span>
        : <span className="font-semibold text-ink">{formatearMonto(c)}</span>;
    },
  },
  {
    clave: "cubierto",
    titulo: "Pagado hasta",
    celda: (a) => {
      const hasta = cubiertoHasta(a);
      const ultimo = a.respaldos[0];
      if (a.devueltoEl) return <span className="whitespace-nowrap text-xs text-ink-soft">Devuelto el {formatearFecha(a.devueltoEl)}</span>;
      if (!hasta || !ultimo) return <span className="text-xs text-ink-soft">Sin OC ni pago enlazado</span>;
      return (
        <span className="whitespace-nowrap text-xs text-ink-soft">
          <span className="block text-sm text-ink">{formatearFecha(hasta)}</span>
          {cortoDe(ultimo.tipo)} {ultimo.etiqueta}
          {a.respaldos.length > 1 && ` · ${a.respaldos.length} documentos`}
        </span>
      );
    },
  },
  {
    clave: "estado",
    titulo: "Estado",
    celda: (a) => {
      const e = estadoDe(a);
      return <Chip tono={tonoEstado[e]}>{estadosArriendo.find((x) => x.id === e)?.titulo}</Chip>;
    },
  },
  {
    clave: "acciones",
    titulo: "",
    derecha: true,
    celda: (a) => (
      <span className="inline-flex items-center gap-3">
      {alSeparar && separable(a) && (
        <button type="button" onClick={() => alSeparar(a)} title="Una ficha por equipo, cada una con su acta, su número y su fecha de llegada"
          className="text-sm font-semibold text-cyan-deep hover:underline">Separar</button>
      )}
      <button type="button" onClick={() => alVerActas(a)} className="text-sm font-semibold text-cyan-deep hover:underline">Actas</button>
      <AccionesFila
        permiso={PERMISO}
        alEditar={() => edicion.abrirEdicion(a)}
        alVerHistorial={() => edicion.verHistorial(a.id, `Arriendo · ${a.descripcion}`)}
        alVerAdjuntos={() => edicion.verAdjuntos(a.id, `Arriendo · ${a.descripcion}`)}
        alVerRespaldo={() => edicion.abrirRespaldo(a.id, `Arriendo · ${a.descripcion}`)}
        cuantosAdjuntos={edicion.cuantosAdjuntos(a.id)}
      />
      </span>
    ),
  },
];

/* ── El formulario ────────────────────────────────────────────────────────── */

const hoy = () => new Intl.DateTimeFormat("en-CA", { timeZone: "America/Santiago" }).format(new Date());

type Borrador = {
  contrato_id: string;
  anexo_id: string;
  proveedor_id: string;
  proveedor: string;
  referencia: string;
  tipo: TipoArriendo;
  descripcion: string;
  identificador: string;
  cantidad: number;
  faena: string;
  modalidad: ModalidadArriendo;
  moneda: MonedaArriendo;
  tarifa: number;
  unidades_mes: number;
  con_operador: boolean;
  con_combustible: boolean;
  inicio: string;
  termino: string;
  devuelto_el: string;
  observaciones: string;
  /** Al guardar, dejar una ficha por equipo (0160). */
  por_equipo: boolean;
};

function FormularioArriendo({
  registro, contratos, proveedores, alCerrar, alGuardado,
}: {
  registro: Arriendo | null;
  contratos: ContratoBreve[];
  proveedores: Proveedor[];
  alCerrar: () => void;
  alGuardado: () => void;
}) {
  const editando = registro !== null;
  const f = useFormulario<Borrador>(
    registro
      ? {
          contrato_id: registro.contratoId,
          anexo_id: registro.anexoId ?? "",
          proveedor_id: registro.proveedorId ?? "",
          proveedor: registro.proveedor,
          referencia: registro.referencia ?? "",
          tipo: registro.tipo,
          descripcion: registro.descripcion,
          identificador: registro.identificador ?? "",
          cantidad: registro.cantidad,
          faena: registro.faena ?? "",
          modalidad: registro.modalidad,
          moneda: registro.moneda,
          tarifa: registro.tarifa,
          unidades_mes: registro.unidadesMes ?? 0,
          con_operador: registro.conOperador,
          con_combustible: registro.conCombustible,
          inicio: registro.inicio,
          termino: registro.termino ?? "",
          devuelto_el: registro.devueltoEl ?? "",
          observaciones: registro.observaciones ?? "",
          por_equipo: false,
        }
      : {
          contrato_id: contratos[0]?.id ?? "",
          anexo_id: "",
          proveedor_id: "",
          proveedor: "",
          referencia: "",
          tipo: "vehiculo",
          descripcion: "",
          identificador: "",
          cantidad: 1,
          faena: "",
          modalidad: "mes",
          moneda: "CLP",
          tarifa: 0,
          unidades_mes: 0,
          con_operador: false,
          con_combustible: false,
          inicio: hoy(),
          termino: "",
          devuelto_el: "",
          observaciones: "",
          por_equipo: true,
        },
  );
  const [respaldos, setRespaldos] = useState<RespaldoBorrador[]>(
    () => registro?.respaldos.map((r) => ({ id: r.id, tipo: r.tipo, documentoId: r.documentoId, etiqueta: r.etiqueta, desde: r.desde, hasta: r.hasta })) ?? [],
  );
  const borrado = useBorrado(TABLA, registro?.id, () => {
    alGuardado();
    alCerrar();
  });
  const d = f.datos;
  const unidad = unidadDeModalidad(d.modalidad);

  /* Al enlazar el primer documento de una ficha nueva, se proponen proveedor, anexo e inicio. */
  function alAgregarRespaldo(r: RespaldoBorrador, doc: DocumentoRespaldo) {
    const primero = respaldos.length === 0;
    setRespaldos((ls) => [r, ...ls]);
    if (!primero) return;
    const ficha = doc.proveedorId ? proveedores.find((p) => p.id === doc.proveedorId) : null;
    f.setDatos((x) => ({
      ...x,
      ...(!x.proveedor.trim() && (ficha || doc.proveedor) ? { proveedor_id: ficha?.id ?? "", proveedor: ficha?.razonSocial ?? doc.proveedor } : {}),
      ...(doc.anexoId && !x.anexo_id ? { anexo_id: doc.anexoId } : {}),
      ...(!editando ? { inicio: r.desde } : {}),
    }));
  }

  function elegirProveedor(id: string) {
    const p = proveedores.find((x) => x.id === id);
    f.setDatos((x) => ({ ...x, proveedor_id: id, proveedor: p ? p.razonSocial : id === "" ? x.proveedor : "" }));
  }

  const adjuntos = useRespaldos(TABLA, editando ? registro.id : null);
  function guardar(e: React.FormEvent) {
    e.preventDefault();
    if (!d.contrato_id) return f.setError("Indica el contrato o centro de costo.");
    if (!d.proveedor.trim()) return f.setError("Indica a qué proveedor se le arrienda.");
    if (!d.descripcion.trim()) return f.setError("Describe el equipo (camioneta 4x4, rodillo 13 t…).");
    if (!(d.cantidad > 0)) return f.setError("La cantidad tiene que ser mayor que cero.");
    if (!(d.tarifa > 0)) return f.setError("Ingresa la tarifa neta.");
    if (!d.inicio) return f.setError("Indica desde cuándo está arrendado.");
    if (d.termino && d.termino < d.inicio) return f.setError("El término no puede ser antes del inicio.");
    if (d.devuelto_el && d.devuelto_el < d.inicio) return f.setError("La devolución no puede ser antes del inicio.");
    if (respaldos.some((r) => !r.desde || !r.hasta || r.hasta < r.desde)) return f.setError("Revisa los períodos de los respaldos: el «hasta» no puede ser antes del «desde».");

    const fila = {
      contrato_id: d.contrato_id,
      anexo_id: d.anexo_id || null,
      proveedor_id: d.proveedor_id || null,
      proveedor: d.proveedor.trim(),
      referencia: d.referencia.trim() || null,
      tipo: d.tipo,
      descripcion: d.descripcion.trim(),
      identificador: d.identificador.trim().toUpperCase() || null,
      cantidad: d.cantidad,
      faena: d.faena.trim() || null,
      modalidad: d.modalidad,
      moneda: d.moneda,
      tarifa: d.tarifa,
      unidades_mes: d.modalidad === "mes" || !(d.unidades_mes > 0) ? null : d.unidades_mes,
      con_operador: d.con_operador,
      con_combustible: d.con_combustible,
      inicio: d.inicio,
      termino: d.termino || null,
      devuelto_el: d.devuelto_el || null,
      observaciones: d.observaciones.trim() || null,
    };

    const separar = d.por_equipo && separable({ cantidad: d.cantidad });
    f.enviar(
      async () => {
        let id: string;
        if (editando) {
          id = registro.id;
          await actualizar(TABLA, id, fila);
          await guardarRespaldos(id, registro.respaldos, respaldos);
        } else {
          id = await crearConId(TABLA, fila);
          await guardarRespaldos(id, [], respaldos);
          void adjuntos.subirA(id);
        }
        if (separar) await separarArriendo(id);
      },
      () => {
        alGuardado();
        alCerrar();
      },
    );
  }

  return (
    <>
      <Dialogo
        titulo={editando ? "Editar arriendo" : "Nuevo arriendo"}
        descripcion="Un equipo arrendado (o varios iguales) y los documentos que lo pagan. No suma costo: el costo ya está en la OC, el pago al contado o el estado de pago."
        abierto
        alCerrar={alCerrar}
        ancho="max-w-4xl"
      >
        <form onSubmit={guardar}>
          <Campos>
            <CampoSeleccion
              etiqueta="Contrato o centro de costo"
              requerido
              opciones={opcionesDeContrato(contratos)}
              valor={d.contrato_id}
              alCambiar={(v) => f.setDatos((x) => ({ ...x, contrato_id: v, anexo_id: "" }))}
            />
            <SelectorAnexo contratoId={d.contrato_id} valor={d.anexo_id} alCambiar={(v) => f.cambiar("anexo_id", v)}
              ayuda="Por ejemplo Carpas, que es un anexo de Misceláneos." />
          </Campos>

          <Respaldos
            contratoId={d.contrato_id}
            proveedorId={d.proveedor_id}
            modalidad={d.modalidad}
            unidadesMes={d.unidades_mes > 0 ? d.unidades_mes : null}
            lista={respaldos}
            alCambiar={setRespaldos}
            alAgregar={alAgregarRespaldo}
            alElegirLinea={(l) => f.setDatos((x) => ({
              ...x,
              descripcion: l.descripcion.replace(/^["\s]+|["\s]+$/g, ""),
              tarifa: l.precio > 0 ? l.precio : x.tarifa,
              ...(!editando && l.cantidad > 0 ? { cantidad: l.cantidad } : {}),
            }))}
          />

          <Campos>
            <CampoSeleccion
              etiqueta="Proveedor"
              opciones={[
                { id: "", titulo: "Otro (escribir el nombre)" },
                ...proveedores.map((p) => ({ id: p.id, titulo: p.razonSocial })),
              ]}
              valor={d.proveedor_id}
              alCambiar={elegirProveedor}
            />
            {d.proveedor_id === "" ? (
              <CampoTexto etiqueta="Nombre del proveedor" requerido {...f.campo("proveedor")} />
            ) : (
              <CampoTexto etiqueta="N.º de contrato del proveedor" {...f.campo("referencia")} />
            )}

            <CampoSeleccion etiqueta="Tipo" opciones={tiposArriendo} valor={d.tipo} alCambiar={(v) => f.cambiar("tipo", v)} />
            <CampoNumero etiqueta="Cantidad" requerido min={0} {...f.campo("cantidad")} ayuda="Si son varios equipos, se puede dejar una ficha por cada uno." />
            <Ancho><CampoTexto etiqueta="Equipo" requerido marcador="Camioneta Toyota Hilux 4x4, rodillo compactador 13 t…" {...f.campo("descripcion")} /></Ancho>
            <CampoTexto etiqueta="Patente o n.º de serie" {...f.campo("identificador")} />
            {d.proveedor_id === "" && <CampoTexto etiqueta="N.º de contrato del proveedor" {...f.campo("referencia")} />}

            <CampoSeleccion
              etiqueta="Cobra"
              opciones={modalidadesArriendo.map((m) => ({ id: m.id, titulo: m.titulo }))}
              valor={d.modalidad}
              alCambiar={(v) => f.cambiar("modalidad", v)}
              ayuda="Depende del contrato con el proveedor."
            />
            <CampoSeleccion
              etiqueta="Moneda"
              opciones={[{ id: "CLP" as MonedaArriendo, titulo: "Pesos" }, { id: "UF" as MonedaArriendo, titulo: "UF" }]}
              valor={d.moneda}
              alCambiar={(v) => f.cambiar("moneda", v)}
            />
            <CampoNumero etiqueta={`Tarifa neta por ${unidad.unidad}`} requerido min={0}
              sufijo={d.moneda === "UF" ? "UF" : "$"} {...f.campo("tarifa")}
              ayuda={d.cantidad !== 1 ? "Por cada equipo." : undefined} />
            {d.modalidad !== "mes" && (
              <CampoNumero etiqueta={`${unidad.plural[0].toUpperCase()}${unidad.plural.slice(1)} que se cobran al mes`} min={0}
                {...f.campo("unidades_mes")} ayuda="Para estimar el costo mensual y proponer el período de cada OC. Vacío = sin estimar." />
            )}

            <CampoFecha etiqueta="Arrendado desde" requerido {...f.campo("inicio")} ayuda="Al firmar el acta de entrega pasa a ser el día en que llegó." />
            <CampoFecha etiqueta="Devuelto el" {...f.campo("devuelto_el")} ayuda="Lo pone el acta de devolución. Al devolverlo deja de contar como arrendado y no pide más OC." />
            <CampoFecha etiqueta="Término del contrato (opcional)" {...f.campo("termino")}
              ayuda="Solo informa. Si está al día lo dicen las OC y pagos enlazados." />
            <CampoTexto etiqueta="Faena o ubicación" {...f.campo("faena")} />

            <Ancho><CampoTexto etiqueta="Observaciones" {...f.campo("observaciones")} /></Ancho>
          </Campos>

          {separable({ cantidad: d.cantidad }) && (
            <label className="mx-6 mb-3 flex items-start gap-2 rounded-xl border border-mist-deep bg-mist/40 px-3 py-2 text-sm text-ink">
              <input type="checkbox" className="mt-1" checked={d.por_equipo} onChange={(e) => f.cambiar("por_equipo", e.target.checked)} />
              <span>
                <span className="font-semibold">Una ficha por equipo</span>
                <span className="block text-xs text-ink-soft">
                  Quedan {formatearNumero(d.cantidad)} fichas de 1, con los mismos documentos. Así cada uno lleva su acta, su número y su fecha de llegada.
                  {editando && " Las actas y adjuntos de esta ficha se quedan en la primera."}
                </span>
              </span>
            </label>
          )}

          <div className="mx-6 mb-2 flex flex-wrap gap-x-6 gap-y-2 text-sm font-semibold text-ink">
            <label className="flex items-center gap-2">
              <input type="checkbox" checked={d.con_operador} onChange={(e) => f.cambiar("con_operador", e.target.checked)} />
              Con operador
            </label>
            <label className="flex items-center gap-2">
              <input type="checkbox" checked={d.con_combustible} onChange={(e) => f.cambiar("con_combustible", e.target.checked)} />
              Con combustible
            </label>
          </div>

          <Pie extra={<SeccionRespaldos respaldos={adjuntos} />}
            error={f.error}
            guardando={f.guardando}
            alCancelar={alCerrar}
            textoGuardar={editando ? "Guardar cambios" : "Crear arriendo"}
            alEliminar={editando ? borrado.abrir : undefined}
          />
        </form>
      </Dialogo>

      {registro && (
        <Confirmacion
          abierto={borrado.confirmando}
          titulo="Eliminar arriendo"
          detalle={`Se eliminará la ficha «${registro.descripcion}» de ${registro.proveedor} (las OC y pagos no se tocan). Si el equipo se devolvió, mejor indica la fecha en «Devuelto el» para conservar el historial.`}
          error={borrado.error}
          procesando={borrado.borrando}
          alCancelar={borrado.cerrar}
          alConfirmar={borrado.confirmar}
        />
      )}
    </>
  );
}

/* ── Los documentos que pagan el arriendo ─────────────────────────────────── */

type Linea = { id: string; descripcion: string; cantidad: number; precio: number };

function Respaldos({
  contratoId, proveedorId, modalidad, unidadesMes, lista, alCambiar, alAgregar, alElegirLinea,
}: {
  contratoId: string;
  proveedorId: string;
  modalidad: ModalidadArriendo;
  unidadesMes: number | null;
  lista: RespaldoBorrador[];
  alCambiar: (ls: RespaldoBorrador[]) => void;
  alAgregar: (r: RespaldoBorrador, doc: DocumentoRespaldo) => void;
  alElegirLinea: (l: Linea) => void;
}) {
  const [tipo, setTipo] = useState<TipoRespaldo>("oc");
  const [docs, setDocs] = useState<{ clave: string; lista: DocumentoRespaldo[]; error: string | null }>({ clave: "", lista: [], error: null });
  const [elegido, setElegido] = useState("");
  const [desde, setDesde] = useState("");
  const [hasta, setHasta] = useState("");
  const [lineas, setLineas] = useState<{ ordenId: string; lista: Linea[] }>({ ordenId: "", lista: [] });
  const [linea, setLinea] = useState("");
  const clave = `${contratoId}:${tipo}`;

  useEffect(() => {
    if (!contratoId) return;
    let vigente = true;
    cargarDocumentosRespaldo(contratoId, tipo)
      .then((ls) => vigente && setDocs({ clave: `${contratoId}:${tipo}`, lista: ls, error: null }))
      .catch((e: unknown) => vigente && setDocs({ clave: `${contratoId}:${tipo}`, lista: [], error: e instanceof Error ? e.message : String(e) }));
    return () => { vigente = false; };
  }, [contratoId, tipo]);

  const enlazados = new Set(lista.filter((r) => r.tipo === tipo).map((r) => r.documentoId));
  /* Primero los del mismo proveedor; los ya enlazados no se ofrecen. */
  const disponibles = (docs.clave === clave ? docs.lista : [])
    .filter((x) => !enlazados.has(x.id))
    .sort((x, y) => Number(y.proveedorId === proveedorId && !!proveedorId) - Number(x.proveedorId === proveedorId && !!proveedorId));
  const doc = disponibles.find((x) => x.id === elegido) ?? null;

  useEffect(() => {
    if (tipo !== "oc" || !elegido) return;
    let vigente = true;
    cargarLineasDeOrden(elegido).then((ls) => vigente && setLineas({ ordenId: elegido, lista: ls })).catch(() => {});
    return () => { vigente = false; };
  }, [tipo, elegido]);
  const lineasDeOc = tipo === "oc" && lineas.ordenId === elegido ? lineas.lista : [];

  function elegir(id: string) {
    setElegido(id);
    setLinea("");
    const x = (docs.clave === clave ? docs.lista : []).find((y) => y.id === id);
    if (!x) return;
    const inicio = x.desde ?? x.fecha;
    setDesde(inicio);
    setHasta(x.hasta ?? periodoPropuesto(inicio, { modalidad, unidadesMes }));
  }

  function agregar() {
    if (!doc || !desde || !hasta || hasta < desde) return;
    alAgregar({ tipo, documentoId: doc.id, etiqueta: tipo === "oc" ? doc.titulo : doc.titulo.slice(0, 40), desde, hasta }, doc);
    setElegido("");
    setLinea("");
    setDesde("");
    setHasta("");
  }

  const cambiarPeriodo = (i: number, campo: "desde" | "hasta", v: string) =>
    alCambiar(lista.map((r, j) => (j === i ? { ...r, [campo]: v } : r)));

  return (
    <section className="mx-6 mb-4 rounded-2xl border border-mist-deep bg-mist/40 p-4">
      <h3 className="text-sm font-semibold text-ink">Qué lo paga</h3>
      <p className="mt-0.5 text-xs text-ink-soft">
        Las OC, pagos al contado o estados de pago de este arriendo y el período que cubre cada uno. El último «hasta» dice hasta cuándo está pagado: después de esa fecha, si no se ha devuelto, falta la OC del período.
      </p>

      {lista.length > 0 && (
        <ul className="mt-3 divide-y divide-mist-deep rounded-xl border border-mist-deep bg-white">
          {lista.map((r, i) => (
            <li key={r.id ?? `${r.tipo}:${r.documentoId}`} className="flex flex-wrap items-center gap-x-3 gap-y-2 px-3 py-2 text-sm">
              <span className="min-w-0 flex-1">
                <span className="mr-2 rounded-full bg-mist px-2 py-0.5 text-xs font-semibold text-ink-soft">{cortoDe(r.tipo)}</span>
                <span className="text-ink">{r.etiqueta}</span>
              </span>
              <label className="flex items-center gap-1 text-xs text-ink-soft">
                Del
                <input type="date" value={r.desde} onChange={(e) => cambiarPeriodo(i, "desde", e.target.value)}
                  className="rounded-lg border border-mist-deep px-2 py-1 text-xs text-ink" />
              </label>
              <label className="flex items-center gap-1 text-xs text-ink-soft">
                al
                <input type="date" value={r.hasta} onChange={(e) => cambiarPeriodo(i, "hasta", e.target.value)}
                  className="rounded-lg border border-mist-deep px-2 py-1 text-xs text-ink" />
              </label>
              <button type="button" onClick={() => alCambiar(lista.filter((_, j) => j !== i))}
                className="text-xs font-semibold text-peligro hover:underline">
                Quitar
              </button>
            </li>
          ))}
        </ul>
      )}

      <div className="mt-3 grid gap-3 sm:grid-cols-2">
        <CampoSeleccion etiqueta="Agregar" opciones={tiposRespaldo.map((t) => ({ id: t.id, titulo: t.titulo }))}
          valor={tipo} alCambiar={(v) => { setTipo(v); setElegido(""); setLinea(""); }} />
        <CampoSeleccion
          etiqueta={tipo === "oc" ? "Orden de compra" : tipo === "contado" ? "Pago al contado" : "Estado de pago"}
          opciones={[
            { id: "", titulo: !contratoId ? "Elige primero el contrato" : docs.error ? "No se pudieron cargar" : disponibles.length > 0 ? "Elegir…" : "No hay documentos de este contrato" },
            ...disponibles.map((x) => ({ id: x.id, titulo: `${x.titulo} · ${x.proveedor} · ${formatearFecha(x.fecha)}` })),
          ]}
          valor={elegido}
          alCambiar={elegir}
          ayuda={tipo === "contado" ? "Compras sin OC del contrato (nóminas al contado, rendiciones)." : tipo === "oc" ? "Primero las del mismo proveedor." : undefined}
        />
        {doc && (
          <>
            <CampoFecha etiqueta="Cubre desde" requerido valor={desde} alCambiar={(v) => { setDesde(v); if (v) setHasta(doc.hasta ?? periodoPropuesto(v, { modalidad, unidadesMes })); }} />
            <CampoFecha etiqueta="Hasta" requerido valor={hasta} alCambiar={setHasta}
              ayuda={modalidad === "mes" ? "Se propone un mes." : "Se proponen los días al mes de la ficha."} />
          </>
        )}
        {lineasDeOc.length > 0 && (
          <CampoSeleccion
            etiqueta="Llenar la ficha desde una línea (opcional)"
            opciones={[
              { id: "", titulo: "No" },
              ...lineasDeOc.map((l) => ({ id: l.id, titulo: `${l.descripcion.slice(0, 60)} · ${formatearNumero(l.cantidad)} × ${formatearPesos(l.precio)}` })),
            ]}
            valor={linea}
            alCambiar={(id) => { setLinea(id); const l = lineasDeOc.find((x) => x.id === id); if (l) alElegirLinea(l); }}
            ayuda="Copia la descripción y el precio unitario como tarifa."
          />
        )}
      </div>
      {doc && (
        <div className="mt-3 flex justify-end">
          <button type="button" onClick={agregar} disabled={!desde || !hasta || hasta < desde}
            className="rounded-full bg-ink px-4 py-2 text-xs font-semibold text-white hover:bg-ink-soft disabled:opacity-50">
            Enlazar {cortoDe(tipo)}
          </button>
        </div>
      )}
    </section>
  );
}

/* ── Separar una ficha en una por equipo (0160) ──────────────────────────── */

function ConfirmarSeparar({ arriendo, alCerrar, alHecho }: { arriendo: Arriendo; alCerrar: () => void; alHecho: () => void }) {
  const [procesando, setProcesando] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const n = formatearNumero(arriendo.cantidad);
  const documentos = arriendo.respaldos.map((r) => `${cortoDe(r.tipo)} ${r.etiqueta}`).join(", ");

  function separar() {
    setProcesando(true);
    setError(null);
    separarArriendo(arriendo.id)
      .then(alHecho)
      .catch((e: unknown) => setError(e instanceof Error ? e.message : String(e)))
      .finally(() => setProcesando(false));
  }

  return (
    <Dialogo titulo={`Separar en ${n} fichas`} abierto alCerrar={alCerrar} ancho="max-w-md">
      <div className="space-y-3 px-6 py-6 text-sm leading-relaxed text-ink-soft">
        <p>
          «{arriendo.descripcion}» de {arriendo.proveedor} queda en {n} fichas de un equipo, cada una con los mismos
          documentos{documentos ? ` (${documentos})` : ""}.
        </p>
        <p>
          Después le pones a cada una su número o patente y haces su acta de entrega: al firmarla, «Arrendado desde»
          pasa a ser el día en que llegó. Las actas y adjuntos que ya tenga se quedan en la primera.
        </p>
        <p>Si uno nunca llegó, elimina su ficha y cierra ese saldo en la OC.</p>
        {error && <p role="alert" className="rounded-xl bg-peligro-suave px-4 py-3 font-medium text-peligro">{error}</p>}
      </div>
      <div className="flex flex-wrap justify-end gap-3 border-t border-mist px-6 py-5">
        <Boton variante="secundario" onClick={alCerrar} disabled={procesando}>Cancelar</Boton>
        <Boton onClick={separar} cargando={procesando} trabajando="Separando…" className="px-6">Separar</Boton>
      </div>
    </Dialogo>
  );
}
