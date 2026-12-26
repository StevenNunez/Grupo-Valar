"use client";
import { ivaDe } from "@/lib/iva";

import { SelectorAnexo } from "../ui/SelectorAnexo";
import { DialogoAdjuntos } from "../ui/Adjuntos";
import { RespaldosDeFicha } from "../ui/RespaldosDeFicha";
import { avisar } from "@/lib/avisos";
import { subirAdjunto, TIPOS_ACEPTADOS } from "@/lib/adjuntos";
import { useEffect, useState } from "react";
import {
  Ancho,
  CampoDinero,
  CampoFecha,
  CampoNumero,
  CampoSeleccion,
  CampoTexto,
  Campos,
  Confirmacion,
  Dialogo,
  Pie,
  useBorrado,
  useFormulario,
} from "../ui/Formulario";
import { CamposDelContrato } from "../ui/CamposDelContrato";
import type { CampoContrato, Datos } from "@/lib/campos";
import { actualizar, crear } from "@/lib/crud";
import { opcionesDeContrato, type ContratoBreve } from "@/lib/contratos";
import { formatearPesos, formatearUf, mesLargo } from "@/lib/formato";
import { edpRepetido, idEdp, nombreEdp, nombreSituacion, siguienteNumeroEdp, situacionEp, type EstadoEP, type EstadoPago, type TipoEdp } from "@/lib/ingresos";
import { camposEdp, clavesEdp, clavesRetencion, comportamientoEdp, montoUfTorres, resolverPlantillaEdp, resolverSeleccionEdp } from "@/lib/plantillas-edp";
import { supabase } from "@/lib/supabase";


const tipos: { id: TipoEdp; titulo: string }[] = [
  { id: "ordinario", titulo: "Ordinario" },
  { id: "extraordinario", titulo: "Extraordinario" },
];

/** Primer día del mes en curso: el período que cubre un EP nuevo. */
const mesActual = () => new Date().toISOString().slice(0, 8) + "01";
const hoy = () => new Date().toISOString().slice(0, 10);

type Borrador = {
  /** El anexo al que se cobra; vacío = contrato base. Cada uno lleva su serie de EDP. */
  anexo_id: string;
  contrato_id: string;
  numero: number;
  periodo: string;
  tipo_edp: TipoEdp;
  avance_periodo: number;
  monto_neto: number;
  monto_uf: number;
  retenciones: number;
  monto_cobrado: number;
  estado: EstadoEP;
  fecha_presentacion: string;
  fecha_pago: string;
};

function borradorDe(ep: EstadoPago | null): Borrador {
  if (!ep) {
    return {
      contrato_id: "",
      anexo_id: "",
      numero: 0,
      periodo: mesActual(),
      tipo_edp: "ordinario",
      avance_periodo: 0,
      monto_neto: 0,
      monto_uf: 0,
      retenciones: 0,
      monto_cobrado: 0,
      estado: "presentado",
      fecha_presentacion: hoy(),
      fecha_pago: "",
    };
  }
  return {
    contrato_id: ep.contratoId,
    anexo_id: ep.anexoId ?? "",
    numero: ep.numero,
    periodo: ep.periodo,
    tipo_edp: ep.tipoEdp,
    avance_periodo: ep.avancePeriodo,
    monto_neto: ep.montoNeto,
    monto_uf: ep.montoUf ?? 0,
    retenciones: ep.retenciones,
    monto_cobrado: ep.montoCobrado,
    estado: ep.estado,
    fecha_presentacion: ep.fechaPresentacion,
    fecha_pago: ep.fechaPago ?? "",
  };
}

