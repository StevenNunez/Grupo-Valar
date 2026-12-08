"use client";

import { useState, type FormEvent } from "react";
import { Chip, type Tono } from "../ui/Chip";
import { Boton } from "../ui/Boton";
import { CampoDinero, CampoNumero, CampoSeleccion, CampoTexto, Campos, Dialogo, Pie, useFormulario } from "../ui/Formulario";
import { Contenido, Encabezado } from "../ui/Vista";
import { FormularioReembolso } from "../formularios/FormularioReembolso";
import { useConsulta } from "@/lib/consulta";
import { mensajeParaPersona } from "@/lib/errores";
import { formatearFecha, formatearPesos } from "@/lib/formato";
import { formatearRut } from "@/lib/abastecimiento";
import { cargarCategorias, type Categoria } from "@/lib/categorias";
import { cargarContratosBreve, esOficina, type ContratoBreve } from "@/lib/contratos";
import { cargarCompras, type Compra } from "@/lib/egresos";
import { usePuede } from "@/lib/sesion";
import { enChile, limpiarTexto, partirRutBch, rutValido } from "@/lib/nomina-bch";
import {
  cargarFondos,
  cerrarFondo,
  crearFondo,
  eliminarFondo,
  enlazarRendicion,
  marcarFondoEntregado,
  type EstadoFondo,
  type FondoPorRendir,
} from "@/lib/nominas";

/**
 * Pagos → Fondos por rendir (caja chica). Entregar el fondo NO es costo: el
 * costo nace cuando la persona rinde sus boletas (una rendición, como en
 * Egresos, que queda contra el fondo y nace pagada). El saldo dice cuánto
 * falta rendir o devolver; si es negativo, cuánto hay que reembolsarle (0137).
 */

type Datos = { fondos: FondoPorRendir[]; contratos: ContratoBreve[] };

async function cargar(): Promise<Datos> {
  const [fondos, contratos] = await Promise.all([cargarFondos(), cargarContratosBreve()]);
  return { fondos, contratos };
}

const estados: Record<EstadoFondo, { titulo: string; tono: Tono }> = {
  por_entregar: { titulo: "Por entregar", tono: "neutro" },
  entregado: { titulo: "Entregado · sin rendir", tono: "aviso" },
  rendido_en_parte: { titulo: "Rendido en parte", tono: "info" },
  rendido: { titulo: "Rendido", tono: "bueno" },
  cerrado: { titulo: "Cerrado", tono: "neutro" },
};

export function VistaFondos() {
  const { estado, recargar } = useConsulta<Datos>(cargar);
  const puedeProgramar = usePuede("pagos.programar");
  const [creando, setCreando] = useState(false);
  /* «Reponer»: el formulario de siempre, prellenado con el fondo que se agota (0152). */
  const [reponiendo, setReponiendo] = useState<FondoPorRendir | null>(null);

  return (
    <>
      <Encabezado
        titulo="Fondos por rendir"
        descripcion="Caja chica y otros fondos entregados a una persona. Entregarlos no es costo: el costo aparece en el contrato cuando la persona rinde sus boletas. Se entregan en una nómina (o a mano, si fue en efectivo)."
        acciones={puedeProgramar && estado.estado === "listo" && <Boton onClick={() => setCreando(true)}>Nuevo fondo</Boton>}
      />
      <Contenido consulta={estado}>
        {(datos) => (
          <>
            <Lista datos={datos} recargar={recargar} alReponer={setReponiendo} />
            {(creando || reponiendo) && (
              <FormularioFondo contratos={datos.contratos} repone={reponiendo}
                alCerrar={() => { setCreando(false); setReponiendo(null); }}
                alGuardado={() => { setCreando(false); setReponiendo(null); recargar(); }} />
            )}
          </>
        )}
      </Contenido>
    </>
  );
}

