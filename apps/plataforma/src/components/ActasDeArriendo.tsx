"use client";

import { useEffect, useRef, useState, type FormEvent } from "react";
import { Chip } from "./ui/Chip";
import { Ancho, CampoFecha, CampoSeleccion, CampoTexto, Campos, Dialogo, Pie } from "./ui/Formulario";
import { PadDeFirma, type PadDeFirmaRef } from "./PadDeFirma";
import { mensajeParaPersona } from "@/lib/errores";
import { formatearFecha } from "@/lib/formato";
import { empresaActual, usePuede } from "@/lib/sesion";
import { hoyLocal } from "@/lib/depreciacion";
import {
  anotarIdentificador, cargarActas, CHEQUEO_BASE, eliminarActa, enlacesDeActa, guardarActa, titulosEstado, titulosFuncionamiento, titulosTipo,
  type Acta, type EstadoFisico, type Funcionamiento, type PuntoChequeo, type TipoActa,
} from "@/lib/actas-arriendo";

/**
 * Arriendos → Actas de entrega y devolución (0149). Pensado para llenarse en
 * terreno desde el teléfono: fotos con la cámara y firma con el dedo. En la
 * devolución se ve al lado cómo se recibió el equipo, para comparar.
 */

type ArriendoBreve = { id: string; descripcion: string; identificador: string | null; proveedor: string };

