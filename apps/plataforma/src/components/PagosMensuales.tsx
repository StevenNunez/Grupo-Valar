"use client";

import { useState, type FormEvent } from "react";
import { CampoDinero, CampoFecha, CampoNumero, CampoSeleccion, CampoTexto, Campos, Dialogo, Pie, useFormulario } from "./ui/Formulario";
import { Chip } from "./ui/Chip";
import { useConsulta } from "@/lib/consulta";
import { cargarContratosBreve, type ContratoBreve } from "@/lib/contratos";
import { cargarAnexos, type Anexo } from "@/lib/anexos";
import { formatearFecha, formatearPesos } from "@/lib/formato";
import { cargarPagosMensuales, eliminarPagoMensual, guardarPagoMensual, type PagoMensual } from "@/lib/pagos-mensuales";
import { supabase } from "@/lib/supabase";
import { mensajeParaPersona } from "@/lib/errores";

/**
 * Pagos → «Pagos mensuales»: los pagos fijos de cada mes (arriendos, internet,
 * correo). No vienen de una OC; la proyección de pagos y el asistente los suman
 * con fecha estimada (0134). Quien programa pagos los edita.
 */

type Datos = {
  pagos: PagoMensual[];
  contratos: ContratoBreve[];
  anexos: Anexo[];
  proveedores: { id: string; nombre: string }[];
};

async function cargar(): Promise<Datos> {
  const [pagos, contratos, anexos, prov] = await Promise.all([
    cargarPagosMensuales(),
    cargarContratosBreve({ conOficina: true }),
    cargarAnexos(),
    supabase.from("proveedores").select("id, razon_social").order("razon_social"),
  ]);
  if (prov.error) throw new Error(prov.error.message);
  return {
    pagos, contratos, anexos,
    proveedores: (prov.data ?? []).map((p) => ({ id: p.id as string, nombre: String(p.razon_social).trim() })),
  };
}

const hoy = () => new Intl.DateTimeFormat("en-CA", { timeZone: "America/Santiago" }).format(new Date());