function Lista({ datos, recargar, alReponer }: { datos: Datos; recargar: () => void; alReponer: (f: FondoPorRendir) => void }) {
  const puedeProgramar = usePuede("pagos.programar");
  const puedeMarcar = usePuede("pagos.marcar");
  const [rindiendo, setRindiendo] = useState<FondoPorRendir | null>(null);
  const [cerrando, setCerrando] = useState<FondoPorRendir | null>(null);
  const [error, setError] = useState<string | null>(null);
  const contrato = (id: string) => {
    const c = datos.contratos.find((x) => x.id === id);
    return c?.nombreCorto || c?.nombre || id;
  };

  async function hacer(accion: () => Promise<unknown>) {
    setError(null);
    try {
      await accion();
      recargar();
    } catch (e) {
      setError(mensajeParaPersona(e, "fondo por rendir"));
    }
  }

  if (datos.fondos.length === 0) {
    return (
      <p className="rounded-2xl border border-mist-deep bg-white px-6 py-14 text-center text-sm text-ink-soft">
        No hay fondos por rendir. Una caja chica se crea con «Nuevo fondo» y se entrega en una nómina.
      </p>
    );
  }

  const agotandose = datos.fondos.filter((f) => f.porAgotarse);

  return (
    <>
      {error && <p role="alert" className="mb-4 rounded-xl bg-peligro-suave px-4 py-3 text-sm font-medium text-peligro">{error}</p>}
      {agotandose.length > 0 && (
        <p role="status" className="mb-4 rounded-xl border border-alerta-borde bg-alerta-suave px-4 py-3 text-sm text-ink">
          <strong>{agotandose.length === 1 ? "Un fondo se está agotando" : `${agotandose.length} fondos se están agotando`}:</strong>{" "}
          {agotandose.map((f) => `${f.concepto} de ${f.personaNombre} (queda ${formatearPesos(Math.max(f.saldo, 0))})`).join(" · ")}.
          {" "}Repónlo con «Reponer»: crea el fondo nuevo para agregarlo a una nómina.
        </p>
      )}
      <ul className="divide-y divide-mist rounded-2xl border border-mist-deep bg-white">
        {datos.fondos.map((f) => (
          <li key={f.id} className="flex flex-wrap items-center gap-4 px-5 py-4">
            <div className="min-w-0 flex-1">
              <p className="font-semibold text-ink">
                {f.concepto} · {f.personaNombre} <span className="font-normal text-ink-soft">{formatearRut(f.personaRut)}</span>
              </p>
              <p className="text-xs text-ink-soft">
                {f.id} · {contrato(f.contratoId)}
                {f.entregadoEn ? ` · entregado el ${formatearFecha(f.entregadoEn)}` : ""}
                {f.rendiciones ? ` · ${f.rendiciones} rendición(es) por ${formatearPesos(f.rendido)}` : ""}
                {f.cerradoEn ? ` · cerrado el ${formatearFecha(f.cerradoEn)}${f.notaCierre ? `: ${f.notaCierre}` : ""}` : ""}
                {f.reponeA ? ` · repone ${f.reponeA}` : ""}
                {f.repuestoPor ? ` · repuesto con ${f.repuestoPor}` : ""}
              </p>
            </div>
            <div className="text-right">
              <p className="font-semibold tabular-nums text-ink">{formatearPesos(f.monto)}</p>
              {f.entregadoEn && !f.cerradoEn && (
                <p className={`text-xs tabular-nums ${f.saldo < 0 ? "font-semibold text-peligro" : "text-ink-soft"}`}>
                  {f.saldo > 0 ? `Falta rendir ${formatearPesos(f.saldo)}` : f.saldo < 0 ? `Reembolsar ${formatearPesos(-f.saldo)}` : "Rendido completo"}
                </p>
              )}
            </div>
            {f.porAgotarse
              ? <Chip tono="critico">{f.saldo <= 0 ? "Agotado" : `Queda ${Math.round((f.saldo / f.monto) * 100)} %`}</Chip>
              : <Chip tono={estados[f.estado].tono}>{estados[f.estado].titulo}</Chip>}
            <div className="flex flex-wrap gap-2">
              {f.estado === "por_entregar" && puedeMarcar && (
                <Boton tamano="chico" variante="secundario" onClick={() => void hacer(() => marcarFondoEntregado(f.id, enChile().hoy))}>
                  Entregado en efectivo
                </Boton>
              )}
              {f.estado === "por_entregar" && puedeProgramar && (
                <Boton tamano="chico" variante="secundario" onClick={() => void hacer(() => eliminarFondo(f.id))}>Eliminar</Boton>
              )}
              {f.entregadoEn && !f.cerradoEn && puedeProgramar && (
                <>
                  {f.porAgotarse && <Boton tamano="chico" onClick={() => alReponer(f)}>Reponer</Boton>}
                  <Boton tamano="chico" variante={f.porAgotarse ? "secundario" : "primario"} onClick={() => setRindiendo(f)}>Rendir boletas</Boton>
                  <Boton tamano="chico" variante="secundario" onClick={() => setCerrando(f)}>Cerrar</Boton>
                </>
              )}
            </div>
          </li>
        ))}
      </ul>
      {rindiendo && (
        <Rendicion fondo={rindiendo} alCerrar={() => setRindiendo(null)}
          alGuardado={(compraId) => { setRindiendo(null); if (compraId) void hacer(() => enlazarRendicion(compraId, rindiendo.id)); }} />
      )}
      {cerrando && (
        <DialogoCerrar fondo={cerrando} alCerrar={() => setCerrando(null)}
          alConfirmar={(nota) => hacer(() => cerrarFondo(cerrando.id, enChile().hoy, nota)).then(() => setCerrando(null))} />
      )}
    </>
  );
}

