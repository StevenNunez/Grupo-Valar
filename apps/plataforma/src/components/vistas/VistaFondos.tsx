"use client";

import { useState, type FormEvent } from "react";
import { Chip, type Tono } from "../ui/Chip";
import { Boton } from "../ui/Boton";
import { CampoDinero, CampoFecha, CampoNumero, CampoSeleccion, CampoTexto, Campos, Confirmacion, Dialogo, Pie, useFormulario } from "../ui/Formulario";
import { Contenido, Encabezado } from "../ui/Vista";
import { DetalleCajaChica } from "../DetalleCajaChica";
import { FormularioRendicion } from "../formularios/FormularioRendicion";
import { useConsulta } from "@/lib/consulta";
import { mensajeParaPersona } from "@/lib/errores";
import { formatearFecha, formatearPesos } from "@/lib/formato";
import { formatearRut } from "@/lib/abastecimiento";
import { cargarContratosBreve, esOficina, type ContratoBreve } from "@/lib/contratos";
import { usePuede } from "@/lib/sesion";
import { enChile, limpiarTexto, partirRutBch, rutValido } from "@/lib/nomina-bch";
import {
  cargarFondos,
  cerrarFondo,
  crearFondo,
  eliminarFondo,
  marcarFondoEntregado,
  type EstadoFondo,
  type FondoPorRendir,
} from "@/lib/nominas";
import { cargarCategorias } from "@/lib/categorias";
import { cargarCatalogoOficina } from "@/lib/oficina-central";
import { cargarRendiciones, crearReembolso, eliminarRendicion, rendicionEnCurso, type Rendicion } from "@/lib/rendiciones";

/**
 * Pagos → Cajas chicas y rendiciones (0137, 0159), por persona.
 *
 * - CAJA CHICA: plata entregada por adelantado. No es gasto.
 * - RENDICIÓN: los documentos de la persona; cada uno es gasto en su centro de
 *   costo (un contrato u Oficina Central), en el mes de su fecha.
 * - REEMBOLSO: lo que se le paga cuando rindió más de lo que tenía, o pagó de
 *   su bolsillo. Es solo un pago y va en una nómina.
 *
 * Cada caja chica se despliega con todos sus documentos rendidos y su saldo; sus
 * rendiciones no van como filas sueltas. «Rendir» sigue la que está en curso.
 */

type Datos = { fondos: FondoPorRendir[]; rendiciones: Rendicion[]; contratos: ContratoBreve[]; categorias: Map<string, string> };

async function cargar(): Promise<Datos> {
  const [fondos, rendiciones, contratos, deContratos, oficina] = await Promise.all([
    cargarFondos(), cargarRendiciones(), cargarContratosBreve({ conOficina: true }), cargarCategorias(), cargarCatalogoOficina(),
  ]);
  const categorias = new Map<string, string>([
    ...deContratos.map((c) => [c.id, c.nombre] as const),
    ...oficina.categorias.map((c) => [c.id, c.titulo] as const),
  ]);
  return { fondos, rendiciones, contratos, categorias };
}

const estados: Record<EstadoFondo, { titulo: string; tono: Tono }> = {
  por_entregar: { titulo: "Por entregar", tono: "neutro" },
  entregado: { titulo: "Entregado · sin rendir", tono: "aviso" },
  rendido_en_parte: { titulo: "Rendido en parte", tono: "info" },
  rendido: { titulo: "Rendido", tono: "bueno" },
  cerrado: { titulo: "Cerrado", tono: "neutro" },
};

type Rindiendo = { rendicion: Rendicion | null; seguir?: boolean; inicial?: { personaRut: string; personaNombre: string; fondoId?: string | null } };