export function ActasDeArriendo({ arriendo, alCerrar }: { arriendo: ArriendoBreve; alCerrar: () => void }) {
  const puede = usePuede("ordenes.emitir");
  const [actas, setActas] = useState<Acta[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [version, setVersion] = useState(0);
  const [nueva, setNueva] = useState<TipoActa | null>(null);
  const [viendo, setViendo] = useState<Acta | null>(null);

  useEffect(() => {
    let vigente = true;
    cargarActas(arriendo.id)
      .then((a) => { if (vigente) { setActas(a); setError(null); } })
      .catch((e: unknown) => { if (vigente) setError(mensajeParaPersona(e, "actas de arriendo")); });
    return () => { vigente = false; };
  }, [arriendo.id, version]);

  const entrega = actas?.find((a) => a.tipo === "entrega" && a.firmadoEn) ?? null;

  if (nueva) {
    return <FormularioActa arriendo={arriendo} tipo={nueva} entrega={nueva === "devolucion" ? entrega : null}
      alCerrar={() => setNueva(null)} alGuardado={() => { setNueva(null); setVersion((v) => v + 1); }} />;
  }
  if (viendo) return <VerActa acta={viendo} entrega={viendo.tipo === "devolucion" ? entrega : null} alCerrar={() => setViendo(null)} />;

  return (
    <Dialogo abierto alCerrar={alCerrar} titulo={`Actas · ${arriendo.descripcion}`}
      descripcion="Respaldo de en qué estado se recibió y se devolvió el equipo: fotos, revisión y firma de quien recibe. Una vez firmada, el acta no se cambia.">
      <div className="px-6 py-4">
        {error && <p role="alert" className="mb-3 rounded-xl bg-peligro-suave px-4 py-3 text-sm text-peligro">{error}</p>}
        {actas === null ? <p className="py-8 text-center text-sm text-ink-soft">Cargando…</p> : actas.length === 0 ? (
          <p className="py-8 text-center text-sm text-ink-soft">Todavía no hay actas de este equipo.</p>
        ) : (
          <ul className="divide-y divide-mist">
            {actas.map((a) => (
              <li key={a.id} className="flex flex-wrap items-center justify-between gap-3 py-3">
                <div>
                  <span className="block font-semibold text-ink">{titulosTipo[a.tipo]} · {formatearFecha(a.fecha)}</span>
                  <span className="text-xs text-ink-soft">
                    Recibe {a.recibeNombre}{a.estadoFisico ? ` · estado ${titulosEstado[a.estadoFisico].toLowerCase()}` : ""} · {a.fotos.length} {a.fotos.length === 1 ? "foto" : "fotos"}
                  </span>
                </div>
                <span className="flex items-center gap-3">
                  {a.firmadoEn ? <Chip tono="bueno">Firmada</Chip> : <Chip tono="aviso">Sin firmar</Chip>}
                  <button type="button" onClick={() => setViendo(a)} className="text-sm font-semibold text-cyan-deep hover:underline">Ver</button>
                  {puede && !a.firmadoEn && (
                    <button type="button" onClick={() => void eliminarActa(a).then(() => setVersion((v) => v + 1)).catch((e: unknown) => setError(mensajeParaPersona(e, "actas")))}
                      className="text-sm font-semibold text-peligro hover:underline">Borrar</button>
                  )}
                </span>
              </li>
            ))}
          </ul>
        )}
      </div>
      <div className="flex flex-wrap justify-end gap-2 border-t border-mist px-6 py-4">
        {puede && <>
          <button type="button" onClick={() => setNueva("entrega")} className="rounded-full bg-cyan-deep px-4 py-2 text-sm font-semibold text-white hover:bg-cyan-hondo">Acta de entrega</button>
          <button type="button" onClick={() => setNueva("devolucion")} className="rounded-full border border-mist-deep px-4 py-2 text-sm font-semibold text-ink hover:border-ink">Acta de devolución</button>
        </>}
        <button type="button" onClick={alCerrar} className="rounded-full px-4 py-2 text-sm font-semibold text-ink-soft hover:text-ink">Cerrar</button>
      </div>
    </Dialogo>
  );
}

/* ── Llenar el acta ───────────────────────────────────────────────────────── */

function FormularioActa({ arriendo, tipo, entrega, alCerrar, alGuardado }: {
  arriendo: ArriendoBreve;
  tipo: TipoActa;
  entrega: Acta | null;
  alCerrar: () => void;
  alGuardado: () => void;
}) {
  const [fecha, setFecha] = useState(hoyLocal());
  const [lugar, setLugar] = useState("");
  const [chequeo, setChequeo] = useState<PuntoChequeo[]>(CHEQUEO_BASE.map((p) => ({ ...p })));
  const [estadoFisico, setEstadoFisico] = useState<"" | EstadoFisico>("");
  const [funcionamiento, setFuncionamiento] = useState<"" | Funcionamiento>("");
  const [horometro, setHorometro] = useState("");
  const [observaciones, setObservaciones] = useState("");
  const [danos, setDanos] = useState("");
  const [entregaNombre, setEntregaNombre] = useState(tipo === "entrega" ? arriendo.proveedor : "");
  const [recibeNombre, setRecibeNombre] = useState(tipo === "devolucion" ? arriendo.proveedor : "");
  const [recibeRut, setRecibeRut] = useState("");
  // El número del contenedor o la patente se ve al recibirlo: se anota aquí si la ficha no lo tiene.
  const [identificador, setIdentificador] = useState("");
  const [fotos, setFotos] = useState<File[]>([]);
  const [hayFirma, setHayFirma] = useState(false);
  const firma = useRef<PadDeFirmaRef>(null);
  const [guardando, setGuardando] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const marcar = (i: number, cambio: Partial<PuntoChequeo>) => setChequeo((l) => l.map((p, j) => (j === i ? { ...p, ...cambio } : p)));

  async function guardar(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    setError(null);
    if (!recibeNombre.trim()) return setError("Indica quién recibe el equipo.");
    if (!estadoFisico || !funcionamiento) return setError("Indica el estado físico y si funciona.");
    if (fotos.length === 0) return setError("Agrega al menos una foto del equipo.");
    const png = firma.current?.aPng();
    if (!png) return setError("Falta la firma de quien recibe.");
    const rut = recibeRut.replace(/\./g, "").trim().toUpperCase();
    if (rut && !/^\d{7,9}-[0-9K]$/.test(rut)) return setError("El RUT va con guion, p. ej. 12345678-9.");
    setGuardando(true);
    try {
      const empresa = await empresaActual();
      if (!empresa) throw new Error("No se pudo saber tu empresa. Vuelve a ingresar.");
      const blob = await (await fetch(png)).blob();
      if (!arriendo.identificador && identificador.trim()) await anotarIdentificador(arriendo.id, identificador);
      await guardarActa(empresa, {
        arriendoId: arriendo.id, tipo, fecha, lugar, checklist: chequeo, estadoFisico, funcionamiento, horometro,
        observaciones, danos: tipo === "devolucion" ? danos : null, entregaNombre, recibeNombre: recibeNombre.trim(), recibeRut: rut || null,
      }, fotos, blob);
      alGuardado();
    } catch (err) {
      setError(mensajeParaPersona(err, "acta de arriendo"));
    } finally {
      setGuardando(false);
    }
  }

  const boton = (activo: boolean) => `rounded-full px-3 py-1 text-xs font-semibold ${activo ? "bg-ink text-white" : "border border-mist-deep text-ink-soft"}`;

  return (
    <Dialogo abierto alCerrar={alCerrar} titulo={`${titulosTipo[tipo]} · ${arriendo.descripcion}`}
      descripcion={`${arriendo.proveedor}${arriendo.identificador ? ` · ${arriendo.identificador}` : ""}. Se llena en terreno: fotos con la cámara del teléfono y la firma con el dedo. ${tipo === "entrega" ? "Al firmarla, la fecha pasa a ser «Arrendado desde» de la ficha." : "Al firmarla, la fecha pasa a ser «Devuelto el» de la ficha."}`}>
      <form onSubmit={guardar}>
        {entrega && (
          <div className="border-b border-mist bg-mist/30 px-6 py-3 text-sm text-ink">
            <strong>Así se recibió</strong> el {formatearFecha(entrega.fecha)}: estado {entrega.estadoFisico ? titulosEstado[entrega.estadoFisico].toLowerCase() : "—"},{" "}
            {entrega.funcionamiento ? titulosFuncionamiento[entrega.funcionamiento].toLowerCase() : "—"}
            {entrega.horometro ? `, horómetro/km ${entrega.horometro}` : ""}
            {entrega.checklist.some((p) => p.ok === false) && <span className="block text-xs text-ink-soft">Ya venía con: {entrega.checklist.filter((p) => p.ok === false).map((p) => p.titulo + (p.nota ? ` (${p.nota})` : "")).join("; ")}</span>}
          </div>
        )}
        <Campos>
          <CampoFecha etiqueta="Fecha" valor={fecha} alCambiar={setFecha} ayuda={tipo === "entrega" ? "El día en que llegó el equipo." : "El día en que se devolvió."} />
          <CampoTexto etiqueta="Lugar" valor={lugar} alCambiar={setLugar} ayuda="Faena o dirección." />
          <Ancho>
            <span className="mb-2 block text-sm font-semibold text-ink">Revisión</span>
            <ul className="space-y-2">
              {chequeo.map((p, i) => (
                <li key={p.clave} className="rounded-xl border border-mist px-3 py-2">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="text-sm text-ink">{p.titulo}</span>
                    <span className="flex gap-1">
                      <button type="button" onClick={() => marcar(i, { ok: true })} className={boton(p.ok === true)}>Bien</button>
                      <button type="button" onClick={() => marcar(i, { ok: false })} className={boton(p.ok === false)}>Con observación</button>
                    </span>
                  </div>
                  {p.ok === false && (
                    <input value={p.nota} onChange={(e) => marcar(i, { nota: e.target.value })} placeholder="¿Qué se ve?"
                      className="mt-2 w-full rounded-lg border border-mist-deep px-3 py-1.5 text-sm" />
                  )}
                </li>
              ))}
            </ul>
          </Ancho>
          <CampoSeleccion etiqueta="Estado físico" valor={estadoFisico} alCambiar={(v) => setEstadoFisico(v as EstadoFisico)}
            opciones={[{ id: "", titulo: "— Elige —" }, ...Object.entries(titulosEstado).map(([id, titulo]) => ({ id, titulo }))]} />
          <CampoSeleccion etiqueta="Funcionamiento" valor={funcionamiento} alCambiar={(v) => setFuncionamiento(v as Funcionamiento)}
            opciones={[{ id: "", titulo: "— Elige —" }, ...Object.entries(titulosFuncionamiento).map(([id, titulo]) => ({ id, titulo }))]} />
          <CampoTexto etiqueta="Horómetro o kilometraje" valor={horometro} alCambiar={setHorometro} />
          {!arriendo.identificador && (
            <CampoTexto etiqueta="Patente o n.º de serie" valor={identificador} alCambiar={setIdentificador}
              ayuda="La ficha no lo tiene: se guarda en ella. Se puede dejar para después." />
          )}
          <CampoTexto etiqueta="Entrega" valor={entregaNombre} alCambiar={setEntregaNombre} ayuda="Quién entrega el equipo." />
          <Ancho><CampoTexto etiqueta="Observaciones" valor={observaciones} alCambiar={setObservaciones} /></Ancho>
          {tipo === "devolucion" && <Ancho><CampoTexto etiqueta="Daños o diferencias respecto de la entrega" valor={danos} alCambiar={setDanos} /></Ancho>}
          <Ancho>
            <span className="mb-2 block text-sm font-semibold text-ink">Fotos del equipo</span>
            <input type="file" accept="image/*" capture="environment" multiple
              onChange={(e) => { const nuevas = Array.from(e.target.files ?? []); setFotos((f) => [...f, ...nuevas].slice(0, 12)); e.target.value = ""; }}
              className="block text-sm" />
            {fotos.length > 0 && (
              <ul className="mt-2 flex flex-wrap gap-2 text-xs text-ink-soft">
                {fotos.map((f, i) => (
                  <li key={i} className="rounded-full border border-mist px-3 py-1">
                    {f.name || `Foto ${i + 1}`}{" "}
                    <button type="button" aria-label={`Quitar foto ${i + 1}`} onClick={() => setFotos((l) => l.filter((_, j) => j !== i))} className="font-semibold text-peligro">×</button>
                  </li>
                ))}
              </ul>
            )}
            <span className="mt-1 block text-xs text-ink-soft">Hasta 12. Desde el teléfono abre la cámara; se achican antes de subir.</span>
          </Ancho>
          <CampoTexto etiqueta="Recibe" valor={recibeNombre} alCambiar={setRecibeNombre} requerido />
          <CampoTexto etiqueta="RUT de quien recibe" valor={recibeRut} alCambiar={setRecibeRut} />
          <Ancho>
            <span className="mb-2 block text-sm font-semibold text-ink">Firma de quien recibe</span>
            <PadDeFirma ref={firma} alCambiar={setHayFirma} />
            {hayFirma && <button type="button" onClick={() => firma.current?.limpiar()} className="mt-1 text-xs font-semibold text-ink-soft hover:underline">Borrar firma</button>}
          </Ancho>
        </Campos>
        <Pie error={error} guardando={guardando} alCancelar={alCerrar} textoGuardar="Firmar y guardar" />
      </form>
    </Dialogo>
  );
}

/* ── Ver un acta (y compararla con la entrega) ───────────────────────────── */

function VerActa({ acta, entrega, alCerrar }: { acta: Acta; entrega: Acta | null; alCerrar: () => void }) {
  const [enlaces, setEnlaces] = useState<{ fotos: string[]; firma: string | null } | null>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    enlacesDeActa(acta).then(setEnlaces).catch((e: unknown) => setError(mensajeParaPersona(e, "acta")));
  }, [acta]);

  const fila = (titulo: string, ahora: string | null, antes?: string | null) => (
    <tr className="border-b border-mist">
      <th className="py-1.5 pr-3 text-left text-xs font-normal text-ink-soft">{titulo}</th>
      <td className="py-1.5 pr-3 text-sm text-ink">{ahora || "—"}</td>
      {entrega && <td className="py-1.5 text-sm text-ink-soft">{antes || "—"}</td>}
    </tr>
  );

  return (
    <Dialogo abierto alCerrar={alCerrar} ancho="max-w-3xl" titulo={`${titulosTipo[acta.tipo]} · ${formatearFecha(acta.fecha)}`}
      descripcion={acta.firmadoEn ? `Firmada por ${acta.recibeNombre}${acta.recibeRut ? ` (${acta.recibeRut})` : ""}.` : "Quedó sin firmar."}>
      <div className="px-6 py-4">
        {error && <p role="alert" className="mb-3 text-sm text-peligro">{error}</p>}
        <table className="mb-4 w-full">
          {entrega && <thead><tr><th /><th className="pb-1 text-left text-xs text-ink-soft">Devolución</th><th className="pb-1 text-left text-xs text-ink-soft">Entrega ({formatearFecha(entrega.fecha)})</th></tr></thead>}
          <tbody>
            {fila("Lugar", acta.lugar, entrega?.lugar)}
            {fila("Estado físico", acta.estadoFisico && titulosEstado[acta.estadoFisico], entrega?.estadoFisico && titulosEstado[entrega.estadoFisico])}
            {fila("Funcionamiento", acta.funcionamiento && titulosFuncionamiento[acta.funcionamiento], entrega?.funcionamiento && titulosFuncionamiento[entrega.funcionamiento])}
            {fila("Horómetro / km", acta.horometro, entrega?.horometro)}
            {acta.checklist.map((p) => {
              const antes = entrega?.checklist.find((x) => x.clave === p.clave);
              const texto = (x?: PuntoChequeo) => (!x || x.ok === null ? "Sin revisar" : x.ok ? "Bien" : `Con observación${x.nota ? `: ${x.nota}` : ""}`);
              return <tr key={p.clave} className="border-b border-mist"><th className="py-1.5 pr-3 text-left text-xs font-normal text-ink-soft">{p.titulo}</th><td className="py-1.5 pr-3 text-sm text-ink">{texto(p)}</td>{entrega && <td className="py-1.5 text-sm text-ink-soft">{texto(antes)}</td>}</tr>;
            })}
            {fila("Entrega", acta.entregaNombre, entrega?.entregaNombre)}
            {fila("Recibe", acta.recibeNombre, entrega?.recibeNombre)}
            {fila("Observaciones", acta.observaciones, entrega?.observaciones)}
            {acta.tipo === "devolucion" && fila("Daños o diferencias", acta.danos, null)}
          </tbody>
        </table>
        {enlaces === null ? <p className="text-sm text-ink-soft">Cargando fotos…</p> : (
          <>
            <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
              {enlaces.fotos.map((u, i) => (
                <a key={i} href={u} target="_blank" rel="noopener noreferrer">
                  {/* eslint-disable-next-line @next/next/no-img-element -- enlace firmado y temporal de Supabase */}
                  <img src={u} alt={`Foto ${i + 1} del equipo`} className="aspect-square w-full rounded-xl object-cover" />
                </a>
              ))}
            </div>
            {enlaces.firma && (
              <div className="mt-4">
                <span className="block text-xs text-ink-soft">Firma</span>
                {/* eslint-disable-next-line @next/next/no-img-element -- enlace firmado y temporal de Supabase */}
                <img src={enlaces.firma} alt={`Firma de ${acta.recibeNombre}`} className="h-24 rounded-lg border border-mist bg-white p-2" />
              </div>
            )}
          </>
        )}
      </div>
      <div className="flex justify-end gap-2 border-t border-mist px-6 py-4">
        <button type="button" onClick={() => window.print()} className="rounded-full border border-mist-deep px-4 py-2 text-sm font-semibold text-ink hover:border-ink">Imprimir</button>
        <button type="button" onClick={alCerrar} className="rounded-full bg-ink px-5 py-2 text-sm font-semibold text-white">Cerrar</button>
      </div>
    </Dialogo>
  );
}