/* La rendición: el mismo formulario de Egresos; al guardarla queda contra el fondo. */
type Apoyo = { compras: Compra[]; contratos: ContratoBreve[]; categorias: Categoria[] };

async function cargarApoyo(): Promise<Apoyo> {
  const [compras, contratos, categorias] = await Promise.all([cargarCompras(), cargarContratosBreve(), cargarCategorias()]);
  return { compras: compras.filter((c) => !esOficina(c.contratoId)), contratos, categorias };
}

function Rendicion({ fondo, alCerrar, alGuardado }: { fondo: FondoPorRendir; alCerrar: () => void; alGuardado: (id?: string) => void }) {
  const { estado } = useConsulta<Apoyo>(cargarApoyo);
  if (estado.estado !== "listo") {
    return (
      <Dialogo abierto alCerrar={alCerrar} titulo="Rendir boletas">
        <p className="px-6 py-8 text-sm text-ink-soft">{estado.estado === "error" ? estado.mensaje : "Cargando…"}</p>
      </Dialogo>
    );
  }
  const d = estado.datos;
  return (
    <FormularioReembolso compra={null} compras={d.compras} contratos={d.contratos.filter((c) => c.id === fondo.contratoId)}
      categorias={d.categorias} alCerrar={alCerrar} alGuardado={alGuardado} />
  );
}

function DialogoCerrar({ fondo, alCerrar, alConfirmar }: { fondo: FondoPorRendir; alCerrar: () => void; alConfirmar: (nota: string) => Promise<void> }) {
  const sugerida =
    fondo.saldo > 0 ? `Devolvió ${formatearPesos(fondo.saldo)}` : fondo.saldo < 0 ? `Se le reembolsan ${formatearPesos(-fondo.saldo)}` : "Rendido completo";
  const [nota, setNota] = useState(sugerida);
  const [trabajando, setTrabajando] = useState(false);
  return (
    <Dialogo abierto alCerrar={alCerrar} ancho="max-w-md" titulo="Cerrar el fondo"
      descripcion={`Entregado ${formatearPesos(fondo.monto)}, rendido ${formatearPesos(fondo.rendido)}. Anota qué pasó con la diferencia.`}>
      <div className="px-6 py-5">
        {fondo.saldo < 0 && (
          <p className="mb-3 rounded-lg bg-alerta-suave px-3 py-2 text-xs text-ink">
            Rindió más de lo entregado: la diferencia se le paga como reembolso (Egresos → Reembolso) y entra en una nómina.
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
          Cerrar fondo
        </Boton>
      </div>
    </Dialogo>
  );
}

function FormularioFondo({ contratos, repone, alCerrar, alGuardado }: {
  contratos: ContratoBreve[];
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
  });
  const d = f.datos;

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
      });
    }, alGuardado);
  }

  return (
    <Dialogo abierto alCerrar={alCerrar} titulo={repone ? `Reponer ${repone.concepto.toLowerCase()} de ${repone.personaNombre}` : "Nuevo fondo por rendir"}
      descripcion={repone
        ? `Un fondo nuevo que repone ${repone.id} (le queda ${formatearPesos(Math.max(repone.saldo, 0))}). Al crearlo, ${repone.id} deja de avisar; ciérralo cuando la persona rinda lo que le queda. Después agrégalo a una nómina.`
        : "Después agrégalo a una nómina para transferirlo. La persona necesita su cuenta bancaria confirmada (sin proveedor)."}>
      <form onSubmit={guardar}>
        <Campos>
          <CampoSeleccion etiqueta="Contrato" requerido {...f.campo("contratoId")}
            opciones={contratos.map((c) => ({ id: c.id, titulo: c.nombreCorto || c.nombre }))} />
          <CampoTexto etiqueta="RUT de la persona" requerido {...f.campo("personaRut")} marcador="12.345.678-9" />
          <CampoTexto etiqueta="Nombre" requerido {...f.campo("personaNombre")} />
          <CampoTexto etiqueta="Concepto" requerido {...f.campo("concepto")} />
          <CampoDinero etiqueta="Monto" requerido {...f.campo("monto")} />
          <CampoNumero etiqueta="Avisar cuando quede menos de" sufijo="%" min={0} max={90} {...f.campo("avisoPct")}
            ayuda="Del monto entregado. Al bajar de ahí, el fondo avisa que hay que reponerlo." />
        </Campos>
        <Pie error={f.error} guardando={f.guardando} alCancelar={alCerrar} textoGuardar={repone ? "Crear reposición" : "Crear fondo"} />
      </form>
    </Dialogo>
  );
}