export function PagosMensuales({ puedeEditar, alCerrar }: { puedeEditar: boolean; alCerrar: () => void }) {
  const { estado, recargar } = useConsulta<Datos>(cargar);
  const [editando, setEditando] = useState<PagoMensual | "nuevo" | null>(null);

  if (editando && estado.estado === "listo") {
    return (
      <Formulario
        datos={estado.datos}
        pago={editando === "nuevo" ? null : editando}
        alCerrar={() => setEditando(null)}
        alGuardado={() => { setEditando(null); recargar(); }}
      />
    );
  }

  const centro = (d: Datos, p: PagoMensual) => {
    const a = p.anexoId ? d.anexos.find((x) => x.id === p.anexoId) : null;
    const c = d.contratos.find((x) => x.id === p.contratoId);
    return a ? (a.nombre?.trim() || a.descripcion) : (c?.nombreCorto || c?.nombre || p.contratoId);
  };

  return (
    <Dialogo abierto alCerrar={alCerrar} ancho="max-w-4xl" titulo="Pagos mensuales"
      descripcion="Pagos fijos que se repiten cada mes y no vienen de una orden de compra. La proyección de pagos y el asistente los suman con fecha estimada.">
      <div className="px-6 py-5">
        {estado.estado === "cargando" && <p className="text-sm text-ink-soft">Cargando…</p>}
        {estado.estado === "error" && <p className="text-sm text-peligro">{estado.mensaje}</p>}
        {estado.estado === "listo" && (
          <>
            {estado.datos.pagos.length === 0 ? (
              <p className="text-sm text-ink-soft">Todavía no hay pagos mensuales.</p>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-sm">
                  <thead>
                    <tr className="border-b border-mist-deep text-left text-xs font-semibold text-ink-soft">
                      <th className="py-2 pr-3">Proveedor y concepto</th>
                      <th className="py-2 pr-3">Centro de costo</th>
                      <th className="py-2 pr-3 text-right">Día</th>
                      <th className="py-2 pr-3 text-right">Monto</th>
                      <th className="py-2 pr-3">Vigencia</th>
                      <th className="py-2" />
                    </tr>
                  </thead>
                  <tbody>
                    {estado.datos.pagos.map((p) => (
                      <tr key={p.id} className={`border-b border-mist ${p.activo ? "" : "opacity-50"}`}>
                        <td className="py-2 pr-3">
                          <p className="font-semibold text-ink">{p.proveedor}</p>
                          <p className="text-xs text-ink-soft">{p.concepto}</p>
                        </td>
                        <td className="py-2 pr-3">{centro(estado.datos, p)}</td>
                        <td className="py-2 pr-3 text-right tabular-nums">{p.diaPago}</td>
                        <td className="py-2 pr-3 text-right tabular-nums">{formatearPesos(p.monto)}</td>
                        <td className="py-2 pr-3 text-xs text-ink-soft">
                          {p.activo ? (
                            <>Desde {formatearFecha(p.desde)}{p.hasta ? ` hasta ${formatearFecha(p.hasta)}` : ""}</>
                          ) : <Chip tono="neutro">Pausado</Chip>}
                        </td>
                        <td className="py-2 text-right">
                          {puedeEditar && (
                            <button type="button" onClick={() => setEditando(p)} className="text-xs font-semibold text-cyan-deep hover:underline">
                              Editar
                            </button>
                          )}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                  <tfoot>
                    <tr className="text-sm font-semibold">
                      <td className="pt-3" colSpan={3}>Total de un mes (vigentes hoy)</td>
                      <td className="pt-3 text-right tabular-nums">
                        {formatearPesos(estado.datos.pagos
                          .filter((p) => p.activo && p.desde <= hoy() && (!p.hasta || p.hasta >= hoy()))
                          .reduce((s, p) => s + p.monto, 0))}
                      </td>
                      <td colSpan={2} />
                    </tr>
                  </tfoot>
                </table>
              </div>
            )}
          </>
        )}
      </div>
      <div className="flex justify-end gap-2 border-t border-mist px-6 py-4">
        <button type="button" onClick={alCerrar} className="rounded-full border border-mist-deep px-5 py-2.5 text-sm font-semibold text-ink hover:border-ink">
          Cerrar
        </button>
        {puedeEditar && estado.estado === "listo" && (
          <button type="button" onClick={() => setEditando("nuevo")} className="rounded-full bg-ink px-5 py-2.5 text-sm font-semibold text-white hover:bg-ink-soft">
            Agregar pago mensual
          </button>
        )}
      </div>
    </Dialogo>
  );
}

function Formulario({ datos, pago, alCerrar, alGuardado }: {
  datos: Datos;
  pago: PagoMensual | null;
  alCerrar: () => void;
  alGuardado: () => void;
}) {
  const f = useFormulario({
    contratoId: pago?.contratoId ?? datos.contratos[0]?.id ?? "",
    anexoId: pago?.anexoId ?? "",
    proveedor: pago?.proveedor ?? "",
    concepto: pago?.concepto ?? "",
    monto: pago?.monto ?? 0,
    diaPago: pago?.diaPago ?? 1,
    desde: pago?.desde ?? hoy(),
    hasta: pago?.hasta ?? "",
    activo: pago?.activo ?? true,
    observaciones: pago?.observaciones ?? "",
  });
  const [borrando, setBorrando] = useState(false);
  const d = f.datos;
  const anexos = datos.anexos.filter((a) => a.contratoId === d.contratoId);

  function guardar(evento: FormEvent<HTMLFormElement>) {
    evento.preventDefault();
    if (!d.proveedor.trim()) return f.marcarCampo("proveedor", "¿A quién se le paga?");
    if (!d.concepto.trim()) return f.marcarCampo("concepto", "Di qué se paga (arriendo, internet…).");
    if (!(d.monto > 0)) return f.marcarCampo("monto", "El monto tiene que ser mayor que cero.");
    if (!Number.isInteger(d.diaPago) || d.diaPago < 1 || d.diaPago > 31) return f.marcarCampo("diaPago", "Un día entre 1 y 31.");
    if (!d.desde) return f.marcarCampo("desde", "¿Desde cuándo?");
    if (d.hasta && d.hasta < d.desde) return f.marcarCampo("hasta", "No puede terminar antes de empezar.");
    // Si el nombre calza con una ficha de proveedor, queda enlazado a ella.
    const ficha = datos.proveedores.find((p) => p.nombre.toLowerCase() === d.proveedor.trim().toLowerCase());
    void f.enviar(
      () => guardarPagoMensual({
        id: pago?.id, contratoId: d.contratoId, anexoId: anexos.some((a) => a.id === d.anexoId) ? d.anexoId : null,
        proveedorId: ficha?.id ?? null, proveedor: d.proveedor, concepto: d.concepto, monto: d.monto, diaPago: d.diaPago,
        desde: d.desde, hasta: d.hasta || null, activo: d.activo, observaciones: d.observaciones,
      }),
      alGuardado,
    );
  }

  async function borrar() {
    if (!pago) return;
    setBorrando(true);
    try {
      await eliminarPagoMensual(pago.id);
      alGuardado();
    } catch (e) {
      f.setError(mensajeParaPersona(e, "borrar pago mensual"));
      setBorrando(false);
    }
  }

  return (
    <Dialogo abierto alCerrar={alCerrar} titulo={pago ? "Editar pago mensual" : "Nuevo pago mensual"}
      descripcion="Se suma a la proyección de pagos cada mes, en el día indicado, desde hoy en adelante.">
      <form onSubmit={guardar}>
        <Campos>
          <CampoTexto etiqueta="Proveedor" requerido {...f.campo("proveedor")} sugerencias={datos.proveedores.map((p) => p.nombre)}
            ayuda="Si es una ficha de proveedor, elígela de la lista; si no, escribe el nombre." />
          <CampoTexto etiqueta="Concepto" requerido {...f.campo("concepto")} marcador="Arriendo de la oficina, internet…" />
          <CampoSeleccion etiqueta="Contrato o centro de costo" requerido {...f.campo("contratoId")}
            opciones={datos.contratos.map((c) => ({ id: c.id, titulo: c.nombreCorto || c.nombre }))} />
          {anexos.length > 0 && (
            <CampoSeleccion etiqueta="Anexo" {...f.campo("anexoId")}
              opciones={[{ id: "", titulo: "Sin anexo (el contrato)" }, ...anexos.map((a) => ({ id: a.id, titulo: a.nombre?.trim() || a.descripcion }))]}
              ayuda="Por ejemplo Carpas, que es un anexo de Misceláneos." />
          )}
          <CampoDinero etiqueta="Monto con IVA" requerido {...f.campo("monto")} ayuda="Lo que sale de la cuenta cada mes." />
          <CampoNumero etiqueta="Día de pago" requerido min={1} max={31} {...f.campo("diaPago")}
            ayuda="Si el mes es más corto, cae el último día." />
          <CampoFecha etiqueta="Desde" requerido {...f.campo("desde")} />
          <CampoFecha etiqueta="Hasta" {...f.campo("hasta")} ayuda="Déjalo vacío si no tiene término. Sirve también para un pago extra de un solo mes." />
          <CampoTexto etiqueta="Observaciones" {...f.campo("observaciones")} />
        </Campos>
        <label className="mx-6 mb-2 flex items-center gap-2 text-sm font-semibold text-ink">
          <input type="checkbox" checked={d.activo} onChange={(e) => f.cambiar("activo", e.target.checked)} />
          Vigente (si lo desmarcas, deja de sumarse sin borrarlo)
        </label>
        <Pie error={f.error} guardando={f.guardando || borrando} alCancelar={alCerrar} alEliminar={pago ? borrar : undefined} />
      </form>
    </Dialogo>
  );
}