export function VistaFondos() {
  const { estado, recargar } = useConsulta<Datos>(cargar);
  const puedeProgramar = usePuede("pagos.programar");
  const [creando, setCreando] = useState(false);
  /* «Reponer»: el formulario de siempre, prellenado con el fondo que se agota (0152). */
  const [reponiendo, setReponiendo] = useState<FondoPorRendir | null>(null);
  const [rindiendo, setRindiendo] = useState<Rindiendo | null>(null);
  /* Las cajas chicas desplegadas. Vive acá para que sigan abiertas al recargar los datos. */
  const [abiertas, setAbiertas] = useState<ReadonlySet<string>>(new Set());
  const alternar = (id: string) => setAbiertas((s) => {
    const n = new Set(s);
    if (!n.delete(id)) n.add(id);
    return n;
  });

  return (
    <>
      <Encabezado
        titulo="Cajas chicas y rendiciones"
        descripcion="La caja chica es plata entregada: no es gasto. El gasto son los documentos que la persona rinde, cada uno en su centro de costo y en el mes de su fecha. Si rinde más de lo que tenía (o pagó de su bolsillo), se le reembolsa en una nómina."
        acciones={puedeProgramar && estado.estado === "listo" && (
          <div className="flex flex-wrap gap-2">
            <Boton variante="secundario" onClick={() => setCreando(true)}>Nueva caja chica</Boton>
            <Boton onClick={() => setRindiendo({ rendicion: null })}>Nueva rendición</Boton>
          </div>
        )}
      />
      <Contenido consulta={estado}>
        {(datos) => (
          <>
            <Lista datos={datos} recargar={recargar} alReponer={setReponiendo} alRendir={setRindiendo} abiertas={abiertas} alAlternar={alternar} />
            {(creando || reponiendo) && (
              <FormularioFondo contratos={datos.contratos.filter((c) => !esOficina(c.id))} fondos={datos.fondos} repone={reponiendo}
                alCerrar={() => { setCreando(false); setReponiendo(null); }}
                alGuardado={() => { setCreando(false); setReponiendo(null); recargar(); }} />
            )}
            {rindiendo && (
              <FormularioRendicion rendicion={rindiendo.rendicion} seguir={rindiendo.seguir} inicial={rindiendo.inicial}
                alCerrar={() => setRindiendo(null)}
                alGuardado={() => {
                  // Al volver, la caja chica queda desplegada con lo recién ingresado.
                  const caja = rindiendo.rendicion?.fondoId ?? rindiendo.inicial?.fondoId;
                  if (caja) setAbiertas((s) => new Set(s).add(caja));
                  setRindiendo(null);
                  recargar();
                }} />
            )}
          </>
        )}
      </Contenido>
    </>
  );
}

type Persona = {
  rut: string;
  nombre: string;
  fondos: FondoPorRendir[];
  rendiciones: Rendicion[];
  porRendir: number;
  porReembolsar: number;
  ultimo: string;
};

function agrupar(datos: Datos): Persona[] {
  const m = new Map<string, Persona>();
  const de = (rut: string, nombre: string) => {
    let p = m.get(rut);
    if (!p) m.set(rut, (p = { rut, nombre, fondos: [], rendiciones: [], porRendir: 0, porReembolsar: 0, ultimo: "" }));
    return p;
  };
  for (const f of datos.fondos) {
    const p = de(f.personaRut, f.personaNombre);
    p.fondos.push(f);
    const cuando = f.entregadoEn ?? f.cerradoEn ?? "9999";
    if (cuando > p.ultimo) p.ultimo = cuando;
    if (f.tipo === "caja_chica" && f.entregadoEn && !f.cerradoEn) {
      if (f.saldo > 0) p.porRendir += f.saldo;
      else p.porReembolsar += -f.saldo;
    }
    if (f.tipo === "reembolso" && !f.entregadoEn) p.porReembolsar += f.monto;
  }
  for (const r of datos.rendiciones) {
    const p = de(r.personaRut, r.personaNombre);
    p.rendiciones.push(r);
    if (r.fecha > p.ultimo) p.ultimo = r.fecha;
    p.porReembolsar += r.porReembolsar;
  }
  return [...m.values()].sort((a, b) => b.ultimo.localeCompare(a.ultimo) || a.nombre.localeCompare(b.nombre, "es"));
}

