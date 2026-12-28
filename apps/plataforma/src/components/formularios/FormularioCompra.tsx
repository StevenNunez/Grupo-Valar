"use client";
import { ivaDe } from "@/lib/iva";

import { mensajeParaPersona } from "@/lib/errores";

import { SeccionRespaldos, useRespaldos } from "@/components/ui/Respaldos";
import { SelectorAnexo } from "../ui/SelectorAnexo";
import { useEffect, useState } from "react";
import {
  Ancho,
  CampoDinero,
  CampoFecha,
  CampoMes,
  CampoSeleccion,
  CampoTexto,
  Campos,
  Confirmacion,
  Dialogo,
  Pie,
  useFormulario,
} from "../ui/Formulario";
import { Combo } from "../ui/Combo";
import { CamposDelContrato } from "../ui/CamposDelContrato";
import { FormularioProveedor } from "./FormularioProveedor";
import { LineasDeGasto, lineaVacia, netoLinea, type LineaGasto } from "./LineasDeGasto";
import { IngresoAPagnol } from "./IngresoAPagnol";
import { deshacerCompraConPagnol } from "@/lib/pagnol/navegador";
import { supabase } from "@/lib/supabase";
import { formatearRut, type Proveedor } from "@/lib/abastecimiento";
import type { CampoContrato, Datos } from "@/lib/campos";
import { categoriasDe, type Categoria } from "@/lib/categorias";
import { crearConId, eliminar } from "@/lib/crud";
import { CONTRATO_OFICINA, esOficina, opcionesDeContrato, type ContratoBreve } from "@/lib/contratos";
import { cargarLineasDeCompra, guardarCompraDirecta, siguienteIdCompra, type Compra, type EstadoPagoCompra } from "@/lib/egresos";
import { formatearPesos } from "@/lib/formato";
import { retencionDe } from "@/lib/honorarios";
import { CasillaHonorarios, ResumenHonorarios } from "../ui/Honorarios";
import { agregarCuotas } from "@/lib/pagos";
import { PagosHechos, type PagoHecho } from "./PagosHechos";
import { useAvisoParecidos } from "../ui/AvisoParecidos";

/**
 * Las categorías que puede llevar un gasto al contado: las de compras y,
 * después, las de servicios del contrato. Un servicio pagado al contado (una
 * grúa, una recarga de extintores) entra por este formulario —es el que llega
 * a la nómina de pago—, y el Dashboard lo cuenta como Servicios porque
 * `costos_unificados` clasifica cada compra por la familia de su categoría.
 */
function categoriasDeGasto(todas: Categoria[], contratoId: string) {
  return [...categoriasDe(todas, contratoId, "compras"), ...categoriasDe(todas, contratoId, "servicios")];
}

const comoOpcion = (c: Categoria) => ({ id: c.id, nombre: c.nombre, esActivo: c.esActivo, grupo: c.familia === "servicios" ? "Servicios" : "Compras" });

/**
 * Una compra directa de Control de Gestión: el documento y sus líneas.
 *
 * Una factura de ferretería trae varias líneas con categorías distintas y a
 * veces alguna reembolsable; antes había que crear una compra por línea
 * repitiendo proveedor, documento y fecha. Ahora el documento lleva su detalle
 * (migración 0053) y el costo sale por línea.
 *
 * Es la compra SIN orden de compra, al contado: no espera recepción, así que
 * queda pagable de inmediato. La factura de una OC se registra y se edita en el
 * ciclo de la orden.
 *
 * Una compra tiene fecha documental y mes de control. Normalmente coinciden;
 * si una factura de agosto se imputa en septiembre, ambos datos quedan visibles
 * y el Dashboard usa el mes de control sin alterar la fecha del comprobante.
 */

const mesActual = () => `${new Date().toISOString().slice(0, 7)}-01`;
const hoy = () => new Date().toISOString().slice(0, 10);

type Cabecera = {
  contrato_id: string;
  /** El anexo al que se carga; vacío = contrato base. */
  anexo_id: string;
  proveedor_id: string;
  proveedor: string;
  documento: string;
  fecha: string;
  periodo_control: string;
  iva: number;
  estado_pago: EstadoPagoCompra;
  /** El día en que se pagó, si se ingresa pagada. */
  fecha_pago: string;
};

