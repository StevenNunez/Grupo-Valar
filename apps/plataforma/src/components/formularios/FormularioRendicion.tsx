"use client";

import { useEffect, useMemo, useState, type FormEvent } from "react";
import { Boton } from "../ui/Boton";
import { CampoFecha, CampoSeleccion, CampoTexto, Campos, Dialogo, Pie, useFormulario } from "../ui/Formulario";
import { useConsulta } from "@/lib/consulta";
import { formatearPesos } from "@/lib/formato";
import { formatearRut } from "@/lib/abastecimiento";
import { cargarCategorias, type Categoria } from "@/lib/categorias";
import { cargarContratosBreve, CONTRATO_OFICINA, esOficina, type ContratoBreve } from "@/lib/contratos";
import { cargarCatalogoOficina, CENTRO_GENERAL, type CategoriaOficina, type CentroCosto } from "@/lib/oficina-central";
import { cargarFondos, type FondoPorRendir } from "@/lib/nominas";
import { enChile, limpiarTexto, partirRutBch, rutValido } from "@/lib/nomina-bch";
import {
  ajustarReembolsoDeRendicion,
  cargarRendiciones,
  documentoVacio,
  emparejarCategoria,
  emparejarCentro,
  guardarRendicion,
  leerPlanillaRendicion,
  rendicionEnCurso,
  type DocumentoRendicion,
  type Rendicion,
  type TipoDocumentoRendicion,
} from "@/lib/rendiciones";

/**
 * Una rendición: la persona presenta sus documentos y cada uno queda como gasto
 * en su centro de costo (un contrato u Oficina Central), en el mes de su fecha
 * (0159). Se escriben a mano o se pegan desde la planilla de Excel.
 *
 * Una caja chica se rinde en UNA rendición que se va completando: al rendir se
 * sigue en la que está en curso (`rendicionEnCurso`), no se abre otra.
 *
 * Contra una caja chica, lo rendido se descuenta de ella; si pasa de lo
 * entregado, la caja chica ofrece «Reembolsar». Sin caja chica (pagó de su
 * bolsillo), al guardar queda el reembolso por pagar en una nómina.
 */

type Apoyo = {
  contratos: ContratoBreve[];
  categorias: Categoria[];
  categoriasOficina: CategoriaOficina[];
  centrosOficina: CentroCosto[];
  fondos: FondoPorRendir[];
  rendiciones: Rendicion[];
};

async function cargarApoyo(): Promise<Apoyo> {
  const [contratos, categorias, oficina, fondos, rendiciones] = await Promise.all([
    cargarContratosBreve({ conOficina: true }),
    cargarCategorias(),
    cargarCatalogoOficina(),
    cargarFondos(),
    cargarRendiciones(),
  ]);
  return {
    contratos,
    categorias: categorias.filter((c) => c.activa),
    categoriasOficina: oficina.categorias.filter((c) => c.activa),
    centrosOficina: oficina.centros.filter((c) => c.activo),
    fondos,
    rendiciones,
  };
}

type Fila = DocumentoRendicion & { clave: number; centroTexto: string };

type Cabecera = { persona: string; rut: string; nombre: string; fondoId: string; fecha: string; observaciones: string };

const OTRA = "__otra";
const SIN_CAJA = "__sin";

export function FormularioRendicion(props: {
  rendicion: Rendicion | null;
  /** Abrir una rendición por su código (desde un gasto que salió de ella). */
  rendicionId?: string;
  /** «Rendir»: abre con una fila en blanco al final, lista para seguir ingresando. */
  seguir?: boolean;
  /** La persona ya elegida. fondoId: su caja chica; null = sin caja chica; sin indicar = la que tenga abierta. */
  inicial?: { personaRut: string; personaNombre: string; fondoId?: string | null };
  alCerrar: () => void;
  alGuardado: (id: string) => void;
}) {
  const { estado } = useConsulta<Apoyo>(cargarApoyo);
  const titulo = props.rendicion ? `Rendición ${props.rendicion.id}` : "Nueva rendición";
  if (estado.estado !== "listo") {
    return (
      <Dialogo abierto alCerrar={props.alCerrar} titulo={titulo}>
        <p className="px-6 py-8 text-sm text-ink-soft">{estado.estado === "error" ? estado.mensaje : "Cargando…"}</p>
      </Dialogo>
    );
  }
  // Siempre la versión recién leída: la de la pantalla puede haber quedado vieja.
  const id = props.rendicionId ?? props.rendicion?.id;
  const rendicion = (id ? estado.datos.rendiciones.find((r) => r.id === id) : null) ?? props.rendicion;
  return <Formulario {...props} rendicion={rendicion} apoyo={estado.datos} titulo={rendicion ? `Rendición ${rendicion.id}` : titulo} />;
}