function Lista({ datos, recargar, alReponer, alRendir, abiertas, alAlternar }: {
  datos: Datos;
  recargar: () => void;
  alReponer: (f: FondoPorRendir) => void;
  alRendir: (r: Rindiendo) => void;
  abiertas: ReadonlySet<string>;
  alAlternar: (id: string) => void;
}) {
  const puedeProgramar = usePuede("pagos.programar");
  const puedeMarcar = usePuede("pagos.marcar");
  const [cerrando, setCerrando] = useState<FondoPorRendir | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [eliminando, setEliminando] = useState<Rendicion | null>(null);
  const [borrando, setBorrando] = useState(false);
  const [errorBorrado, setErrorBorrado] = useState<string | null>(null);
  const contrato = (id: string) => {
    if (esOficina(id)) return "Oficina Central";
    const c = datos.contratos.find((x) => x.id === id);
    return c?.nombreCorto || c?.nombre || id;
  };

  async function hacer(accion: () => Promise<unknown>) {
    setError(null);
    try {
      await accion();
      recargar();
    } catch (e) {
      setError(mensajeParaPersona(e, "caja chica o rendición"));
    }
  }

  if (datos.fondos.length === 0 && datos.rendiciones.length === 0) {
    return (
      <p className="rounded-2xl border border-mist-deep bg-white px-6 py-14 text-center text-sm text-ink-soft">
        No hay cajas chicas ni rendiciones. Una caja chica se crea con «Nueva caja chica» y se entrega en una nómina; lo que alguien pagó de su bolsillo se registra con «Nueva rendición».
      </p>
    );
  }

  const agotandose = datos.fondos.filter((f) => f.porAgotarse);
  const personas = agrupar(datos);
  const cajas = new Set(datos.fondos.filter((f) => f.tipo === "caja_chica").map((f) => f.id));

  /* Reembolsar lo que una caja chica rindió de más: va enlazado a su última rendición. */
  function reembolsarCaja(f: FondoPorRendir) {
    const ultima = datos.rendiciones.filter((r) => r.fondoId === f.id).sort((a, b) => b.fecha.localeCompare(a.fecha) || b.id.localeCompare(a.id))[0];
    if (!ultima) return;
    void hacer(() => crearReembolso({ rendicionId: ultima.id, personaRut: f.personaRut, personaNombre: f.personaNombre, contratoId: f.contratoId, monto: -f.saldo }));
  }

  async function borrarRendicion(r: Rendicion) {
    // Un reembolso que todavía no se paga ni está en una nómina se va con ella.
    const pendientes = datos.fondos.filter((f) => f.tipo === "reembolso" && f.rendicionId === r.id);
    if (pendientes.some((f) => f.entregadoEn)) throw new Error("Esta rendición ya tiene su reembolso pagado: no se puede eliminar.");
    for (const f of pendientes) await eliminarFondo(f.id);
    await eliminarRendicion(r.id);
  }

  async function confirmarBorrado() {
    if (!eliminando) return;
    setErrorBorrado(null);
    setBorrando(true);
    try {
      await borrarRendicion(eliminando);
      setEliminando(null);
      recargar();
    } catch (e) {
      setErrorBorrado(mensajeParaPersona(e, "eliminar rendición"));
    } finally {
      setBorrando(false);
    }
  }
  const pedirBorrado = (r: Rendicion) => { setErrorBorrado(null); setEliminando(r); };

  return (
    <>
      {error && <p role="alert" className="mb-4 rounded-xl bg-peligro-suave px-4 py-3 text-sm font-medium text-peligro">{error}</p>}
      {agotandose.length > 0 && (
        <p role="status" className="mb-4 rounded-xl border border-alerta-borde bg-alerta-suave px-4 py-3 text-sm text-ink">
          <strong>{agotandose.length === 1 ? "Una caja chica se está agotando" : `${agotandose.length} cajas chicas se están agotando`}:</strong>{" "}
          {agotandose.map((f) => `${f.concepto} de ${f.personaNombre} (queda ${formatearPesos(Math.max(f.saldo, 0))})`).join(" · ")}.
          {" "}Repónla con «Reponer»: crea la caja chica nueva para agregarla a una nómina.
        </p>
      )}
      <div className="space-y-5">
        {personas.map((p) => (
          <section key={p.rut} className="rounded-2xl border border-mist-deep bg-white">
            <header className="flex flex-wrap items-center gap-x-6 gap-y-2 border-b border-mist px-5 py-4">
              <div className="min-w-0 flex-1">
                <h3 className="font-display text-lg font-semibold text-ink">{p.nombre}</h3>
                <p className="text-xs text-ink-soft">{formatearRut(p.rut)}</p>
              </div>
              <div className="text-right text-sm">
                <p className="text-xs text-ink-soft">Por rendir</p>
                <p className="font-semibold tabular-nums text-ink">{formatearPesos(p.porRendir)}</p>
              </div>
              <div className="text-right text-sm">
                <p className="text-xs text-ink-soft">Por reembolsarle</p>
                <p className={`font-semibold tabular-nums ${p.porReembolsar > 0 ? "text-peligro" : "text-ink"}`}>{formatearPesos(p.porReembolsar)}</p>
              </div>
              {puedeProgramar && (
                <Boton tamano="chico" variante="secundario"
                  onClick={() => alRendir({ rendicion: null, inicial: { personaRut: p.rut, personaNombre: p.nombre } })}>
                  Nueva rendición
                </Boton>
              )}
            </header>

            <ul className="divide-y divide-mist">
              {p.fondos.map((f) => (
                <li key={f.id}>
                <div className="flex flex-wrap items-center gap-4 px-5 py-3.5">
                  <div className="min-w-0 flex-1">
                    <p className="font-semibold text-ink">
                      {f.tipo === "reembolso" ? "Reembolso" : f.entregadoEn ? (
                        <button type="button" onClick={() => alAlternar(f.id)} aria-expanded={abiertas.has(f.id)}
                          className="inline-flex items-center gap-1.5 text-left hover:underline underline-offset-2">
                          <span aria-hidden className={`text-lg leading-none text-ink-soft transition-transform ${abiertas.has(f.id) ? "rotate-90" : ""}`}>›</span>
                          {f.concepto}
                        </button>
                      ) : f.concepto}
                      <span className="ml-2 text-xs font-normal text-ink-soft">{f.id}</span>
                    </p>
                    <p className="text-xs text-ink-soft">
                      {f.tipo === "reembolso"
                        ? `Paga la rendición ${f.rendicionId}${f.entregadoEn ? ` · pagado el ${formatearFecha(f.entregadoEn)}` : " · por pagar: agrégalo a una nómina"}`
                        : [
                            contrato(f.contratoId),
                            f.entregadoEn ? `entregada el ${formatearFecha(f.entregadoEn)}` : null,
                            f.desdeFondo ? `sale de ${f.desdeFondo}` : null,
                            f.rendido ? `rendido ${formatearPesos(f.rendido)}` : null,
                            f.reembolsado ? `reembolsado ${formatearPesos(f.reembolsado)}` : null,
                            f.cerradoEn ? `cerrada el ${formatearFecha(f.cerradoEn)}${f.notaCierre ? `: ${f.notaCierre}` : ""}` : null,
                            f.reponeA ? `repone ${f.reponeA}` : null,
                            f.repuestoPor ? `repuesta con ${f.repuestoPor}` : null,
                          ].filter(Boolean).join(" · ")}
                    </p>
                  </div>
                  <div className="text-right">
                    <p className="font-semibold tabular-nums text-ink">{formatearPesos(f.monto)}</p>
                    {f.tipo === "caja_chica" && f.entregadoEn && !f.cerradoEn && (
                      <p className={`text-xs tabular-nums ${f.saldo < 0 ? "font-semibold text-peligro" : "text-ink-soft"}`}>
                        {f.saldo > 0 ? `Falta rendir ${formatearPesos(f.saldo)}` : f.saldo < 0 ? `Reembolsar ${formatearPesos(-f.saldo)}` : "Rendida completa"}
                      </p>
                    )}
                  </div>
                  {f.tipo === "reembolso"
                    ? <Chip tono={f.entregadoEn ? "bueno" : "aviso"}>{f.entregadoEn ? "Pagado" : "Por pagar"}</Chip>
                    : f.porAgotarse
                      ? <Chip tono="critico">{f.saldo <= 0 ? "Agotada" : `Queda ${Math.round((f.saldo / f.monto) * 100)} %`}</Chip>
                      : <Chip tono={estados[f.estado].tono}>{estados[f.estado].titulo}</Chip>}
                  <div className="flex flex-wrap gap-2">
                    {f.estado === "por_entregar" && f.tipo === "caja_chica" && puedeMarcar && (
                      <Boton tamano="chico" variante="secundario" onClick={() => void hacer(() => marcarFondoEntregado(f.id, enChile().hoy))}>
                        Entregada en efectivo
                      </Boton>
                    )}
                    {f.estado === "por_entregar" && puedeProgramar && (
                      <Boton tamano="chico" variante="secundario" onClick={() => void hacer(() => eliminarFondo(f.id))}>Eliminar</Boton>
                    )}
                    {f.tipo === "caja_chica" && f.entregadoEn && !f.cerradoEn && puedeProgramar && (
                      <>
                        {f.saldo < 0 && datos.rendiciones.some((r) => r.fondoId === f.id) && (
                          <Boton tamano="chico" onClick={() => reembolsarCaja(f)}>Reembolsar {formatearPesos(-f.saldo)}</Boton>
                        )}
                        {f.porAgotarse && <Boton tamano="chico" onClick={() => alReponer(f)}>Reponer</Boton>}
                        <Boton tamano="chico" variante={f.porAgotarse || f.saldo < 0 ? "secundario" : "primario"}
                          onClick={() => alRendir({ rendicion: rendicionEnCurso(datos.rendiciones, f.id), seguir: true, inicial: { personaRut: f.personaRut, personaNombre: f.personaNombre, fondoId: f.id } })}>
                          Rendir
                        </Boton>
                        <Boton tamano="chico" variante="secundario" onClick={() => setCerrando(f)}>Cerrar</Boton>
                      </>
                    )}
                    {f.tipo === "caja_chica" && f.entregadoEn && (
                      <Boton tamano="chico" variante="secundario" onClick={() => alAlternar(f.id)} aria-expanded={abiertas.has(f.id)}>
                        {abiertas.has(f.id) ? "Ocultar detalle" : "Ver detalle"}
                      </Boton>
                    )}
                  </div>
                </div>
                {f.tipo === "caja_chica" && abiertas.has(f.id) && (
                  <DetalleCajaChica fondo={f} rendiciones={datos.rendiciones.filter((r) => r.fondoId === f.id)}
                    entregadasDesde={datos.fondos.filter((h) => h.desdeFondo === f.id)}
                    nombreCentro={contrato} categorias={datos.categorias} puedeEditar={puedeProgramar}
                    alAbrir={(r) => alRendir({ rendicion: r })} alEliminar={pedirBorrado} />
                )}
                </li>
              ))}
              {/* Las de una caja chica van en su detalle; acá, solo lo que pagó de su bolsillo. */}
              {p.rendiciones.filter((r) => !r.fondoId || !cajas.has(r.fondoId)).map((r) => (
                <li key={r.id} className="flex flex-wrap items-center gap-4 bg-mist/20 px-5 py-3.5">
                  <div className="min-w-0 flex-1">
                    <p className="font-semibold text-ink">
                      Rendición {r.id}
                      <span className="ml-2 text-xs font-normal text-ink-soft">{formatearFecha(r.fecha)}</span>
                    </p>
                    <p className="text-xs text-ink-soft">
                      {[
                        `${r.documentos.length} documento${r.documentos.length === 1 ? "" : "s"}`,
                        r.fondoId ? `contra ${r.fondoId}` : "pagó de su bolsillo",
                        r.enContratos ? `contratos ${formatearPesos(r.enContratos)}` : null,
                        r.enOficina ? `Oficina Central ${formatearPesos(r.enOficina)}` : null,
                        r.observaciones,
                      ].filter(Boolean).join(" · ")}
                    </p>
                  </div>
                  <div className="text-right">
                    <p className="font-semibold tabular-nums text-ink">{formatearPesos(r.total)}</p>
                    {r.porReembolsar > 0 && <p className="text-xs font-semibold tabular-nums text-peligro">Reembolsar {formatearPesos(r.porReembolsar)}</p>}
                  </div>
                  <div className="flex flex-wrap gap-2">
                    {puedeProgramar && r.porReembolsar > 0 && !r.fondoId && (
                      <Boton tamano="chico" onClick={() => void hacer(() => crearReembolso({
                        rendicionId: r.id, personaRut: r.personaRut, personaNombre: r.personaNombre,
                        contratoId: r.documentos.find((x) => x.centro && !esOficina(x.centro))?.centro ?? "OFICINA", monto: r.porReembolsar,
                      }))}>Reembolsar</Boton>
                    )}
                    <Boton tamano="chico" variante="secundario" onClick={() => alRendir({ rendicion: r })}>{puedeProgramar ? "Abrir" : "Ver"}</Boton>
                    {puedeProgramar && r.reembolsoEntregado === 0 && (
                      <Boton tamano="chico" variante="secundario" onClick={() => pedirBorrado(r)}>Eliminar</Boton>
                    )}
                  </div>
                </li>
              ))}
            </ul>
          </section>
        ))}
      </div>
      <Confirmacion abierto={!!eliminando} titulo={`Eliminar la rendición ${eliminando?.id ?? ""}`}
        detalle={eliminando
          ? `Se borran sus ${eliminando.documentos.length} documentos por ${formatearPesos(eliminando.total)} y los gastos que dejaron en cada centro de costo. Para quitar solo uno, ábrela y usa la × de su fila.`
          : ""}
        error={errorBorrado} procesando={borrando} alCancelar={() => setEliminando(null)} alConfirmar={() => void confirmarBorrado()} />
      {cerrando && (
        <DialogoCerrar fondo={cerrando} alCerrar={() => setCerrando(null)}
          alConfirmar={(nota) => hacer(() => cerrarFondo(cerrando.id, enChile().hoy, nota)).then(() => setCerrando(null))} />
      )}
    </>
  );
}