const estadosPago = [
  { id: "pendiente" as const, titulo: "Pendiente de pago" },
  { id: "pagada" as const, titulo: "Pagada" },
  { id: "anulada" as const, titulo: "Anulada (se dejó sin efecto: no cuenta como gasto)" },
];

/** Una factura que ya se conoce (del SII): el formulario parte lleno con ella. */
export type CompraSugerida = {
  proveedorId: string | null;
  proveedor: string;
  documento: string;
  fecha: string;
  neto: number;
  iva: number;
  descripcion: string;
};

function cabeceraDe(compra: Compra | null, contratos: ContratoBreve[], sugerida?: CompraSugerida): Cabecera {
  if (!compra) {
    return {
      contrato_id: contratos[0]?.id ?? "",
      anexo_id: "",
      proveedor_id: sugerida?.proveedorId ?? "",
      proveedor: sugerida?.proveedor ?? "",
      documento: sugerida?.documento ?? "",
      fecha: sugerida?.fecha ?? hoy(),
      periodo_control: sugerida ? `${sugerida.fecha.slice(0, 7)}-01` : mesActual(),
      iva: 0,
      estado_pago: "pendiente",
      // La de una factura del SII ya pagada casi nunca es la de hoy: se pide.
      fecha_pago: sugerida ? "" : hoy(),
      ...(sugerida ? { iva: sugerida.iva } : {}),
    };
  }
  return {
    contrato_id: compra.contratoId,
    anexo_id: compra.anexoId ?? "",
    proveedor_id: compra.proveedorId ?? "",
    proveedor: compra.proveedor,
    documento: compra.documento ?? "",
    fecha: compra.fecha,
    periodo_control: compra.periodoControl,
    iva: compra.iva,
    estado_pago: compra.estadoPago,
    fecha_pago: compra.fechaPago ?? hoy(),
  };
}