/** ¿La categoría del documento es de activos? (contratos: categorias_costo; Oficina Central: categorias_oficina). */
function categoriaEsActivo(apoyo: Apoyo, centro: string, categoria: string): boolean {
  if (!centro || !categoria) return false;
  return esOficina(centro)
    ? apoyo.categoriasOficina.some((c) => c.id === categoria && c.esActivo)
    : apoyo.categorias.some((c) => c.id === categoria && c.contratoId === centro && c.esActivo);
}

let siguienteClave = 1;
const conClave = (d: DocumentoRendicion, centroTexto = ""): Fila => ({ ...d, clave: siguienteClave++, centroTexto });

function Formulario({ rendicion, seguir = false, inicial, alCerrar, alGuardado, apoyo, titulo }: {
  rendicion: Rendicion | null;
  seguir?: boolean;
  inicial?: { personaRut: string; personaNombre: string; fondoId?: string | null };
  alCerrar: () => void;
  alGuardado: (id: string) => void;
  apoyo: Apoyo;
  titulo: string;
}) {
  const hoy = enChile().hoy;

  /* Las personas que ya tienen caja chica o rindieron: se eligen de la lista. */
  const personas = useMemo(() => {
    const m = new Map<string, string>();
    for (const f of apoyo.fondos) if (!m.has(f.personaRut)) m.set(f.personaRut, f.personaNombre);
    for (const r of apoyo.rendiciones) if (!m.has(r.personaRut)) m.set(r.personaRut, r.personaNombre);
    return [...m].map(([rut, nombre]) => ({ rut, nombre })).sort((a, b) => a.nombre.localeCompare(b.nombre, "es"));
  }, [apoyo]);

  const rutInicial = rendicion?.personaRut ?? inicial?.personaRut ?? "";
  const f = useFormulario<Cabecera>({
    persona: rutInicial && personas.some((p) => p.rut === rutInicial) ? rutInicial : personas.length ? (rutInicial ? OTRA : personas[0].rut) : OTRA,
    rut: rutInicial ? formatearRut(rutInicial) : "",
    nombre: rendicion?.personaNombre ?? inicial?.personaNombre ?? "",
    fondoId: rendicion ? rendicion.fondoId ?? SIN_CAJA : inicial?.fondoId === null ? SIN_CAJA : inicial?.fondoId ?? "",
    fecha: rendicion?.fecha ?? hoy,
    observaciones: rendicion?.observaciones ?? "",
  });
  const d = f.datos;
  const persona = d.persona === OTRA
    ? { rut: d.rut, nombre: d.nombre }
    : personas.find((p) => p.rut === d.persona) ?? { rut: "", nombre: "" };

  /* Sus cajas chicas entregadas y abiertas (y la de esta rendición, aunque se haya cerrado). */
  const cajas = apoyo.fondos.filter((x) => x.tipo === "caja_chica" && x.entregadoEn && x.personaRut === persona.rut &&
    (!x.cerradoEn || x.id === rendicion?.fondoId));
  const fondoId = d.fondoId && d.fondoId !== SIN_CAJA && cajas.some((c) => c.id === d.fondoId)
    ? d.fondoId
    : d.fondoId === SIN_CAJA ? SIN_CAJA : cajas[0]?.id ?? SIN_CAJA;
  const caja = cajas.find((c) => c.id === fondoId) ?? null;
  /* Una rendición nueva contra una caja que ya tiene una en curso se suma a esa. */
  const enCurso = !rendicion && caja ? rendicionEnCurso(apoyo.rendiciones, caja.id) : null;

  const [filas, setFilas] = useState<Fila[]>(() => {
    const ya = (rendicion?.documentos ?? []).map((x) => conClave({ ...x, es_activo: x.es_activo ?? categoriaEsActivo(apoyo, x.centro, x.categoria) }));
    return ya.length && !seguir ? ya : [...ya, conClave({ ...documentoVacio(hoy), es_activo: false })];
  });
  const agregarFila = () => setFilas((fs) => [...fs, conClave(documentoVacio(fs.at(-1)?.fecha || hoy))]);
  /* Al seguir una rendición larga, directo a la fila en blanco. */
  useEffect(() => {
    if (!seguir) return;
    const marco = requestAnimationFrame(() => {
      const celdas = document.querySelectorAll<HTMLInputElement>("[data-fecha-documento]");
      const ultima = celdas[celdas.length - 1];
      ultima?.focus({ preventScroll: true });
      ultima?.scrollIntoView({ block: "center" });
    });
    return () => cancelAnimationFrame(marco);
  }, [seguir]);
  const [pegando, setPegando] = useState(false);
  const [pegado, setPegado] = useState("");
  const [avisoPegado, setAvisoPegado] = useState<string | null>(null);

  const contratos = apoyo.contratos;
  const nombreCentro = (id: string) =>
    esOficina(id) ? "Oficina Central" : (() => { const c = contratos.find((x) => x.id === id); return c ? c.nombreCorto || c.nombre : id; })();
  const opcionesCentro = [
    { id: "", titulo: "Elegir…" },
    ...contratos.filter((c) => !esOficina(c.id)).map((c) => ({ id: c.id, titulo: c.nombreCorto || c.nombre })),
    { id: CONTRATO_OFICINA, titulo: "Oficina Central" },
  ];
  const categoriasDe = (centro: string): { id: string; nombre: string; esActivo: boolean }[] =>
    esOficina(centro)
      ? apoyo.categoriasOficina.map((c) => ({ id: c.id, nombre: c.titulo, esActivo: c.esActivo }))
      : apoyo.categorias.filter((c) => c.contratoId === centro && (c.familia === "compras" || c.familia === "servicios"))
          .map((c) => ({ id: c.id, nombre: c.nombre, esActivo: c.esActivo }));

  /* «Activo» y la categoría van juntos como en las compras (tipoSegunCategoria):
     entrar a una categoría de activos marca el documento y salir de ella lo
     desmarca. En Oficina Central lo activo ES la categoría. */
  const conActivoSegunCategoria = (antes: Fila, nueva: Fila): Fila => {
    const eraActivo = categoriaEsActivo(apoyo, antes.centro, antes.categoria);
    const esActivo = categoriaEsActivo(apoyo, nueva.centro, nueva.categoria);
    if (esOficina(nueva.centro)) return { ...nueva, es_activo: esActivo };
    if (esActivo && !eraActivo) return { ...nueva, es_activo: true };
    if (eraActivo && !esActivo) return { ...nueva, es_activo: false };
    return nueva;
  };

  const categoriaActivoOficina = apoyo.categoriasOficina.find((c) => c.esActivo)?.id ?? "";
  function marcarActivo(x: Fila, activo: boolean) {
    if (!esOficina(x.centro)) return cambiarFila(x.clave, { es_activo: activo });
    // Oficina Central: marcar elige «Compra de activos»; desmarcar deja elegir otra categoría.
    if (activo) return cambiarFila(x.clave, { categoria: categoriaActivoOficina });
    const cats = categoriasDe(x.centro).filter((c) => !c.esActivo);
    cambiarFila(x.clave, { categoria: emparejarCategoria("", x.detalle, cats) });
  }

  const cambiarFila = (clave: number, cambio: Partial<Fila>) =>
    setFilas((fs) => fs.map((x) => {
      if (x.clave !== clave) return x;
      const nueva = { ...x, ...cambio };
      // Otro centro: la categoría sigue solo si existe en el nuevo.
      if (cambio.centro !== undefined && cambio.centro !== x.centro) {
        const cats = categoriasDe(nueva.centro);
        if (!cats.some((c) => c.id === nueva.categoria)) nueva.categoria = emparejarCategoria("", nueva.detalle, cats);
        nueva.centro_costo = esOficina(nueva.centro) ? nueva.centro_costo || CENTRO_GENERAL : "";
      }
      return nueva.centro !== x.centro || nueva.categoria !== x.categoria ? conActivoSegunCategoria(x, nueva) : nueva;
    }));

  /* Los centros escritos en la planilla que no se reconocieron: se eligen una vez para todas sus filas. */
  const sinCentro = [...new Set(filas.filter((x) => !x.centro && x.centroTexto).map((x) => x.centroTexto))];
  function asignarCentroTexto(texto: string, centro: string) {
    setFilas((fs) => fs.map((x) => {
      if (x.centroTexto !== texto || x.centro) return x;
      const cats = categoriasDe(centro);
      const categoria = emparejarCategoria("", x.detalle, cats);
      return { ...x, centro, categoria, centro_costo: esOficina(centro) ? CENTRO_GENERAL : "", es_activo: categoriaEsActivo(apoyo, centro, categoria) };
    }));
  }

  function leerPegado() {
    const leidas = leerPlanillaRendicion(pegado);
    if (leidas.length === 0) {
      setAvisoPegado("No encontré documentos: cada fila necesita al menos fecha y monto. Copia desde la primera fila de datos (o desde el encabezado).");
      return;
    }
    const nuevas = leidas.map((l) => {
      const centro = emparejarCentro(l.centroTexto, contratos);
      const cats = centro ? categoriasDe(centro) : [];
      const categoria = centro ? emparejarCategoria(l.categoriaTexto, l.detalle, cats) : "";
      return conClave({
        centro,
        categoria,
        es_activo: categoriaEsActivo(apoyo, centro, categoria),
        centro_costo: esOficina(centro) ? CENTRO_GENERAL : "",
        fecha: l.fecha,
        comercio: l.comercio,
        rut: l.rut,
        tipo_documento: l.tipo,
        documento: l.documento,
        detalle: l.detalle,
        monto: l.monto,
        observaciones: l.comentario,
      }, l.centroTexto);
    });
    // Reemplaza la fila en blanco del principio; si ya había documentos, se suman.
    setFilas((fs) => [...fs.filter((x) => x.detalle || x.monto), ...nuevas]);
    const total = leidas.reduce((t, l) => t + l.monto, 0);
    setAvisoPegado(`Leí ${leidas.length} documento${leidas.length === 1 ? "" : "s"} por ${formatearPesos(total)}. Revisa el centro de costo y la categoría de cada uno.`);
    setPegado("");
    setPegando(false);
  }

  const total = filas.reduce((t, x) => t + (x.monto || 0), 0);
  const porCentro = useMemo(() => {
    const m = new Map<string, number>();
    for (const x of filas) if (x.monto) m.set(x.centro || "", (m.get(x.centro || "") ?? 0) + x.monto);
    return [...m].sort((a, b) => b[1] - a[1]);
  }, [filas]);

  /* Cómo queda la caja chica: lo que tenía, sin contar esta rendición si se está editando. */
  const previo = rendicion && rendicion.fondoId === caja?.id ? rendicion.total : 0;
  const saldoAntes = caja ? caja.saldo + previo : 0;
  const saldoDespues = saldoAntes - total;

  /* Con el reembolso ya pagado (0165) se corrige todo menos el total, quién rinde y la caja chica. */
  const pagada = !!rendicion && rendicion.reembolsoEntregado > 0;
  const totalPagado = rendicion ? rendicion.documentos.reduce((t, x) => t + (x.monto || 0), 0) : 0;

  function guardar(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (pagada && total !== totalPagado) {
      return f.setError(`El reembolso de esta rendición ya se pagó: el total tiene que seguir siendo ${formatearPesos(totalPagado)} (ahora suma ${formatearPesos(total)}). Si faltan boletas, van en una rendición nueva.`);
    }
    if (d.persona === OTRA) {
      if (!rutValido(d.rut)) return f.marcarCampo("rut", "El RUT no es válido.");
      if (!limpiarTexto(d.nombre)) return f.marcarCampo("nombre", "¿Quién rinde?");
    }
    const docs = filas.filter((x) => x.detalle.trim() || x.monto);
    if (docs.length === 0) return f.setError("Agrega al menos un documento.");
    const malo = docs.findIndex((x) => !x.detalle.trim() || !x.fecha || !(x.monto > 0) || !x.centro || (esOficina(x.centro) && !x.categoria));
    if (malo >= 0) {
      const x = docs[malo];
      const falta = !x.detalle.trim() ? "el detalle" : !x.fecha ? "la fecha" : !(x.monto > 0) ? "el monto" : !x.centro ? "el centro de costo" : "la categoría (Oficina Central la necesita)";
      return f.setError(`Al documento ${malo + 1} le falta ${falta}.`);
    }
    const rut = d.persona === OTRA ? (() => { const { numero, dv } = partirRutBch(d.rut); return `${numero}-${dv}`; })() : persona.rut;
    const nombre = d.persona === OTRA ? limpiarTexto(d.nombre) : persona.nombre;
    const sinCaja = fondoId === SIN_CAJA;
    // Nueva contra una caja con rendición en curso: lo ya rendido más lo de ahora, en la misma.
    const previos = (enCurso?.documentos ?? []).map((x) => ({ ...x, es_activo: x.es_activo ?? categoriaEsActivo(apoyo, x.centro, x.categoria) }));
    const base = rendicion ?? enCurso;
    void f.enviar(async () => {
      const id = await guardarRendicion({
        id: base?.id ?? null,
        actualizadoEn: base?.actualizadoEn,
        personaRut: rut,
        personaNombre: nombre,
        fondoId: sinCaja ? null : fondoId,
        fecha: d.fecha,
        observaciones: d.observaciones || (enCurso?.observaciones ?? ""),
        documentos: [...previos, ...docs].map((x) => ({
          centro: x.centro, categoria: x.categoria, centro_costo: x.centro_costo, fecha: x.fecha, comercio: x.comercio, rut: x.rut,
          tipo_documento: x.tipo_documento, documento: x.documento, detalle: x.detalle, monto: x.monto, observaciones: x.observaciones,
          es_activo: !!x.es_activo,
        })),
      });
      if (sinCaja) {
        // El contrato del reembolso (solo para su detalle en la nómina): donde se gastó más.
        const mayor = porCentro.find(([c]) => c && !esOficina(c))?.[0] ?? CONTRATO_OFICINA;
        await ajustarReembolsoDeRendicion({ rendicionId: id, personaRut: rut, personaNombre: nombre, contratoId: mayor, total });
      }
      alGuardado(id);
    }, () => {});
  }

  const celda = "w-full rounded-lg border border-mist-deep bg-white px-2 py-1.5 text-sm";

  return (
    <Dialogo abierto alCerrar={alCerrar} ancho="max-w-[90rem]" titulo={titulo}
      descripcion="Cada documento queda como gasto en su centro de costo, en el mes de su fecha. Las facturas separan el IVA (el gasto es el neto); las boletas no.">
      <form onSubmit={guardar}>
        {pagada && (
          <p role="status" className="mx-6 mt-5 rounded-xl bg-realce-suave px-4 py-3 text-sm text-ink">
            <span className="font-semibold">El reembolso de esta rendición ya se pagó.</span> Puedes corregir cada documento
            (N°, RUT, detalle, fecha, centro de costo, categoría, activo) siempre que el total siga en {formatearPesos(totalPagado)}.
            Quién rinde y la caja chica no se cambian. Si faltan boletas, van en una rendición nueva.
          </p>
        )}
        {caja && (
          <dl className="mx-6 mt-5 grid grid-cols-3 gap-3 rounded-xl bg-mist/40 px-4 py-3 text-sm">
            <div>
              <dt className="text-xs text-ink-soft">Entregado{caja.reembolsado ? " y reembolsado" : ""}</dt>
              <dd className="font-semibold tabular-nums text-ink">{formatearPesos(caja.monto + caja.reembolsado)}</dd>
            </div>
            <div>
              <dt className="text-xs text-ink-soft">Rendido</dt>
              <dd className="font-semibold tabular-nums text-ink">{formatearPesos(caja.monto + caja.reembolsado - saldoDespues)}</dd>
            </div>
            <div>
              <dt className="text-xs text-ink-soft">{saldoDespues >= 0 ? "Falta rendir" : "Hay que reembolsarle"}</dt>
              <dd className={`font-semibold tabular-nums ${saldoDespues < 0 ? "text-peligro" : "text-ink"}`}>{formatearPesos(Math.abs(saldoDespues))}</dd>
            </div>
          </dl>
        )}
        {enCurso && (
          <p role="status" className="mx-6 mt-3 rounded-xl bg-realce-suave px-4 py-3 text-sm text-ink">
            Esta caja chica ya tiene la rendición <strong>{enCurso.id}</strong> ({enCurso.documentos.length} documento{enCurso.documentos.length === 1 ? "" : "s"},{" "}
            {formatearPesos(enCurso.total)}): lo que ingreses acá se suma a ella.
          </p>
        )}
        <Campos>
          <CampoSeleccion etiqueta="Quién rinde" requerido deshabilitado={pagada} {...f.campo("persona")}
            opciones={[...personas.map((p) => ({ id: p.rut, titulo: `${p.nombre} (${formatearRut(p.rut)})` })), { id: OTRA, titulo: "Otra persona…" }]} />
          {d.persona === OTRA ? (
            <div className="grid grid-cols-2 gap-3">
              <CampoTexto etiqueta="RUT" requerido {...f.campo("rut")} marcador="12.345.678-9" />
              <CampoTexto etiqueta="Nombre" requerido {...f.campo("nombre")} />
            </div>
          ) : <div />}
          <CampoSeleccion etiqueta="Contra qué caja chica" deshabilitado={pagada} valor={fondoId} alCambiar={(v) => f.cambiar("fondoId", v)}
            opciones={[
              ...cajas.map((c) => ({ id: c.id, titulo: `${c.concepto} ${c.id} · ${c.saldo >= 0 ? `le quedan ${formatearPesos(c.saldo + (rendicion?.fondoId === c.id ? rendicion.total : 0))}` : `se le deben ${formatearPesos(-c.saldo)}`}` })),
              { id: SIN_CAJA, titulo: "Sin caja chica: pagó de su bolsillo (todo se le reembolsa)" },
            ]} />
          <CampoFecha etiqueta="Fecha de la rendición" requerido {...f.campo("fecha")} />
          <div className="sm:col-span-2">
            <CampoTexto etiqueta="Observaciones" {...f.campo("observaciones")} />
          </div>
        </Campos>

        <div className="border-t border-mist px-6 py-5">
          <div className="mb-3 flex flex-wrap items-center gap-3">
            <h3 className="font-display text-base font-semibold text-ink">Documentos</h3>
            <span className="text-sm text-ink-soft">{filas.filter((x) => x.monto).length} · {formatearPesos(total)}</span>
            <div className="ml-auto flex flex-wrap gap-2">
              <a href="/formatos/rendicion-de-gastos.xlsx" download className="inline-flex min-h-9 items-center rounded-full px-3 text-sm font-semibold text-ink underline-offset-2 hover:underline">
                Descargar formato Excel
              </a>
              <Boton tamano="chico" variante="secundario" onClick={() => setPegando((v) => !v)}>Pegar desde Excel</Boton>
              <Boton tamano="chico" variante="secundario" onClick={agregarFila}>
                Agregar documento
              </Boton>
            </div>
          </div>

          {pegando && (
            <div className="mb-4 rounded-xl border border-mist-deep bg-mist/30 p-4">
              <label htmlFor="pegado-rendicion" className="text-sm font-semibold text-ink">
                Copia las filas de la planilla (Fecha, Nombre, RUT, Tipo, N°, Detalle, Monto, Centro de costo…) y pégalas acá
              </label>
              <textarea id="pegado-rendicion" value={pegado} onChange={(e) => setPegado(e.target.value)} rows={6}
                className="mt-2 w-full rounded-lg border border-mist-deep bg-white px-3 py-2 font-mono text-xs" />
              <div className="mt-2 flex justify-end gap-2">
                <Boton tamano="chico" variante="secundario" onClick={() => { setPegando(false); setPegado(""); }}>Cancelar</Boton>
                <Boton tamano="chico" onClick={leerPegado} disabled={!pegado.trim()}>Leer documentos</Boton>
              </div>
            </div>
          )}
          {avisoPegado && <p role="status" className="mb-3 rounded-lg bg-realce-suave px-3 py-2 text-sm text-ink">{avisoPegado}</p>}

          {sinCentro.length > 0 && (
            <div className="mb-4 rounded-xl border border-alerta-borde bg-alerta-suave px-4 py-3">
              <p className="text-sm font-semibold text-ink">¿A qué centro de costo corresponde?</p>
              <p className="mb-2 text-xs text-ink-soft">La planilla trae estos nombres y no los reconocí. Elige uno y se aplica a todas sus filas.</p>
              <div className="flex flex-wrap gap-4">
                {sinCentro.map((t) => (
                  <label key={t} className="flex items-center gap-2 text-sm">
                    <span className="font-semibold">«{t}»</span>
                    <span className="text-xs text-ink-soft">({filas.filter((x) => x.centroTexto === t && !x.centro).length})</span>
                    <select className={`${celda} w-auto`} value="" onChange={(e) => asignarCentroTexto(t, e.target.value)}>
                      {opcionesCentro.map((o) => <option key={o.id} value={o.id}>{o.titulo}</option>)}
                    </select>
                  </label>
                ))}
              </div>
            </div>
          )}

          <div className="overflow-x-auto">
            <table className="w-full min-w-[82rem] text-sm">
              <thead>
                <tr className="text-left text-xs font-semibold uppercase tracking-wide text-ink-soft">
                  <th className="w-8 py-2 pr-2">N°</th>
                  <th className="w-36 py-2 pr-2">Fecha</th>
                  <th className="py-2 pr-2">Comercio</th>
                  <th className="w-32 py-2 pr-2">RUT</th>
                  <th className="w-24 py-2 pr-2">Tipo</th>
                  <th className="w-28 py-2 pr-2">N° doc.</th>
                  <th className="py-2 pr-2">Detalle</th>
                  <th className="w-28 py-2 pr-2 text-right">Monto</th>
                  <th className="w-44 py-2 pr-2">Centro de costo</th>
                  <th className="w-44 py-2 pr-2">Categoría</th>
                  <th className="w-16 py-2 pr-2 text-center" title="Equipos, herramientas, mobiliario: queda en la lista de Activos.">Activo</th>
                  <th className="py-2 pr-2">Comentario</th>
                  <th className="w-8 py-2" />
                </tr>
              </thead>
              <tbody>
                {filas.map((x, i) => {
                  const cats = x.centro ? categoriasDe(x.centro) : [];
                  return (
                    <tr key={x.clave} className="align-top">
                      <td className="py-1 pr-2 pt-3 text-xs text-ink-soft">{i + 1}</td>
                      <td className="py-1 pr-2"><input type="date" data-fecha-documento className={celda} value={x.fecha} onChange={(e) => cambiarFila(x.clave, { fecha: e.target.value })} aria-label={`Fecha del documento ${i + 1}`} /></td>
                      <td className="py-1 pr-2"><input className={celda} value={x.comercio} onChange={(e) => cambiarFila(x.clave, { comercio: e.target.value })} aria-label={`Comercio del documento ${i + 1}`} /></td>
                      <td className="py-1 pr-2"><input className={celda} value={x.rut} onChange={(e) => cambiarFila(x.clave, { rut: e.target.value })} aria-label={`RUT del documento ${i + 1}`} /></td>
                      <td className="py-1 pr-2">
                        <select className={celda} value={x.tipo_documento} onChange={(e) => cambiarFila(x.clave, { tipo_documento: e.target.value as TipoDocumentoRendicion })} aria-label={`Tipo del documento ${i + 1}`}>
                          <option value="boleta">Boleta</option>
                          <option value="factura">Factura</option>
                          <option value="otro">Otro</option>
                        </select>
                      </td>
                      <td className="py-1 pr-2"><input className={celda} value={x.documento} onChange={(e) => cambiarFila(x.clave, { documento: e.target.value })} aria-label={`N° del documento ${i + 1}`} /></td>
                      <td className="py-1 pr-2"><input className={celda} value={x.detalle} onChange={(e) => cambiarFila(x.clave, { detalle: e.target.value })} aria-label={`Detalle del documento ${i + 1}`} /></td>
                      <td className="py-1 pr-2">
                        <input inputMode="numeric" className={`${celda} text-right tabular-nums`} value={x.monto ? x.monto.toLocaleString("es-CL") : ""}
                          onChange={(e) => cambiarFila(x.clave, { monto: Number(e.target.value.replace(/\D/g, "")) || 0 })} aria-label={`Monto del documento ${i + 1}`} />
                      </td>
                      <td className="py-1 pr-2">
                        <select className={`${celda} ${x.centro ? "" : "border-alerta-borde"}`} value={x.centro} onChange={(e) => cambiarFila(x.clave, { centro: e.target.value })} aria-label={`Centro de costo del documento ${i + 1}`}>
                          {opcionesCentro.map((o) => <option key={o.id} value={o.id}>{o.titulo}</option>)}
                        </select>
                        {!x.centro && x.centroTexto && <p className="mt-0.5 text-xs text-ink-soft">Planilla: «{x.centroTexto}»</p>}
                      </td>
                      <td className="py-1 pr-2">
                        <select className={celda} value={x.categoria} disabled={!x.centro} onChange={(e) => cambiarFila(x.clave, { categoria: e.target.value })} aria-label={`Categoría del documento ${i + 1}`}>
                          <option value="">{x.centro ? "Sin categoría" : "—"}</option>
                          {cats.map((c) => <option key={c.id} value={c.id}>{c.nombre}</option>)}
                        </select>
                        {esOficina(x.centro) && apoyo.centrosOficina.length > 1 && (
                          <select className={`${celda} mt-1`} value={x.centro_costo || CENTRO_GENERAL} onChange={(e) => cambiarFila(x.clave, { centro_costo: e.target.value })} aria-label={`Centro de Oficina Central del documento ${i + 1}`}>
                            {apoyo.centrosOficina.map((c) => <option key={c.id} value={c.id}>{c.nombre}</option>)}
                          </select>
                        )}
                      </td>
                      <td className="py-1 pr-2 pt-2.5 text-center">
                        <input type="checkbox" className="h-4 w-4 accent-cyan"
                          checked={!!x.es_activo}
                          disabled={!x.centro || (esOficina(x.centro) && !categoriaActivoOficina)}
                          title={esOficina(x.centro) && !categoriaActivoOficina ? "Oficina Central no tiene una categoría de activos." : "Es un activo: queda en la lista de Activos."}
                          onChange={(e) => marcarActivo(x, e.target.checked)}
                          aria-label={`El documento ${i + 1} es un activo`} />
                      </td>
                      <td className="py-1 pr-2"><input className={celda} value={x.observaciones} onChange={(e) => cambiarFila(x.clave, { observaciones: e.target.value })} aria-label={`Comentario del documento ${i + 1}`} /></td>
                      <td className="py-1 pt-2">
                        <button type="button" onClick={() => setFilas((fs) => fs.filter((y) => y.clave !== x.clave))}
                          className="rounded-full px-2 py-1 text-ink-soft hover:bg-peligro-suave hover:text-peligro" aria-label={`Quitar el documento ${i + 1}`}>×</button>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
          <Boton tamano="chico" variante="secundario" onClick={agregarFila} className="mt-3">Agregar documento</Boton>

          <div className="mt-4 grid gap-4 sm:grid-cols-2">
            <div className="rounded-xl bg-mist/40 px-4 py-3 text-sm">
              <p className="mb-1 text-xs font-semibold uppercase tracking-wide text-ink-soft">Dónde queda el gasto</p>
              {porCentro.map(([c, m]) => (
                <p key={c || "sin"} className="flex justify-between gap-4">
                  <span className={c ? "text-ink" : "font-semibold text-alerta"}>{c ? nombreCentro(c) : "Sin centro de costo"}</span>
                  <span className="tabular-nums">{formatearPesos(m)}</span>
                </p>
              ))}
              <p className="mt-1 flex justify-between gap-4 border-t border-mist-deep pt-1 font-semibold">
                <span>Total rendido</span><span className="tabular-nums">{formatearPesos(total)}</span>
              </p>
            </div>
            <div className="rounded-xl bg-mist/40 px-4 py-3 text-sm">
              <p className="mb-1 text-xs font-semibold uppercase tracking-wide text-ink-soft">Con {persona.nombre || "la persona"}</p>
              {caja ? (
                <>
                  <p className="flex justify-between gap-4"><span>Disponible en {caja.id}</span><span className="tabular-nums">{formatearPesos(saldoAntes)}</span></p>
                  <p className="flex justify-between gap-4"><span>{enCurso ? "Lo que agregas" : "Esta rendición"}</span><span className="tabular-nums">−{formatearPesos(total)}</span></p>
                  <p className={`mt-1 flex justify-between gap-4 border-t border-mist-deep pt-1 font-semibold ${saldoDespues < 0 ? "text-peligro" : ""}`}>
                    <span>{saldoDespues >= 0 ? "Le queda por rendir" : "Hay que reembolsarle"}</span>
                    <span className="tabular-nums">{formatearPesos(Math.abs(saldoDespues))}</span>
                  </p>
                  {saldoDespues < 0 && <p className="mt-1 text-xs text-ink-soft">Al guardar, la caja chica ofrece «Reembolsar» para pagárselo en una nómina.</p>}
                </>
              ) : (
                <p>Pagó de su bolsillo: al guardar queda un reembolso de <strong className="tabular-nums">{formatearPesos(total)}</strong> por pagar en una nómina (Pagos › Nóminas › Agregar pagos).</p>
              )}
            </div>
          </div>
        </div>

        <Pie error={f.error} guardando={f.guardando} alCancelar={alCerrar} textoGuardar={rendicion ? "Guardar cambios" : "Guardar rendición"} />
      </form>
    </Dialogo>
  );
}