function DialogoCerrar({ fondo, alCerrar, alConfirmar }: { fondo: FondoPorRendir; alCerrar: () => void; alConfirmar: (nota: string) => Promise<void> }) {
  const sugerida =
    fondo.saldo > 0 ? `Devolvió ${formatearPesos(fondo.saldo)}` : fondo.saldo < 0 ? `Se le reembolsan ${formatearPesos(-fondo.saldo)}` : "Rendida completa";
  const [nota, setNota] = useState(sugerida);
  const [trabajando, setTrabajando] = useState(false);
  return (
    <Dialogo abierto alCerrar={alCerrar} ancho="max-w-md" titulo="Cerrar la caja chica"
      descripcion={`Entregado ${formatearPesos(fondo.monto)}${fondo.reembolsado ? ` más ${formatearPesos(fondo.reembolsado)} reembolsados` : ""}, rendido ${formatearPesos(fondo.rendido)}. Anota qué pasó con la diferencia.`}>
      <div className="px-6 py-5">
        {fondo.saldo < 0 && (
          <p className="mb-3 rounded-lg bg-alerta-suave px-3 py-2 text-xs text-ink">
            Rindió más de lo entregado: usa «Reembolsar» para pagarle la diferencia en una nómina antes de cerrarla.
          </p>
        )}
        <label className="flex flex-col gap-1 text-sm">
          <span className="text-xs font-semibold text-ink-soft">Nota</span>
          <input value={nota} onChange={(e) => setNota(e.target.value)} className="rounded-xl border border-mist-deep px-3 py-2" />
        </label>
      </div>
      <div className="flex justify-end gap-2 border-t border-mist px-6 py-4">
        <Boton variante="secundario" onClick={alCerrar} disabled={trabajando}>Cancelar</Boton>
        <Boton cargando={trabajando}
          onClick={async () => { setTrabajando(true); try { await alConfirmar(nota); } finally { setTrabajando(false); } }}>
          Cerrar caja chica
        </Boton>
      </div>
    </Dialogo>
  );
}