export function FormularioCompra({
  compra,
  compras,
  contratos,
  campos,
  proveedores,
  categorias,
  alCerrar,
  alGuardado,
  alElegirOficina,
  paraNomina = false,
  sugerida,
}: {
  /** Una factura del SII sin OC: proveedor, N°, fecha, neto e IVA ya puestos. */
  sugerida?: CompraSugerida;
  /**
   * Abierto desde la nómina de pago: el gasto entra para pagarse ahí, así que
   * queda siempre pendiente (sin «Pagada» ni pagos hechos). Lo ya pagado por
   * fuera se ingresa en Egresos.
   */
  paraNomina?: boolean;
  /**
   * Si se da, el selector ofrece también «Oficina Central». Oficina Central no
   * es un contrato: su gasto es un egreso suyo, con su propio formulario, y
   * quien llama lo abre al elegirla (la nómina, 0146).
   */
  alElegirOficina?: () => void;
  compra: Compra | null;
  /** Las que ya existen: de ahí sale el correlativo del código. */
  compras: Compra[];
  contratos: ContratoBreve[];
  /** La planilla propia de cada contrato. */
  campos: CampoContrato[];
  /** El maestro de Abastecimiento. */
  proveedores: Proveedor[];
  /** Las categorías de costo, propias de cada contrato. */
  categorias: Categoria[];
  alCerrar: () => void;
  /** Recibe el código de la compra guardada y lo que le queda por pagar. */
  alGuardado: (codigo?: string, porPagar?: number) => void;
}) {
  const f = useFormulario<Cabecera>(cabeceraDe(compra, contratos, compra ? undefined : sugerida));
  const editando = compra !== null;
  const [lineas, setLineas] = useState<LineaGasto[]>(() => (compra ? []
    : sugerida ? [lineaVacia({ descripcion: sugerida.descripcion, cantidad: 1, precio_unitario: sugerida.neto })]
    : [lineaVacia()]));
  const [cargandoLineas, setCargandoLineas] = useState(editando);
  /* El IVA sigue a las líneas mientras no se escriba a mano: hay facturas con
     redondeos del proveedor que no dan exactamente lo calculado. */
  // El IVA de una factura del SII es el que dice el documento.
  const [ivaTocado, setIvaTocado] = useState(editando || !!sugerida);
  /* Un gasto exento (boleta, honorarios, pasajes) va sin IVA aunque la categoría lo lleve. Una compra
     guardada con neto y sin IVA se abre como exenta. */
  const [exento, setExento] = useState(compra !== null ? compra.neto > 0 && compra.iva === 0 : !!sugerida && sugerida.neto > 0 && sugerida.iva === 0);
  /* Boleta de honorarios o de terceros (0129): sin IVA y con retención del año
     de la boleta. El neto (la suma de las líneas) es el bruto, que es el gasto. */
  const [honorarios, setHonorarios] = useState(compra?.boletaHonorarios ?? false);
  const [confirmando, setConfirmando] = useState(false);
  const [errorBorrado, setErrorBorrado] = useState<string | null>(null);
  const [borrando, setBorrando] = useState(false);
  const [propios, setPropios] = useState<Datos>(compra?.datos ?? {});
  const [creandoProveedor, setCreandoProveedor] = useState(false);
  const [pasandoAOficina, setPasandoAOficina] = useState(false);
  /* Una compra nueva pagada en partes por fuera: cada transferencia con su día. */
  const [enPartes, setEnPartes] = useState(false);
  const [abonos, setAbonos] = useState<PagoHecho[]>([]);
  const [pasando, setPasando] = useState(false);
  const [errorPaso, setErrorPaso] = useState<string | null>(null);
  /* Repartir el costo entre contratos (0150): cada línea elige el suyo. */
  const [repartir, setRepartir] = useState(false);
  /* Antes de guardar, si ya hay un gasto parecido (0151): solo avisa. */
  const parecidos = useAvisoParecidos();

  /* Al editar se traen sus líneas. Una compra anterior a las líneas no tiene:
     se muestra como una sola, con su detalle, categoría, tipo y neto; al
     guardarla queda con el formato nuevo y los mismos montos. */
  useEffect(() => {
    if (!compra) return;
    let vigente = true;
    cargarLineasDeCompra(compra.id)
      .then((ls) => {
        if (!vigente) return;
        // Una línea de otro contrato: la compra está repartida.
        const contratoDe = (id: string) => (id === compra.contratoId ? "" : id);
        if (ls.some((l) => contratoDe(l.contratoId))) setRepartir(true);
        setLineas(
          ls.length > 0
            ? ls.map(({ contratoId, ...l }) => lineaVacia({ ...l, contrato_id: contratoDe(contratoId) }))
            : [lineaVacia({ descripcion: compra.detalle, cantidad: 1, precio_unitario: compra.neto, categoria_id: compra.categoriaId ?? "", tipo: compra.tipo })],
        );
      })
      .catch((e) => vigente && f.setError(mensajeParaPersona(e, "FormularioCompra")))
      .finally(() => vigente && setCargandoLineas(false));
    return () => {
      vigente = false;
    };
    // Solo al abrir: la compra no cambia mientras el diálogo está abierto.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  /* El código no se teclea: es el contrato y el mes. Escribirlo a mano es la
     forma más común de terminar con dos compras del mismo mes con el mismo
     código, o con uno que no calza con ningún contrato. */
  const codigo = editando
    ? compra.id
    : siguienteIdCompra(compras, f.datos.contrato_id, f.datos.periodo_control);

  const propias = categoriasDeGasto(categorias, f.datos.contrato_id);
  const afectaIva = (id: string) => categorias.find((c) => c.id === id)?.afectaIva ?? true;
  const neto = lineas.reduce((t, l) => t + netoLinea(l), 0);
  const ivaCalculado = lineas.reduce((t, l) => t + (afectaIva(l.categoria_id) ? ivaDe(netoLinea(l)) : 0), 0);
  const iva = exento || honorarios ? 0 : ivaTocado ? f.datos.iva : ivaCalculado;

  /* El presupuesto de cada categoría del documento, con lo que ya lleva en el
     mes sin contar esta compra. Es el semáforo de desviación de la planilla. */
  const semaforo = propias
    .filter((c) => c.presupuestoMensual > 0 && lineas.some((l) => l.categoria_id === c.id))
    .map((c) => {
      const yaLleva = compras
        .filter((x) => x.id !== compra?.id && x.categoriaId === c.id && x.periodoControl.slice(0, 7) === f.datos.periodo_control.slice(0, 7))
        .reduce((t, x) => t + x.neto, 0);
      const estaCompra = lineas.filter((l) => l.categoria_id === c.id).reduce((t, l) => t + netoLinea(l), 0);
      return { categoria: c, acumulado: yaLleva + estaCompra };
    });

  /* Cambiar de contrato deja categorías que en el nuevo no existen. Se limpian. */
  function elegirContrato(id: string) {
    if (alElegirOficina && esOficina(id)) return alElegirOficina();
    if (id !== f.datos.contrato_id) setPropios({});
    f.cambiar("contrato_id", id);
    const delNuevo = new Set(categoriasDeGasto(categorias, id).map((c) => c.id));
    setLineas((ls) => ls.map((l) => {
      // Las que ya iban al contrato nuevo pasan a seguir al documento.
      if (l.contrato_id === id) return { ...l, contrato_id: "" };
      // Las que tienen su propio contrato no cambian.
      if (l.contrato_id) return l;
      return delNuevo.has(l.categoria_id) ? l : { ...l, categoria_id: "" };
    }));
  }

  /* Dejar de repartir: todas las líneas vuelven al contrato del documento. */
  function cambiarReparto(si: boolean) {
    setRepartir(si);
    if (si) return;
    const delDocumento = new Set(propias.map((c) => c.id));
    setLineas((ls) => ls.map((l) => (l.contrato_id
      ? { ...l, contrato_id: "", categoria_id: delDocumento.has(l.categoria_id) ? l.categoria_id : "" }
      : l)));
  }

  /* El proveedor se elige del maestro y el nombre se copia: el enlace sirve para
     consultar, el texto es lo que dice el documento. */
  function elegirProveedor(id: string) {
    f.cambiar("proveedor_id", id);
    const p = proveedores.find((x) => x.id === id);
    if (p) f.cambiar("proveedor", p.razonSocial);
  }

  const respaldos = useRespaldos("compras", editando ? compra.id : null);
  function onSubmit(e: React.FormEvent) {
    e.preventDefault();
    const conDescripcion = lineas.filter((l) => l.descripcion.trim());
    if (!f.datos.proveedor.trim()) return f.setError("Elige el proveedor.");
    if (conDescripcion.length === 0) return f.setError("Agrega al menos una línea con descripción.");
    if (conDescripcion.some((l) => l.cantidad <= 0)) return f.setError("Cada línea necesita una cantidad mayor que cero.");
    if (f.datos.estado_pago === "pagada" && !f.datos.fecha_pago) return f.setError("Indica el día en que se pagó.");
    if (f.datos.estado_pago === "pagada" && f.datos.fecha_pago > hoy()) return f.setError("La fecha de pago no puede ser futura.");
    const hechos = enPartes ? abonos.filter((a) => a.monto > 0) : [];
    if (hechos.some((a) => !a.fecha || a.fecha > hoy())) return f.setError("Cada pago hecho necesita su día, y no puede ser futuro.");
    if (hechos.reduce((t, a) => t + a.monto, 0) > neto + iva) {
      return f.setError(`Los pagos hechos suman más que el total de la compra (${formatearPesos(neto + iva)}).`);
    }

    const documento = [{
      clave: "documento", proveedorId: f.datos.proveedor_id, nombre: f.datos.proveedor, documento: f.datos.documento,
      total: neto + iva, fecha: f.datos.fecha,
    }];
    void parecidos.revisarYGuardar(documento, compra?.id ?? null, () => f.enviar(
      async () => {
        await guardarCompraDirecta({
          id: codigo,
          contratoId: f.datos.contrato_id,
          anexoId: f.datos.anexo_id || null,
          proveedorId: f.datos.proveedor_id,
          proveedor: f.datos.proveedor,
          documento: f.datos.documento,
          fecha: f.datos.fecha,
          periodoControl: f.datos.periodo_control,
          iva,
          estadoPago: paraNomina ? "pendiente" : f.datos.estado_pago,
          fechaPago: !paraNomina && f.datos.estado_pago === "pagada" ? f.datos.fecha_pago : null,
          datos: propios,
          // Solo se toca si hay boleta (o la hubo): así sin la 0129 lo demás sigue guardando.
          ...(honorarios || compra?.boletaHonorarios
            ? { honorarios: { retencion: honorarios ? retencionDe(neto, f.datos.fecha) : null, teniaBoleta: Boolean(compra?.boletaHonorarios) } }
            : {}),
          lineas: conDescripcion.map(({ descripcion, unidad, cantidad, precio_unitario, categoria_id, tipo, contrato_id }) => ({
            descripcion: descripcion.trim(), unidad, cantidad, precio_unitario, categoria_id, tipo,
            contrato_id: repartir ? contrato_id : "",
          })),
        });
        /* Pagada en partes: cada transferencia con su día. La base suma lo pagado
           y la deja «pagada» cuando completa el total (0097). */
        if (hechos.length > 0) {
          try {
            await agregarCuotas(codigo, hechos.map((a, i) => ({
              numero: i + 1, monto: a.monto, fechaProgramada: null, fechaPago: a.fecha, referencia: a.referencia,
            })));
          } catch (e) {
            throw new Error(`La compra ${codigo} quedó guardada, pero sus pagos no: ${mensajeParaPersona(e, "FormularioCompra")} Anótalos en Pagos → Pagos.`);
          }
        }
      },
      () => {
        if (!editando) void respaldos.subirA(codigo);
        const pagado = f.datos.estado_pago === "pagada" ? neto + iva : hechos.reduce((t, a) => t + a.monto, 0);
        alGuardado(codigo, neto + iva - (paraNomina ? 0 : pagado));
        alCerrar();
      },
    ));
  }

  /* Oficina Central no es un contrato: sus egresos viven en otra tabla. Pasar una
     compra allá es crear el egreso con los montos guardados y quitarla del
     contrato, para que no cuente en los dos lados. */
  async function pasarAOficina() {
    if (!compra) return;
    setErrorPaso(null);
    setPasando(true);
    try {
      const nuevoId = await crearConId("egresos_oficina_central", {
        categoria: compra.origen === "reembolso" ? "reembolsos" : "compras",
        fecha: compra.fecha,
        proveedor: (compra.origen === "reembolso" && compra.rendidoPor) || compra.proveedor,
        descripcion: compra.detalle || `Compra ${compra.id}`,
        documento: compra.documento,
        neto: compra.neto,
        iva: compra.iva,
        ...(compra.boletaHonorarios ? { boleta_honorarios: true, retencion: compra.retencion } : {}),
        estado: compra.estadoPago === "pagada" ? "pagado" : "pendiente",
        observaciones: `Pasada desde ${compra.contrato} (${compra.id}).`,
      });
      try {
        await eliminar("compras", compra.id);
      } catch (e) {
        // Sin esto quedaría contada en el contrato y en Oficina Central.
        await eliminar("egresos_oficina_central", nuevoId).catch(() => {});
        throw e;
      }
      alGuardado();
      alCerrar();
    } catch (e) {
      setErrorPaso(mensajeParaPersona(e, "FormularioCompra"));
    } finally {
      setPasando(false);
    }
  }

  async function borrar() {
    setErrorBorrado(null);
    setBorrando(true);
    try {
      // Lo que se le informó a Pagnol se deshace primero: si Pagnol no lo acepta
      // (p. ej. ya se entregaron esas unidades), la compra no se borra.
      const { count } = await supabase.from("pagnol_envios").select("id", { count: "exact", head: true }).eq("compra_id", compra!.id);
      if (count) {
        const enPagnol = await deshacerCompraConPagnol(compra!.id);
        if (!enPagnol.ok) throw new Error(enPagnol.error);
      }
      // Sus líneas se borran con ella (trigger de la 0053).
      await eliminar("compras", compra!.id);
      alGuardado();
      alCerrar();
    } catch (e) {
      setErrorBorrado(mensajeParaPersona(e, "FormularioCompra"));
    } finally {
      setBorrando(false);
    }
  }

  /* La factura de una OC es del ciclo de la orden: sus líneas son las de la
     orden y se registran contra lo recibido. Editarla acá las desordenaría. */
  if (compra?.ordenId) {
    return (
      <Dialogo titulo={`Factura ${compra.documento ?? compra.id}`} abierto alCerrar={alCerrar}
        descripcion="Esta factura viene de una orden de compra.">
        <p className="px-6 py-6 text-sm leading-relaxed text-ink-soft">
          Se registró contra la orden y cubre líneas de ella. Para corregirla, o para registrar una nota de crédito, abre
          la orden en <strong className="text-ink">Órdenes de compra</strong>, más abajo en esta misma pantalla.
        </p>
        <div className="flex justify-end border-t border-mist px-6 py-5">
          <button type="button" onClick={alCerrar}
            className="rounded-full border border-mist-deep px-5 py-2.5 text-sm font-semibold text-ink-soft hover:border-ink hover:text-ink">
            Cerrar
          </button>
        </div>
      </Dialogo>
    );
  }

  return (
    <>
      <Dialogo
        titulo={editando ? "Editar compra" : paraNomina ? "Factura o gasto nuevo" : sugerida ? "Registrar factura" : "Nueva compra"}
        descripcion={
          editando
            ? `${compra.id} · cada cambio queda registrado con tu nombre y la hora.`
            : paraNomina
              ? "Una factura sin orden de compra (aunque todavía no aparezca en el SII) o un gasto al contado: el documento y sus líneas."
              : sugerida
                ? "Una factura del SII sin orden de compra. Elige si queda por pagar o si ya se pagó, y qué día."
                : "Una compra sin orden de compra, al contado: el documento y sus líneas."
        }
        abierto
        alCerrar={alCerrar}
        ancho="max-w-5xl"
      >
        <form onSubmit={onSubmit}>
          <Campos>
            <CampoSeleccion
              etiqueta="Contrato"
              requerido
              opciones={[
                ...opcionesDeContrato(contratos.filter((c) => !esOficina(c.id))),
                ...(alElegirOficina && !editando ? [{ id: CONTRATO_OFICINA, titulo: "Oficina Central (gasto de la empresa)" }] : []),
              ]}
              ayuda={alElegirOficina && !editando ? "Si es un gasto de la empresa y no de un contrato, elige Oficina Central." : undefined}
              valor={f.datos.contrato_id}
              alCambiar={elegirContrato}
            />
            <SelectorAnexo contratoId={f.datos.contrato_id} valor={f.datos.anexo_id} alCambiar={(v) => f.cambiar("anexo_id", v)} />

            {editando && compra.estadoPago !== "anulada" && (
              <Ancho>
                <p className="text-xs leading-relaxed text-ink-soft">
                  ¿Es un gasto de la empresa y no de este contrato?{" "}
                  <button type="button" onClick={() => setPasandoAOficina(true)}
                    className="font-semibold text-cyan-deep hover:underline">
                    Pasar a Oficina Central
                  </button>
                </p>
              </Ancho>
            )}

            <CampoTexto
              etiqueta="N° de documento"
              marcador="123456"
              ayuda="Factura o boleta del proveedor."
              {...f.campo("documento")}
            />

            <CampoFecha
              etiqueta="Fecha del documento"
              requerido
              ayuda="La fecha real de la factura o comprobante."
              {...f.campo("fecha")}
            />

            <CampoMes
              etiqueta="Mes de control"
              requerido
              ayuda="Mes al que se imputa el costo en el Dashboard; puede diferir de la fecha del documento."
              {...f.campo("periodo_control")}
            />

            {paraNomina ? (
              <Ancho>
                <p className="rounded-xl border border-mist-deep bg-mist/30 px-4 py-3 text-xs leading-relaxed text-ink-soft">
                  <span className="font-semibold text-ink">Queda por pagar.</span> Se suma a la nómina desde «Agregar pagos»
                  (si la abriste desde una nómina, se abre sola al guardar). Si ya se pagó por fuera, ingrésalo en Egresos, no acá.
                </p>
              </Ancho>
            ) : (<>
            <CampoSeleccion
              etiqueta="Estado de pago"
              opciones={sugerida ? estadosPago.filter((e) => e.id !== "anulada") : estadosPago}
              ayuda={editando
                ? "Una compra hecha por fuera (ya pagada) se ingresa directo como pagada. Los pagos en partes se corrigen en Pagos."
                : "Ya pagada entera: elige «Pagada» y su día. Pagada en partes: déjala pendiente y anota los pagos abajo."}
              valor={f.datos.estado_pago}
              alCambiar={(v) => {
                f.cambiar("estado_pago", v as EstadoPagoCompra);
                if (v !== "pendiente") setEnPartes(false);
              }}
            />

            {f.datos.estado_pago === "pagada" && (
              <CampoFecha etiqueta="Día en que se pagó" requerido ayuda="El de la transferencia, no el de hoy." {...f.campo("fecha_pago")} />
            )}

            {!editando && f.datos.estado_pago === "pendiente" && (
              <Ancho>
                <PagosHechos activos={enPartes} alActivar={setEnPartes} abonos={abonos} alCambiar={setAbonos} total={neto + iva} />
              </Ancho>
            )}
            </>)}

            <Ancho>
              <div className="flex flex-col gap-2 sm:flex-row sm:items-end">
                <div className="min-w-0 flex-1">
                  <Combo
                    etiqueta="Proveedor"
                    requerido
                    opciones={proveedores
                      .filter((p) => p.estado === "activo" || p.estado === "por_completar")
                      .map((p) => ({
                        id: p.id,
                        titulo: p.razonSocial,
                        nota: [formatearRut(p.rut), ...p.rubros.slice(0, 2)].filter(Boolean).join(" · "),
                      }))}
                    marcador="Escribe para buscar…"
                    ayuda="Son los mismos de Abastecimiento. Si no está, agrégalo acá al lado."
                    valor={f.datos.proveedor_id}
                    alCambiar={elegirProveedor}
                  />
                </div>
                <button
                  type="button"
                  onClick={() => setCreandoProveedor(true)}
                  className="shrink-0 rounded-full border border-mist-deep bg-white px-4 py-2.5 text-sm font-semibold text-ink-soft transition-colors hover:border-ink hover:text-ink"
                >
                  Nuevo proveedor
                </button>
              </div>
            </Ancho>

            {/* Cuando la compra vieja no tiene enlace al maestro, el nombre
                escrito es lo único que hay: se muestra en vez de esconderlo. */}
            {!f.datos.proveedor_id && f.datos.proveedor && (
              <Ancho>
                <CampoTexto
                  etiqueta="Nombre escrito en el documento"
                  ayuda={sugerida ? "Este proveedor no está en el maestro. Agrégalo arriba, o déjalo así y queda con este nombre." : "Esta compra es anterior al maestro. Elige el proveedor arriba para engancharla."}
                  {...f.campo("proveedor")}
                />
              </Ancho>
            )}

            <Ancho>
              <p className="text-xs text-ink-soft">
                Código: <span className="font-mono font-semibold text-ink">{codigo}</span>
                {editando ? " · no se puede cambiar." : " · se arma solo con el contrato y el mes."}
              </p>
            </Ancho>
          </Campos>

          <section className="border-t border-mist px-6 py-6">
            {cargandoLineas ? (
              <p className="py-6 text-center text-sm text-ink-soft">Cargando las líneas…</p>
            ) : (
              <>
                <label className="mb-4 flex items-start gap-3 rounded-xl border border-mist-deep bg-mist/30 px-4 py-3">
                  <input type="checkbox" checked={repartir} onChange={(e) => cambiarReparto(e.target.checked)}
                    className="mt-0.5 h-4 w-4 shrink-0 rounded border-mist-deep accent-cyan" />
                  <span>
                    <span className="block text-sm font-semibold text-ink">Repartir entre contratos</span>
                    <span className="mt-0.5 block text-xs leading-relaxed text-ink-soft">
                      Cada línea va al contrato que elijas, como activo o consumible. La boleta se paga una vez y entera; lo que se reparte es el costo.
                      {repartir && f.datos.anexo_id && " El anexo elegido arriba vale solo para las líneas del contrato del documento."}
                    </span>
                  </span>
                </label>
                <LineasDeGasto
                  lineas={lineas}
                  alCambiar={setLineas}
                  categorias={propias.map(comoOpcion)}
                  afectaIva={afectaIva}
                  reparto={repartir ? {
                    contratos: opcionesDeContrato(contratos.filter((c) => !esOficina(c.id))),
                    delDocumento: f.datos.contrato_id,
                    categoriasDe: (id) => categoriasDeGasto(categorias, id).map(comoOpcion),
                  } : undefined}
                />
              </>
            )}
          </section>

          <Campos>
            <CasillaHonorarios marcada={honorarios} alCambiar={setHonorarios} fecha={f.datos.fecha} />
            {honorarios ? (
              <ResumenHonorarios bruto={neto} fecha={f.datos.fecha} />
            ) : exento ? (
              <div className="rounded-xl bg-mist/50 px-4 py-3 text-sm text-ink-soft">
                <p className="font-semibold text-ink">Sin IVA</p>
                <p className="mt-0.5 text-xs">Gasto exento: el total es igual al neto.</p>
              </div>
            ) : (
              <CampoDinero
                etiqueta="IVA del documento"
                ayuda={
                  ivaTocado && iva !== ivaCalculado
                    ? `Según las categorías serían ${formatearPesos(ivaCalculado)}. Se guarda lo que dice la factura.`
                    : "Se calcula con las categorías. Corrígelo si la factura dice otra cosa."
                }
                valor={iva}
                alCambiar={(v) => {
                  setIvaTocado(true);
                  f.cambiar("iva", v);
                }}
              />
            )}
            {!honorarios && <Ancho>
              <label className="flex items-center gap-2 text-sm text-ink">
                <input
                  type="checkbox"
                  checked={exento}
                  onChange={(e) => setExento(e.target.checked)}
                  className="h-4 w-4 shrink-0 rounded border-mist-deep accent-cyan"
                />
                Exento o boleta (sin IVA)
              </label>
            </Ancho>}
            <div className="flex items-baseline justify-between gap-4 self-end rounded-xl border-2 border-ink bg-white px-4 py-3">
              <span className="font-display text-sm font-semibold uppercase tracking-[0.12em] text-ink">Total</span>
              <span className="font-display text-xl font-semibold tabular-nums text-ink">{formatearPesos(neto + iva)}</span>
            </div>

            {semaforo.map(({ categoria, acumulado }) => (
              <Ancho key={categoria.id}>
                <p
                  className={`rounded-xl px-4 py-3 text-sm leading-relaxed ${
                    acumulado > categoria.presupuestoMensual
                      ? "bg-peligro-suave text-peligro"
                      : acumulado > categoria.presupuestoMensual * 0.85
                        ? "bg-alerta-suave text-alerta"
                        : "bg-mist/50 text-ink-soft"
                  }`}
                >
                  <strong>{categoria.nombre}</strong> tiene {formatearPesos(categoria.presupuestoMensual)} de presupuesto al
                  mes. Con esta compra el mes va en <strong>{formatearPesos(acumulado)}</strong>
                  {acumulado > categoria.presupuestoMensual
                    ? ` — ${formatearPesos(acumulado - categoria.presupuestoMensual)} por sobre el presupuesto.`
                    : ` (${Math.round((acumulado / categoria.presupuestoMensual) * 100)}% del presupuesto).`}
                </p>
              </Ancho>
            ))}

            <CamposDelContrato
              campos={campos}
              contratoId={f.datos.contrato_id}
              seccion="compras"
              datos={propios}
              alCambiar={setPropios}
            />
          </Campos>

          {editando && !cargandoLineas && (
            <div className="px-6 pb-6">
              <IngresoAPagnol
                compraId={compra.id}
                lineas={lineas.map(({ descripcion, cantidad, precio_unitario }) => ({ descripcion, cantidad, precio_unitario }))}
              />
            </div>
          )}

          <Pie
            extra={<SeccionRespaldos respaldos={respaldos} />}
            error={f.error}
            guardando={f.guardando || parecidos.revisando}
            alCancelar={alCerrar}
            textoGuardar={editando ? "Guardar cambios" : "Crear compra"}
            alEliminar={editando ? () => setConfirmando(true) : undefined}
          />
        </form>
      </Dialogo>

      {parecidos.aviso}

      {/* Dar de alta un proveedor sin salir de la compra. El id del nuevo se
          conoce de antemano porque el maestro lo arma con el mismo correlativo,
          así que queda seleccionado apenas se guarda. */}
      {creandoProveedor && (
        <FormularioProveedor
          proveedor={null}
          proveedores={proveedores}
          alCerrar={() => setCreandoProveedor(false)}
          alGuardado={(id) => {
            // El código con que quedó de verdad, no el que se calculó al abrir.
            if (id) f.cambiar("proveedor_id", id);
            alGuardado();
          }}
        />
      )}

      <Confirmacion
        abierto={pasandoAOficina}
        titulo="Pasar a Oficina Central"
        detalle={`${compra?.id ?? ""} — ${compra?.proveedor ?? ""} deja de ser costo de ${compra?.contrato ?? "el contrato"} y queda como egreso de Oficina Central (${formatearPesos(compra?.neto ?? 0)} netos). Se usan los montos ya guardados, sin cambios sin guardar; el detalle por líneas se resume y los respaldos adjuntos no se trasladan.`}
        error={errorPaso}
        procesando={pasando}
        alCancelar={() => setPasandoAOficina(false)}
        alConfirmar={pasarAOficina}
      />

      <Confirmacion
        abierto={confirmando}
        titulo="Eliminar compra"
        detalle={`Se va a eliminar ${compra?.id ?? ""} — ${compra?.proveedor ?? ""}, con sus líneas. El costo del contrato se recalcula sin ella.`}
        error={errorBorrado}
        procesando={borrando}
        alCancelar={() => setConfirmando(false)}
        alConfirmar={borrar}
      />
    </>
  );
}
