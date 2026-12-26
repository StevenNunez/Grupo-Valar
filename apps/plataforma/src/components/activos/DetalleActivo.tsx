"use client";

import { useState } from "react";
import { estadosActivo, gruposActivo, origenesRegistro, propiedades, tituloClase, type ActivoFila } from "@/lib/activos";
import { hoyLocal, porcentajeDepreciado, valorDepreciado, type Tramo } from "@/lib/depreciacion";
import { formatearFecha, formatearNumero, formatearPesos } from "@/lib/formato";
import { Dialogo } from "../ui/Formulario";

/** Todo lo de un activo, en palabras: cuánto vale, dónde está y de dónde salió. Editar va aparte. */
export function DetalleActivo({ activo: a, tramos, lugar, origen, actualizando, aviso, alEditar, alActualizar, alCerrar }: {
  activo: ActivoFila;
  tramos: Tramo[] | null;
  lugar: string;
  origen: string;
  actualizando: boolean;
  aviso: { tono: "ok" | "error"; texto: string } | null;
  /** Nulo si la persona solo puede mirar. */
  alEditar: (() => void) | null;
  /** Nulo si Pagnol no lo conoce. */
  alActualizar: (() => void) | null;
  alCerrar: () => void;
}) {
  const [corte, setCorte] = useState(hoyLocal());
  const deprecia = a.propiedad === "propio" && !a.previo && !!a.valor && !!tramos;
  const pct = deprecia ? porcentajeDepreciado(tramos!, a.fecha, corte) : null;
  const arriendo = a.propiedad === "arrendado";
  const deDonde = a.valorDe === "pagnol" ? "Valor tomado de Pagnol" : a.valorDe === "compra" ? "Valor tomado de la compra" : null;

  return (
    <Dialogo abierto alCerrar={alCerrar} titulo={a.nombre} descripcion={[a.codigo, a.clase && tituloClase(a.clase), a.patente].filter(Boolean).join(" · ")}>
      <div className="px-6 py-5">
        <div className="rounded-xl bg-mist/30 p-4">
          <div className="flex flex-wrap gap-x-10 gap-y-3">
            <Cifra titulo={arriendo ? "Costo del arriendo" : "Costó"} valor={a.valor ? formatearPesos(a.valor) : "Sin valor"} />
            {deprecia && <Cifra titulo={corte === hoyLocal() ? "Vale hoy" : `Vale al ${formatearFecha(corte)}`} valor={formatearPesos(valorDepreciado(a.valor!, tramos!, a.fecha, corte))} nota={`Depreciado ${String(pct).replace(".", ",")} %`} />}
          </div>
          <p className="mt-2 text-xs text-ink-soft">
            {[deDonde, "neto, sin IVA", a.previo && "ya estaba antes de junio de 2026: es solo un dato y no suma", arriendo && "no suma al valor de la empresa"].filter(Boolean).join(" · ")}
          </p>
          {deprecia && (
            <label className="mt-3 flex flex-wrap items-center gap-2 text-xs text-ink-soft">
              Ver el valor a otra fecha
              <input type="date" value={corte} onChange={(e) => setCorte(e.target.value || hoyLocal())} className="rounded-lg border border-mist-deep bg-white px-2 py-1.5 text-sm text-ink" />
            </label>
          )}
        </div>

        <Grupo titulo="Dónde está">
          <Dato titulo="Centro de costo" valor={lugar} />
          <Dato titulo="Lugar físico (Pagnol)" valor={a.ubicacionPagnol} />
          <Dato titulo="Quién lo tiene" valor={a.responsablePagnol} />
        </Grupo>
        <Grupo titulo="De dónde salió">
          <Dato titulo={arriendo ? "Arrendado para" : "Comprado para"} valor={origen} />
          <Dato titulo={arriendo ? "Desde" : "Fecha de compra"} valor={a.fecha ? formatearFecha(a.fecha) : null} />
          <Dato titulo="Cómo llegó" valor={origenesRegistro[a.origenRegistro]} />
          <Dato titulo="Documento" valor={[a.ordenNumero, a.documento && `Doc. ${a.documento}`].filter(Boolean).join(" · ")} />
        </Grupo>
        <Grupo titulo="Qué es">
          <Dato titulo="Propiedad" valor={propiedades.find((p) => p.id === a.propiedad)?.titulo} />
          <Dato titulo="Estado" valor={a.estado === "en_mantencion" && a.estadoOperacion === "fuera_servicio" ? "Fuera de servicio" : estadosActivo[a.estado] ?? a.estado} />
          <Dato titulo="Grupo" valor={a.grupo === "activo" ? "Activo" : gruposActivo.find((g) => g.id === a.grupo)?.titulo} />
          <Dato titulo="Unidades" valor={formatearNumero(a.cantidad)} />
        </Grupo>
        {a.observaciones && <p className="mt-4 whitespace-pre-line text-sm text-ink"><span className="block text-xs text-ink-soft">Observaciones</span>{a.observaciones}</p>}
        {aviso && <p role={aviso.tono === "error" ? "alert" : "status"} className={`mt-4 rounded-xl px-4 py-3 text-sm ${aviso.tono === "error" ? "bg-peligro-suave text-peligro" : "bg-exito-suave text-exito"}`}>{aviso.texto}</p>}
      </div>
      <div className="flex flex-wrap justify-end gap-3 border-t border-mist px-6 py-4">
        {alActualizar && (
          <button type="button" disabled={actualizando} onClick={alActualizar} className="rounded-full border border-mist-deep px-4 py-2 text-sm font-semibold text-ink hover:border-ink disabled:opacity-60">
            {actualizando ? "Actualizando…" : "Actualizar desde Pagnol"}
          </button>
        )}
        {alEditar && <button type="button" onClick={alEditar} className="rounded-full bg-cyan-deep px-5 py-2 text-sm font-semibold text-white hover:bg-cyan-hondo">{a.identificado ? "Editar" : "Identificar"}</button>}
      </div>
    </Dialogo>
  );
}

const Cifra = ({ titulo, valor, nota }: { titulo: string; valor: string; nota?: string }) => (
  <div><p className="text-xs text-ink-soft">{titulo}</p><p className="font-display text-xl font-semibold text-ink">{valor}</p>{nota && <p className="text-xs text-ink-soft">{nota}</p>}</div>
);
const Grupo = ({ titulo, children }: { titulo: string; children: React.ReactNode }) => (
  <section className="mt-5"><h3 className="text-xs font-semibold uppercase tracking-[0.14em] text-ink-soft">{titulo}</h3><dl className="mt-2 grid grid-cols-2 gap-x-6 gap-y-3">{children}</dl></section>
);
/** Lo que no se sabe no ocupa lugar. */
const Dato = ({ titulo, valor }: { titulo: string; valor: string | null | undefined }) =>
  valor ? <div className="min-w-0"><dt className="text-xs text-ink-soft">{titulo}</dt><dd className="break-words text-sm text-ink">{valor}</dd></div> : null;