const DEL_BANCO = "__banco";

function FormularioFondo({ contratos, fondos, repone, alCerrar, alGuardado }: {
  contratos: ContratoBreve[];
  fondos: FondoPorRendir[];
  /** Al reponer: el fondo que se agota; el nuevo parte con sus datos. */
  repone?: FondoPorRendir | null;
  alCerrar: () => void;
  alGuardado: () => void;
}) {
  const f = useFormulario({
    contratoId: repone?.contratoId ?? contratos[0]?.id ?? "",
    personaRut: repone ? formatearRut(repone.personaRut) : "",
    personaNombre: repone?.personaNombre ?? "",
    concepto: repone?.concepto ?? "Caja chica",
    monto: repone?.monto ?? 0,
    avisoPct: repone?.avisoPct ?? 15,
    desde: DEL_BANCO,
    fechaEntrega: enChile().hoy,
  });
  const d = f.datos;
  /* Una caja chica puede salir de otra (Esteban le pasó plata a Melina): no pasa por el banco. */
  const origenes = fondos.filter((x) => x.tipo === "caja_chica" && x.entregadoEn && !x.cerradoEn);

  function guardar(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (!rutValido(d.personaRut)) return f.marcarCampo("personaRut", "El RUT no es válido.");
    if (!limpiarTexto(d.personaNombre)) return f.marcarCampo("personaNombre", "¿A quién se le entrega?");
    if (!(d.monto > 0) || !Number.isInteger(d.monto)) return f.marcarCampo("monto", "Un monto en pesos, sin decimales.");
    if (!(d.avisoPct >= 0 && d.avisoPct <= 90)) return f.marcarCampo("avisoPct", "Entre 0 y 90 %.");
    const { numero, dv } = partirRutBch(d.personaRut);
    void f.enviar(async () => {
      await crearFondo({
        contratoId: d.contratoId,
        personaRut: `${numero}-${dv}`,
        personaNombre: limpiarTexto(d.personaNombre),
        concepto: limpiarTexto(d.concepto) || "Caja chica",
        monto: d.monto,
        avisoPct: Math.round(d.avisoPct),
        reponeA: repone?.id ?? null,
        desdeFondo: d.desde !== DEL_BANCO ? { id: d.desde, fecha: d.fechaEntrega } : null,
      });
    }, alGuardado);
  }

  return (
    <Dialogo abierto alCerrar={alCerrar} titulo={repone ? `Reponer ${repone.concepto.toLowerCase()} de ${repone.personaNombre}` : "Nueva caja chica"}
      descripcion={repone
        ? `Una caja chica nueva que repone ${repone.id} (le queda ${formatearPesos(Math.max(repone.saldo, 0))}). Al crearla, ${repone.id} deja de avisar; ciérrala cuando la persona rinda lo que le queda. Después agrégala a una nómina.`
        : "Después agrégala a una nómina para transferirla. La persona necesita su cuenta bancaria confirmada (sin proveedor). Si la plata salió de la caja chica de otra persona, elígela abajo: no pasa por el banco."}>
      <form onSubmit={guardar}>
        <Campos>
          <CampoSeleccion etiqueta="Contrato" requerido {...f.campo("contratoId")}
            opciones={contratos.map((c) => ({ id: c.id, titulo: c.nombreCorto || c.nombre }))}
            ayuda="Solo de referencia: el gasto queda donde diga cada documento al rendir." />
          <CampoTexto etiqueta="RUT de la persona" requerido {...f.campo("personaRut")} marcador="12.345.678-9" />
          <CampoTexto etiqueta="Nombre" requerido {...f.campo("personaNombre")} />
          <CampoTexto etiqueta="Concepto" requerido {...f.campo("concepto")} />
          <CampoDinero etiqueta="Monto" requerido {...f.campo("monto")} />
          <CampoNumero etiqueta="Avisar cuando quede menos de" sufijo="%" min={0} max={90} {...f.campo("avisoPct")}
            ayuda="Del monto entregado. Al bajar de ahí, la caja chica avisa que hay que reponerla." />
          {!repone && origenes.length > 0 && (
            <>
              <CampoSeleccion etiqueta="De dónde sale la plata" {...f.campo("desde")}
                opciones={[{ id: DEL_BANCO, titulo: "Del banco (se entrega en una nómina)" },
                  ...origenes.map((o) => ({ id: o.id, titulo: `De la caja chica de ${o.personaNombre} (${o.id})` }))]} />
              {d.desde !== DEL_BANCO && <CampoFecha etiqueta="Entregada el" requerido {...f.campo("fechaEntrega")} />}
            </>
          )}
        </Campos>
        <Pie error={f.error} guardando={f.guardando} alCancelar={alCerrar} textoGuardar={repone ? "Crear reposición" : "Crear caja chica"} />
      </form>
    </Dialogo>
  );
}