export function FormularioEstadoPago({
  estadoPago,
  existentes,
  contratos,
  campos,
  alCerrar,
  alGuardado,
}: {
  estadoPago: EstadoPago | null;
  /** Los que ya existen: para proponer el número que sigue y no repetirlo. */
  existentes: EstadoPago[];
  contratos: ContratoBreve[];
  campos: CampoContrato[];
  alCerrar: () => void;
  alGuardado: () => void;
}) {
  const f = useFormulario<Borrador>(borradorDe(estadoPago));
  /* La planilla propia del contrato: cambia sola al cambiar el contrato de
     arriba, porque cada uno se presenta con informacion distinta. */
  const [propios, setPropios] = useState<Datos>(estadoPago?.datos ?? {});
  const [ufConsultada, setUfConsultada] = useState<{ clave: string; valor: number | null } | null>(null);
  const [errorUf, setErrorUf] = useState<string | null>(null);
  /* Respaldos: en un EP nuevo se eligen ahora y suben al crearlo; en uno existente
     se adjuntan al instante, y el formulario sigue abierto para guardar. */
  const [porSubir, setPorSubir] = useState<File[]>([]);
  const [adjuntando, setAdjuntando] = useState(false);
  const editando = estadoPago !== null;
  /* Dos estados: pendiente o pagado. Un EP que venía aprobado o facturado
     conserva ese paso en la base mientras siga pendiente. */
  const pendiente: EstadoEP = estadoPago && situacionEp(estadoPago) === "pendiente" ? estadoPago.estado : "presentado";
  const estados: { id: EstadoEP; titulo: string }[] = [
    { id: pendiente, titulo: nombreSituacion.pendiente },
    { id: "pagado", titulo: nombreSituacion.pagado },
    { id: "rechazado", titulo: nombreSituacion.rechazado },
  ];
  const pagado = f.datos.estado === "pagado";
  const contrato = contratos.find((c) => c.id === f.datos.contrato_id);
  const plantilla = resolverPlantillaEdp(
    estadoPago?.contratoId === f.datos.contrato_id ? estadoPago.datos.plantilla_edp : null,
    contrato?.plantillaEdp ?? "general",
  );
  /* Plantilla configurable: los campos marcados en el contrato. Un EDP ya
     emitido conserva los que tenía al emitirse. */
  const seleccion = resolverSeleccionEdp(
    estadoPago?.contratoId === f.datos.contrato_id ? estadoPago.datos.campos_edp : null,
    contrato?.camposEdp ?? [],
  );
  const comportamiento = comportamientoEdp(plantilla, seleccion);
  const claveUf = `${f.datos.contrato_id}:${f.datos.periodo}`;
  const ufGuardada = estadoPago?.contratoId === f.datos.contrato_id &&
    estadoPago.periodo === f.datos.periodo &&
    typeof estadoPago.datos.valor_uf_periodo === "number"
    ? estadoPago.datos.valor_uf_periodo : null;
  const valorUf = ufGuardada ?? (ufConsultada?.clave === claveUf ? ufConsultada.valor : null);
  const camposPlantilla = camposEdp(plantilla, f.datos.tipo_edp, seleccion, propios);
  const ufConceptos = comportamiento.usaUf ? montoUfTorres(propios) : 0;
  // La planilla histórica trae el total en UF, pero no el desglose. Al cargar
  // conceptos nuevos, su suma pasa a ser el total y evita contarlo dos veces.
  const ufTotal = ufConceptos > 0 ? ufConceptos : f.datos.monto_uf;
  const netoCalculado = valorUf !== null && ufTotal > 0 ? Math.round(ufTotal * valorUf) : null;
  const netoVisible = comportamiento.usaUf ? netoCalculado : f.datos.monto_neto;
  const hayRetencionesDesglosadas = comportamiento.desglosaRetenciones &&
    clavesRetencion.some((clave) => propios[clave] !== undefined);
  const retencionesDesglosadas = hayRetencionesDesglosadas
    ? clavesRetencion.reduce((total, clave) => total + (Number(propios[clave]) || 0), 0)
    : 0;
  const retenciones = hayRetencionesDesglosadas ? retencionesDesglosadas : f.datos.retenciones;
  const camposAdicionales = campos.filter((c) => !clavesEdp(plantilla, seleccion).includes(c.clave));

  useEffect(() => {
    if (!comportamiento.usaUf || !f.datos.periodo) return;
    if (ufGuardada !== null) return;
    let vigente = true;
    const inicio = f.datos.periodo.slice(0, 7) + "-01";
    const [ano, mes] = inicio.split("-").map(Number);
    const fin = new Date(Date.UTC(ano, mes, 1)).toISOString().slice(0, 10);
    void supabase.from("uf_diaria").select("valor").gte("fecha", inicio).lt("fecha", fin)
      .order("fecha", { ascending: false }).limit(1).then(({ data, error }) => {
        if (!vigente) return;
        setUfConsultada({ clave: claveUf, valor: !error && data?.length ? Number(data[0].valor) : null });
        setErrorUf(error ? "No se pudo consultar la UF del período." : null);
      });
    return () => { vigente = false; };
  }, [comportamiento.usaUf, f.datos.periodo, claveUf, ufGuardada]);

  /* El número es correlativo por contrato, anexo y tipo: al crear se propone
     el que sigue cada vez que cambia uno de los tres. Al editar no se toca. */
  function proponerNumero(cambio: Partial<Pick<Borrador, "contrato_id" | "anexo_id" | "tipo_edp">>) {
    if (editando) return;
    const d = { ...f.datos, ...cambio };
    if (!d.contrato_id) return;
    f.cambiar("numero", siguienteNumeroEdp(existentes, d.contrato_id, d.anexo_id || null, d.tipo_edp));
  }

  function elegirContrato(id: string) {
    f.cambiar("contrato_id", id);
    proponerNumero({ contrato_id: id, anexo_id: "" });
    f.cambiar("anexo_id", "");
    f.cambiar("monto_uf", 0);
    f.cambiar("monto_neto", 0);
    setPropios({});
    setUfConsultada(null);
    setErrorUf(null);
  }
  const borrado = useBorrado("estados_pago", estadoPago?.id, () => {
    alGuardado();
    alCerrar();
  });

  function onSubmit(e: React.FormEvent) {
    e.preventDefault();
    const resto = f.datos;
    const repetido = edpRepetido(existentes, {
      contratoId: resto.contrato_id, anexoId: resto.anexo_id || null, tipoEdp: resto.tipo_edp, numero: resto.numero,
    }, estadoPago?.id);
    if (resto.numero < 1) {
      f.setError("Indica el N° del estado de pago.");
      return;
    }
    if (repetido) {
      f.setError(`Ya existe el ${nombreEdp(resto.numero, resto.tipo_edp)} de este contrato (${mesLargo(repetido.periodo)}). El ordinario y el extraordinario se numeran aparte.`);
      return;
    }
    if (comportamiento.usaUf) {
      if (ufTotal <= 0) {
        setErrorUf("Ingresa el total en UF o el monto de los conceptos en UF.");
        return;
      }
      if (valorUf === null) {
        setErrorUf("Falta la UF del período para convertir el monto a pesos.");
        return;
      }
    }
    const datosActivos = plantilla !== "general" && f.datos.tipo_edp === "ordinario"
      ? Object.fromEntries(Object.entries(propios).filter(([clave]) => clave !== "monto_gr"))
      : propios;
    const neto = comportamiento.usaUf ? (netoCalculado ?? 0) : resto.monto_neto;
    const volvioAPendiente = estadoPago?.estado === "pagado" && !pagado;
    const fila = {
      ...resto,
      monto_neto: neto,
      anexo_id: resto.anexo_id || null,
      retenciones,
      // Sin monto escrito, pagó todo menos la retención.
      monto_cobrado: pagado ? resto.monto_cobrado || Math.max(0, neto - retenciones) : volvioAPendiente ? 0 : resto.monto_cobrado,
      // Vacía va nula: una cadena vacía no es una fecha y Postgres la rechazaría.
      fecha_pago: pagado ? resto.fecha_pago || null : null,
      // El monto en UF es opcional: cero significa "no se pactó en UF", no cero UF.
      monto_uf: comportamiento.usaUf ? ufTotal : resto.monto_uf > 0 ? resto.monto_uf : null,
      // Se guarda con qué plantilla (y qué campos, si es configurable) se emitió.
      datos: {
        ...datosActivos,
        plantilla_edp: plantilla,
        ...(plantilla === "configurable" ? { campos_edp: seleccion } : {}),
        ...(comportamiento.usaUf && valorUf !== null ? { valor_uf_periodo: valorUf } : {}),
      },
    };

    f.enviar(
      async () => {
        if (editando) return actualizar("estados_pago", estadoPago.id, fila);
        const id = idEdp(resto.contrato_id, resto.anexo_id || null, resto.tipo_edp, resto.numero);
        await crear("estados_pago", { ...fila, id });
        /* El EP ya quedó creado: si un respaldo no sube, no se pierde el registro. */
        for (const archivo of porSubir) {
          try {
            await subirAdjunto({ tabla: "estados_pago", registroId: id, archivo });
          } catch (e) {
            avisar(`Guardado, pero no se pudo adjuntar ${archivo.name}: ${e instanceof Error ? e.message : String(e)}`);
          }
        }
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
        titulo={editando ? "Editar estado de pago" : "Nuevo estado de pago"}
        descripcion={
          editando
            ? `${estadoPago.id} · cada cambio queda registrado con tu nombre y la hora.`
            : "Al presentarlo ya cuenta como cobrado; cuando el mandante pague, se marca pagado."
        }
        abierto
        alCerrar={alCerrar}
      >
        <form onSubmit={onSubmit}>
          <Campos>
            <CampoSeleccion
              etiqueta="Contrato"
              requerido
              opciones={[{ id: "", titulo: "— Seleccionar contrato —" }, ...opcionesDeContrato(contratos)]}
              valor={f.datos.contrato_id}
              alCambiar={elegirContrato}
            />
            {f.datos.contrato_id && <SelectorAnexo contratoId={f.datos.contrato_id} valor={f.datos.anexo_id} alCambiar={(v) => { f.cambiar("anexo_id", v); proponerNumero({ anexo_id: v }); }}
              ayuda="Un anexo lleva su propia serie de estados de pago y su propio resultado." />}

            {f.datos.contrato_id && <>
            <Ancho>
              <p className="rounded-xl bg-mist/50 px-4 py-3 text-sm text-ink-soft">
                Plantilla de {contrato?.nombre ?? "este contrato"}: el detalle y el PDF usan los datos de este contrato.
              </p>
            </Ancho>

            <CampoNumero
              etiqueta="N° de EP"
              requerido
              min={1}
              ayuda={editando ? "Correlativo del contrato. El ordinario y el extraordinario se numeran aparte." : "El que sigue en este contrato y tipo. El código se arma solo."}
              {...f.campo("numero")}
            />

            <CampoFecha
              etiqueta="Período"
              requerido
              ayuda="El mes que cubre. Usa el día 1."
              {...f.campo("periodo")}
            />

            <CampoSeleccion
              etiqueta="Tipo"
              requerido
              opciones={tipos}
              ayuda="Extraordinario es lo que se cobra fuera del contrato base. Cada tipo lleva su numeración."
              valor={f.datos.tipo_edp}
              alCambiar={(v) => { f.cambiar("tipo_edp", v as TipoEdp); proponerNumero({ tipo_edp: v as TipoEdp }); }}
            />

            {plantilla === "general" && <CampoNumero
              etiqueta="Avance del período"
              min={0}
              max={100}
              sufijo="%"
              {...f.campo("avance_periodo")}
            />}

            {comportamiento.usaUf ? <>
              {ufConceptos === 0 && <CampoNumero
                etiqueta="Total del EDP en UF"
                requerido
                min={0}
                sufijo="UF"
                ayuda="Úsalo si aún no tienes el desglose por concepto."
                {...f.campo("monto_uf")}
              />}
              <Ancho><p className="rounded-xl bg-mist/50 px-4 py-3 text-sm text-ink-soft">
                {netoCalculado !== null
                  ? <>{formatearUf(ufTotal)} UF × ${formatearUf(valorUf ?? 0)} = <strong className="text-ink">{formatearPesos(netoCalculado)}</strong> netos.</>
                  : "El monto neto se calculará con la UF del período al ingresar el total en UF."}
                {ufConceptos > 0 && " El desglose reemplaza el total en UF ingresado previamente."}
              </p></Ancho>
            </> : <CampoDinero etiqueta="Monto neto" requerido {...f.campo("monto_neto")} />}

            {plantilla === "general" && <CampoNumero
              etiqueta="Monto en UF"
              min={0}
              sufijo="UF"
              ayuda="Solo si el contrato se pactó en UF. Se deja en cero si no."
              {...f.campo("monto_uf")}
            />}

            {plantilla !== "general" && <Ancho>
              <p className="rounded-xl bg-mist/50 px-4 py-3 text-sm text-ink-soft">
                {netoVisible === null
                  ? "Al ingresar el monto del EDP se mostrarán el IVA y el total con IVA."
                  : <>Neto: <strong className="text-ink">{formatearPesos(netoVisible)}</strong>
                    {" · "}IVA referencial (19%): <strong className="text-ink">{formatearPesos(ivaDe(netoVisible))}</strong>
                    {" · "}Total con IVA: <strong className="text-ink">{formatearPesos(netoVisible + ivaDe(netoVisible))}</strong></>}
              </p>
            </Ancho>}

            {hayRetencionesDesglosadas ? <Ancho>
              <p className="rounded-xl bg-mist/50 px-4 py-3 text-sm text-ink-soft">
                Retenciones del contrato: <strong className="text-ink">{formatearPesos(retenciones)}</strong>.
              </p>
            </Ancho> : <CampoDinero
              etiqueta="Retención de garantía"
              ayuda="Lo que el mandante retiene hasta el cierre."
              {...f.campo("retenciones")}
            />}

            <CampoSeleccion etiqueta="Estado" requerido opciones={estados}
              ayuda="Se marca pagado cuando paga el mandante. No hace falta la orden ni la factura."
              {...f.campo("estado")} />

            {pagado && <>
              <CampoFecha etiqueta="Fecha de pago" ayuda="Cuándo pagó el mandante." {...f.campo("fecha_pago")} />
              <CampoDinero
                etiqueta="Monto que pagó el mandante"
                ayuda="Déjalo en cero si pagó todo menos la retención."
                {...f.campo("monto_cobrado")}
              />
            </>}

            <CampoFecha
              etiqueta="Fecha de presentación"
              requerido
              {...f.campo("fecha_presentacion")}
            />

            <Ancho>
              <p className="rounded-xl bg-mist/50 px-4 py-3 text-sm text-ink-soft">
                A cobrar:{" "}
                <span className="font-semibold text-ink">
                  {comportamiento.usaUf && netoCalculado === null
                    ? "—"
                    : formatearPesos((comportamiento.usaUf ? netoCalculado ?? 0 : f.datos.monto_neto) - retenciones)}
                </span>
                <span className="ml-2 text-xs">Neto menos la retención de garantía.</span>
              </p>
            </Ancho>

            {camposPlantilla.length > 0 && <Ancho>
              <h3 className="border-t border-mist pt-5 font-display text-sm font-semibold text-ink">Detalle de {contrato?.nombre}</h3>
            </Ancho>}
            {camposPlantilla.map((campo) => {
              const valor = propios[campo.clave];
              const cambiar = (v: string | number) => setPropios((previo) => ({ ...previo, [campo.clave]: v }));
              if (campo.tipo === "texto") return <CampoTexto key={campo.clave} etiqueta={campo.etiqueta} valor={typeof valor === "string" ? valor : ""} alCambiar={cambiar} />;
              if (campo.tipo === "moneda") return <CampoDinero key={campo.clave} etiqueta={campo.etiqueta} valor={Number(valor) || 0} alCambiar={cambiar} />;
              /* Un concepto en UF muestra al lado cuánto es en pesos con la UF del período. */
              const enPesos = campo.unidad === "UF" && comportamiento.usaUf && valorUf !== null && Number(valor) > 0
                ? `= ${formatearPesos(Math.round(Number(valor) * valorUf))} (UF ${formatearUf(valorUf)})`
                : campo.unidad === "UF" && comportamiento.usaUf && valorUf === null ? "Falta la UF del período para convertir a pesos." : undefined;
              return <CampoNumero key={campo.clave} etiqueta={campo.etiqueta} sufijo={campo.unidad} min={0} ayuda={enPesos} valor={Number(valor) || 0} alCambiar={cambiar} />;
            })}

            <Ancho>
              <div className="border-t border-mist pt-5">
                <h3 className="font-display text-sm font-semibold text-ink">Respaldos</h3>
                {editando ? <>
                  <RespaldosDeFicha tabla="estados_pago" registroId={estadoPago.id} />
                  <button type="button" onClick={() => setAdjuntando(true)} className="mt-3 rounded-full border border-mist-deep px-4 py-2 text-xs font-semibold text-ink hover:border-ink">
                    Adjuntar respaldo
                  </button>
                  <p className="mt-1.5 text-xs text-ink-soft">El archivo se guarda al subirlo. Los cambios del formulario se guardan con el botón de abajo.</p>
                </> : <>
                  <input type="file" multiple accept={TIPOS_ACEPTADOS} aria-label="Adjuntar respaldo"
                    onChange={(e) => {
                      const nuevos = Array.from(e.target.files ?? []);
                      setPorSubir((previos) => [...previos, ...nuevos]);
                    }}
                    className="mt-2 block w-full text-xs text-ink-soft file:mr-3 file:rounded-full file:border file:border-mist-deep file:bg-white file:px-4 file:py-2 file:text-xs file:font-semibold file:text-ink" />
                  {porSubir.length > 0 && <ul className="mt-2 flex flex-col gap-1 text-xs text-ink-soft">
                    {porSubir.map((a, i) => <li key={a.name + i} className="flex items-center justify-between rounded-lg bg-mist/50 px-3 py-1.5">
                      <span className="truncate">{a.name}</span>
                      <button type="button" onClick={() => setPorSubir((p) => p.filter((_, j) => j !== i))} className="ml-3 font-semibold text-peligro">Quitar</button>
                    </li>)}
                  </ul>}
                  <p className="mt-1.5 text-xs text-ink-soft">Se adjuntan al crear el estado de pago.</p>
                </>}
              </div>
            </Ancho>

            {errorUf && <Ancho><p role="alert" className="text-sm text-peligro">{errorUf}</p></Ancho>}

            <CamposDelContrato
              campos={camposAdicionales}
              contratoId={f.datos.contrato_id}
              seccion="estado_pago"
              datos={propios}
              alCambiar={setPropios}
            />
            </>}
          </Campos>

          <Pie
            error={f.error}
            guardando={f.guardando}
            alCancelar={alCerrar}
            textoGuardar={editando ? "Guardar cambios" : "Crear estado de pago"}
            alEliminar={editando ? borrado.abrir : undefined}
          />
        </form>
      </Dialogo>

      {editando && adjuntando && (
        <DialogoAdjuntos tabla="estados_pago" registroId={estadoPago.id} titulo={estadoPago.id}
          abierto alCerrar={() => setAdjuntando(false)} />
      )}

      <Confirmacion
        abierto={borrado.confirmando}
        titulo="Eliminar estado de pago"
        detalle={`Se va a eliminar ${estadoPago?.id ?? ""}. Deja de contar en lo cobrado del contrato.`}
        error={borrado.error}
        procesando={borrado.borrando}
        alCancelar={borrado.cerrar}
        alConfirmar={borrado.confirmar}
      />
    </>
  );
}
