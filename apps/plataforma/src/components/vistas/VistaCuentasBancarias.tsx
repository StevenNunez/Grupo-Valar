"use client";

import { useMemo, useState, type FormEvent } from "react";
import { Chip, type Tono } from "../ui/Chip";
import { Boton } from "../ui/Boton";
import { Buscador, coincide } from "../ui/Buscador";
import { CampoDinero, CampoSeleccion, CampoTexto, Campos, Dialogo, Pie, useFormulario } from "../ui/Formulario";
import { Contenido, Encabezado, Filtro } from "../ui/Vista";
import { useConsulta } from "@/lib/consulta";
import { mensajeParaPersona } from "@/lib/errores";
import { formatearFecha } from "@/lib/formato";
import { formatearRut } from "@/lib/abastecimiento";
import { usePuede } from "@/lib/sesion";
import { supabase } from "@/lib/supabase";
import { BANCOS_BCH, limpiarCuenta, limpiarTexto, partirRutBch, rutValido, type TipoCuentaBch } from "@/lib/nomina-bch";
import {
  cambiarCorreoDeCuenta,
  cargarConfigBch,
  cargarCuentasBancarias,
  confirmarCuentaBancaria,
  corregirNombreTitular,
  crearCuentaBancaria,
  eliminarCuentaBancaria,
  guardarConfigBch,
  rechazarCuentaBancaria,
  type ConfigBch,
  type CuentaBancariaFila,
  type EstadoCuentaBancaria,
} from "@/lib/nominas";

/**
 * Pagos → Cuentas bancarias. Las cuentas a las que se transfiere en una
 * nómina. Nacen «por confirmar» y quien tiene `pagos.cuentas` las confirma
 * UNA POR UNA, mirando las alertas: la misma cuenta en otro titular u otro
 * proveedor, un proveedor que cambia de cuenta, o un titular que no es el
 * proveedor. Queda quién la confirmó y cuándo (0137).
 */

type Datos = {
  cuentas: CuentaBancariaFila[];
  config: ConfigBch | null;
  proveedores: { id: string; nombre: string; rut: string | null }[];
};

async function cargar(): Promise<Datos> {
  const [cuentas, config, prov] = await Promise.all([
    cargarCuentasBancarias(),
    cargarConfigBch(),
    supabase.from("proveedores").select("id, razon_social, rut").order("razon_social"),
  ]);
  if (prov.error) throw new Error(prov.error.message);
  return {
    cuentas,
    config,
    proveedores: (prov.data ?? []).map((p) => ({ id: p.id as string, nombre: String(p.razon_social).trim(), rut: p.rut as string | null })),
  };
}

export const nombreBanco = (codigo: string) => BANCOS_BCH.find((b) => b.codigo === codigo)?.nombre ?? `Banco ${codigo}`;
const nombreTipo: Record<TipoCuentaBch, string> = { corriente: "Cta. corriente", vista: "Cta. vista / RUT", ahorro: "Cta. de ahorro" };
const estados: Record<EstadoCuentaBancaria, { titulo: string; tono: Tono }> = {
  por_confirmar: { titulo: "Por confirmar", tono: "aviso" },
  confirmada: { titulo: "Confirmada", tono: "bueno" },
  rechazada: { titulo: "Rechazada", tono: "critico" },
  reemplazada: { titulo: "Reemplazada", tono: "neutro" },
};

/** Lo que hay que mirar antes de confirmar, en castellano. */
export function avisosDeCuenta(c: CuentaBancariaFila): string[] {
  const a: string[] = [];
  if (c.alertas.otrosTitulares.length) a.push(`La misma cuenta está a nombre de ${c.alertas.otrosTitulares.join(", ")}.`);
  if (c.alertas.otrosProveedores.length) a.push(`La misma cuenta se usa para pagarle a ${c.alertas.otrosProveedores.join(", ")}.`);
  if (c.alertas.cuentaAnterior) a.push(`Este proveedor tenía otra cuenta: ${c.alertas.cuentaAnterior}. Esto es un cambio de cuenta.`);
  if (c.alertas.titularDistinto) a.push("El titular no es el proveedor: se le transfiere a otra persona o empresa.");
  return a;
}

type FiltroEstado = "por_confirmar" | "confirmada" | "todas";

export function VistaCuentasBancarias() {
  const { estado, recargar } = useConsulta<Datos>(cargar);
  const puedeConfirmar = usePuede("pagos.cuentas");
  const puedeAgregar = usePuede("pagos.programar") || puedeConfirmar;
  const [agregando, setAgregando] = useState(false);
  const [convenio, setConvenio] = useState(false);

  return (
    <>
      <Encabezado
        titulo="Cuentas bancarias"
        descripcion="A qué cuenta se le transfiere a cada proveedor o persona, y a qué correo se le avisa. Es el único lugar donde vive la cuenta: la ficha del proveedor la muestra desde acá. Una cuenta nueva no entra a una nómina hasta que la confirmas, una por una; queda registrado quién la aprobó y cuándo. Una cuenta confirmada no se corrige: se agrega la nueva y la anterior queda en el historial."
        acciones={
          estado.estado === "listo" && (
            <div className="flex flex-wrap gap-2">
              {puedeConfirmar && (
                <Boton variante="secundario" onClick={() => setConvenio(true)}>Convenio con el banco</Boton>
              )}
              {puedeAgregar && <Boton onClick={() => setAgregando(true)}>Agregar cuenta</Boton>}
            </div>
          )
        }
      />
      <Contenido consulta={estado}>
        {(datos) => (
          <>
            {!datos.config && (
              <p className="mb-4 rounded-xl bg-alerta-suave px-4 py-3 text-sm text-ink">
                Falta el convenio con el banco: sin él no se puede generar una nómina.
                {puedeConfirmar ? " Complétalo en «Convenio con el banco»." : " Pídeselo a quien administra los pagos."}
              </p>
            )}
            <Lista datos={datos} puedeConfirmar={puedeConfirmar} recargar={recargar} />
            {agregando && (
              <FormularioCuenta proveedores={datos.proveedores} alCerrar={() => setAgregando(false)}
                alGuardado={() => { setAgregando(false); recargar(); }} />
            )}
            {convenio && (
              <FormularioConvenio config={datos.config} alCerrar={() => setConvenio(false)}
                alGuardado={() => { setConvenio(false); recargar(); }} />
            )}
          </>
        )}
      </Contenido>
    </>
  );
}

function Lista({ datos, puedeConfirmar, recargar }: { datos: Datos; puedeConfirmar: boolean; recargar: () => void }) {
  const porConfirmar = datos.cuentas.filter((c) => c.estado === "por_confirmar").length;
  const [filtro, setFiltro] = useState<FiltroEstado>(porConfirmar ? "por_confirmar" : "confirmada");
  const [texto, setTexto] = useState("");
  const [revisando, setRevisando] = useState<CuentaBancariaFila | null>(null);
  const [conCorreo, setConCorreo] = useState<CuentaBancariaFila | null>(null);
  const puedeEditar = usePuede("pagos.programar") || puedeConfirmar;
  const vivas = (c: CuentaBancariaFila) => c.estado === "confirmada" || c.estado === "por_confirmar";
  const sinCorreo = datos.cuentas.filter((c) => vivas(c) && !c.correo && !c.correoFicha).length;

  const visibles = useMemo(
    () =>
      datos.cuentas.filter(
        (c) =>
          (filtro === "todas" || c.estado === filtro) &&
          coincide(texto, [c.titularNombre, c.titularRut, c.proveedor ?? "", c.numero, nombreBanco(c.banco), c.correo ?? "", c.correoFicha ?? ""]),
      ),
    [datos.cuentas, filtro, texto],
  );

  return (
    <div className="rounded-2xl border border-mist-deep bg-white">
      <div className="flex flex-wrap items-end gap-3 border-b border-mist px-5 py-4">
        <Filtro
          etiqueta="Mostrar"
          opciones={[
            { id: "por_confirmar", titulo: `Por confirmar (${porConfirmar})` },
            { id: "confirmada", titulo: "Confirmadas" },
            { id: "todas", titulo: "Todas (con historial)" },
          ]}
          valor={filtro}
          alCambiar={setFiltro}
        />
      </div>
      <Buscador valor={texto} alCambiar={setTexto} etiqueta="Buscar cuenta" placeholder="Nombre, RUT, proveedor, número o correo" />
      {sinCorreo > 0 && (
        <p className="border-b border-mist bg-alerta-suave px-5 py-2.5 text-xs text-ink">
          {sinCorreo} cuenta{sinCorreo === 1 ? "" : "s"} sin correo de aviso: a esos no les llega el aviso cuando se les paga. Anótalo con «Correo».
        </p>
      )}

      {visibles.length === 0 ? (
        <p className="px-6 py-12 text-center text-sm text-ink-soft">
          {filtro === "por_confirmar" ? "No hay cuentas esperando confirmación." : "No hay cuentas que mostrar."}
        </p>
      ) : (
        <ul className="divide-y divide-mist">
          {visibles.map((c) => {
            const avisos = avisosDeCuenta(c);
            return (
              <li key={c.id} className="flex flex-wrap items-start gap-4 px-5 py-4">
                <div className="min-w-0 flex-1">
                  <p className="font-semibold text-ink">
                    {c.titularNombre} <span className="font-normal text-ink-soft">· {formatearRut(c.titularRut)}</span>
                  </p>
                  <p className="mt-0.5 text-sm text-ink">
                    {nombreBanco(c.banco)} · {nombreTipo[c.tipoCuenta]} · <span className="font-mono tabular-nums">{c.numero}</span>
                  </p>
                  <p className="mt-0.5 text-xs text-ink-soft">
                    {c.proveedor ? `Para pagarle a ${c.proveedor}` : "Persona (caja chica, reembolsos)"}
                    {c.origen ? ` · Origen: ${c.origen}` : ""}
                    {c.alertas.nominasPagadas ? ` · Usada en ${c.alertas.nominasPagadas} nómina(s) pagada(s)` : ""}
                  </p>
                  <p className="mt-0.5 text-xs text-ink-soft">
                    {c.correo || c.correoFicha ? (
                      <>Aviso de pago a <span className="font-medium text-ink">{c.correo ?? c.correoFicha}</span>{!c.correo && " (de la ficha del proveedor)"}</>
                    ) : vivas(c) ? <span className="font-semibold text-alerta">Sin correo de aviso</span> : null}
                  </p>
                  {c.estado !== "por_confirmar" && c.confirmadaEn && (
                    <p className="mt-0.5 text-xs text-ink-soft">
                      {c.estado === "rechazada" ? "Rechazada" : "Revisada"} por {c.confirmadaPor} el {formatearFecha(c.confirmadaEn.slice(0, 10))}
                      {c.motivo ? ` · ${c.motivo}` : ""}
                    </p>
                  )}
                  {avisos.length > 0 && c.estado === "por_confirmar" && (
                    <ul className="mt-2 flex flex-col gap-1">
                      {avisos.map((a) => (
                        <li key={a} className="rounded-lg bg-alerta-suave px-3 py-1.5 text-xs font-medium text-ink">⚠ {a}</li>
                      ))}
                    </ul>
                  )}
                </div>
                <div className="flex items-center gap-2">
                  {puedeEditar && vivas(c) && (
                    <Boton variante="secundario" tamano="chico" onClick={() => setConCorreo(c)}>Correo</Boton>
                  )}
                  <Chip tono={estados[c.estado].tono}>{estados[c.estado].titulo}</Chip>
                  {c.estado === "por_confirmar" && puedeConfirmar && (
                    <Boton tamano="chico" onClick={() => setRevisando(c)}>Revisar</Boton>
                  )}
                </div>
              </li>
            );
          })}
        </ul>
      )}

      {conCorreo && (
        <DialogoCorreo cuenta={conCorreo} alCerrar={() => setConCorreo(null)}
          alHecho={() => { setConCorreo(null); recargar(); }} />
      )}
      {revisando && (
        <DialogoRevisar cuenta={revisando} alCerrar={() => setRevisando(null)}
          alHecho={() => { setRevisando(null); recargar(); }} />
      )}
    </div>
  );
}

/** El correo al que se avisa el pago: se anota en la cuenta y manda sobre el de la ficha. */
function DialogoCorreo({ cuenta, alCerrar, alHecho }: { cuenta: CuentaBancariaFila; alCerrar: () => void; alHecho: () => void }) {
  const f = useFormulario({ correo: cuenta.correo ?? cuenta.correoFicha ?? "" });
  function guardar(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const correo = f.datos.correo.trim();
    if (correo && !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(correo)) return f.marcarCampo("correo", "El correo no es válido.");
    void f.enviar(() => cambiarCorreoDeCuenta(cuenta.id, correo), alHecho);
  }
  return (
    <Dialogo abierto alCerrar={alCerrar} titulo="Correo del aviso de pago"
      descripcion={`${cuenta.titularNombre} · ${nombreBanco(cuenta.banco)} ${cuenta.numero}. Cuando una nómina se paga, el aviso con el detalle de lo pagado llega a este correo. No cambia la cuenta ni su confirmación.`}>
      <form onSubmit={guardar}>
        <Campos>
          <CampoTexto etiqueta="Correo" {...f.campo("correo")} marcador="pagos@proveedor.cl"
            ayuda={cuenta.correoFicha ? `La ficha del proveedor dice ${cuenta.correoFicha}. Lo que anotes acá manda.` : "Vacío: no se avisa."} />
        </Campos>
        <Pie error={f.error} guardando={f.guardando} alCancelar={alCerrar} textoGuardar="Guardar" />
      </form>
    </Dialogo>
  );
}

/** Confirmar o rechazar una cuenta, mirándola entera. */
function DialogoRevisar({ cuenta, alCerrar, alHecho }: { cuenta: CuentaBancariaFila; alCerrar: () => void; alHecho: () => void }) {
  const [nombre, setNombre] = useState(cuenta.titularNombre);
  const [motivo, setMotivo] = useState("");
  const [rechazando, setRechazando] = useState(false);
  const [trabajando, setTrabajando] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const avisos = avisosDeCuenta(cuenta);

  async function hacer(accion: () => Promise<void>) {
    setTrabajando(true);
    setError(null);
    try {
      await accion();
      alHecho();
    } catch (e) {
      setError(mensajeParaPersona(e, "revisar cuenta bancaria"));
      setTrabajando(false);
    }
  }

  const confirmar = () =>
    hacer(async () => {
      const limpio = limpiarTexto(nombre);
      if (limpio !== cuenta.titularNombre) await corregirNombreTitular(cuenta.id, limpio);
      await confirmarCuentaBancaria(cuenta.id);
    });

  return (
    <Dialogo abierto alCerrar={alCerrar} titulo="Revisar cuenta bancaria" ancho="max-w-lg"
      descripcion="Compárala con lo que te mandó el proveedor. Al confirmarla queda registrado que tú la aprobaste.">
      <div className="flex flex-col gap-3 px-6 py-5 text-sm">
        <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-1.5">
          <dt className="text-ink-soft">RUT del titular</dt><dd className="font-semibold">{formatearRut(cuenta.titularRut)}</dd>
          <dt className="text-ink-soft">Banco</dt><dd className="font-semibold">{nombreBanco(cuenta.banco)}</dd>
          <dt className="text-ink-soft">Tipo</dt><dd className="font-semibold">{nombreTipo[cuenta.tipoCuenta]}</dd>
          <dt className="text-ink-soft">Número</dt><dd className="font-mono font-semibold tabular-nums">{cuenta.numero}</dd>
          <dt className="text-ink-soft">Para pagarle a</dt><dd className="font-semibold">{cuenta.proveedor ?? "Una persona"}</dd>
          {cuenta.origen && (<><dt className="text-ink-soft">Origen</dt><dd>{cuenta.origen}</dd></>)}
        </dl>
        <label className="flex flex-col gap-1">
          <span className="text-xs font-semibold text-ink-soft">Nombre del titular (como va al banco, máximo 60)</span>
          <input value={nombre} maxLength={60} onChange={(e) => setNombre(e.target.value)}
            className="rounded-xl border border-mist-deep px-3 py-2 text-sm" />
        </label>
        {avisos.map((a) => (
          <p key={a} className="rounded-lg bg-alerta-suave px-3 py-2 text-xs font-medium text-ink">⚠ {a}</p>
        ))}
        {cuenta.alertas.cuentaAnterior && (
          <p className="text-xs text-ink-soft">Al confirmarla, la cuenta anterior de este proveedor queda como «reemplazada» (no se borra).</p>
        )}
        {rechazando && (
          <label className="flex flex-col gap-1">
            <span className="text-xs font-semibold text-ink-soft">¿Por qué la rechazas?</span>
            <input value={motivo} onChange={(e) => setMotivo(e.target.value)} autoFocus
              placeholder="No coincide con los datos del proveedor…" className="rounded-xl border border-mist-deep px-3 py-2 text-sm" />
          </label>
        )}
        {error && <p role="alert" className="rounded-xl bg-peligro-suave px-4 py-3 text-sm font-medium text-peligro">{error}</p>}
      </div>
      <div className="flex flex-wrap justify-end gap-2 border-t border-mist px-6 py-4">
        {!rechazando ? (
          <>
            <Boton variante="secundario" onClick={() => void hacer(() => eliminarCuentaBancaria(cuenta.id))} disabled={trabajando}
              className="mr-auto">Borrar (fue un error)</Boton>
            <Boton variante="peligro" onClick={() => setRechazando(true)} disabled={trabajando}>Rechazar</Boton>
            <Boton onClick={() => void confirmar()} cargando={trabajando} trabajando="Confirmando…" disabled={!limpiarTexto(nombre)}>
              Confirmar cuenta
            </Boton>
          </>
        ) : (
          <>
            <Boton variante="secundario" onClick={() => setRechazando(false)} disabled={trabajando}>Volver</Boton>
            <Boton variante="peligro" onClick={() => void hacer(() => rechazarCuentaBancaria(cuenta.id, motivo))}
              cargando={trabajando} disabled={!motivo.trim()}>Rechazar cuenta</Boton>
          </>
        )}
      </div>
    </Dialogo>
  );
}

function FormularioCuenta({ proveedores, alCerrar, alGuardado }: {
  proveedores: Datos["proveedores"];
  alCerrar: () => void;
  alGuardado: () => void;
}) {
  const f = useFormulario({
    proveedor: "",
    titularRut: "",
    titularNombre: "",
    banco: "001",
    tipoCuenta: "corriente" as TipoCuentaBch,
    numero: "",
    origen: "",
    correo: "",
  });
  const d = f.datos;
  const ficha = proveedores.find((p) => p.nombre.toLowerCase() === d.proveedor.trim().toLowerCase()) ?? null;

  function guardar(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (d.proveedor.trim() && !ficha) return f.marcarCampo("proveedor", "Elige un proveedor de la lista, o déjalo vacío si es una persona.");
    if (!rutValido(d.titularRut)) return f.marcarCampo("titularRut", "El RUT no es válido (revisa el dígito verificador).");
    if (!limpiarTexto(d.titularNombre)) return f.marcarCampo("titularNombre", "¿A nombre de quién está la cuenta?");
    const numero = limpiarCuenta(d.numero);
    if (!/^\d{1,22}$/.test(numero)) return f.marcarCampo("numero", "Solo dígitos, hasta 22.");
    if (d.correo.trim() && !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(d.correo.trim())) return f.marcarCampo("correo", "El correo no es válido.");
    const { numero: n, dv } = partirRutBch(d.titularRut);
    void f.enviar(async () => {
      await crearCuentaBancaria({
        proveedorId: ficha?.id ?? null,
        titularRut: `${n}-${dv}`,
        titularNombre: limpiarTexto(d.titularNombre),
        banco: d.banco,
        tipoCuenta: d.tipoCuenta,
        numero,
        origen: d.origen,
        correo: d.correo,
      });
    }, alGuardado);
  }

  return (
    <Dialogo abierto alCerrar={alCerrar} titulo="Agregar cuenta bancaria"
      descripcion="Queda por confirmar: no se usa en una nómina hasta que quien administra los pagos la revise.">
      <form onSubmit={guardar}>
        <Campos>
          <CampoTexto etiqueta="Para pagarle a (proveedor)" {...f.campo("proveedor")} sugerencias={proveedores.map((p) => p.nombre)}
            ayuda="Vacío si es una persona: caja chica o reembolsos." />
          <CampoTexto etiqueta="RUT del titular de la cuenta" requerido {...f.campo("titularRut")} marcador="12.345.678-9"
            ayuda={ficha?.rut ? `RUT del proveedor: ${formatearRut(ficha.rut)}. Puede ser otro si se le paga a una persona.` : undefined} />
          <CampoTexto etiqueta="Nombre del titular" requerido {...f.campo("titularNombre")} />
          <CampoSeleccion etiqueta="Banco" requerido {...f.campo("banco")}
            opciones={BANCOS_BCH.map((b) => ({ id: b.codigo, titulo: b.nombre }))} />
          <CampoSeleccion etiqueta="Tipo de cuenta" requerido {...f.campo("tipoCuenta")}
            opciones={(Object.keys(nombreTipo) as TipoCuentaBch[]).map((t) => ({ id: t, titulo: nombreTipo[t] }))} />
          <CampoTexto etiqueta="Número de cuenta" requerido {...f.campo("numero")} ayuda="Sin puntos ni guiones (se quitan solos)." />
          <CampoTexto etiqueta="Correo del aviso de pago" {...f.campo("correo")} marcador="pagos@proveedor.cl"
            ayuda={ficha ? "Si lo dejas vacío, se usa el de la ficha del proveedor." : "A dónde se le avisa cuando se le paga."} />
          <CampoTexto etiqueta="De dónde salió el dato" {...f.campo("origen")} marcador="Correo del proveedor del 02-12, factura…" />
        </Campos>
        <Pie error={f.error} guardando={f.guardando} alCancelar={alCerrar} textoGuardar="Agregar" />
      </form>
    </Dialogo>
  );
}

function FormularioConvenio({ config, alCerrar, alGuardado }: { config: ConfigBch | null; alCerrar: () => void; alGuardado: () => void }) {
  const f = useFormulario({
    convenio: config?.convenio ?? "",
    correoAviso: config?.correoAviso ?? "",
    glosa: config?.glosa ?? "Pago Proveedores",
    tope: config?.tope ?? 5_000_000,
  });
  const d = f.datos;

  function guardar(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (!/^\d{1,3}$/.test(d.convenio.trim())) return f.marcarCampo("convenio", "El código de convenio tiene hasta 3 dígitos.");
    if (d.correoAviso.trim() && !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(d.correoAviso.trim())) return f.marcarCampo("correoAviso", "El correo no es válido.");
    if (!d.glosa.trim() || d.glosa.length > 119) return f.marcarCampo("glosa", "Entre 1 y 119 caracteres.");
    if (!(d.tope > 0)) return f.marcarCampo("tope", "Tiene que ser mayor que cero.");
    void f.enviar(() => guardarConfigBch({ convenio: d.convenio, correoAviso: d.correoAviso, glosa: d.glosa, tope: d.tope }), alGuardado);
  }

  return (
    <Dialogo abierto alCerrar={alCerrar} titulo="Convenio con el banco"
      descripcion="Los datos fijos de la nómina de pago a proveedores del Banco de Chile. El RUT es el de la empresa.">
      <form onSubmit={guardar}>
        <Campos>
          <CampoTexto etiqueta="Código de convenio" requerido {...f.campo("convenio")} marcador="046" />
          <CampoTexto etiqueta="Correo de aviso" {...f.campo("correoAviso")}
            ayuda="El banco avisa a este correo cada abono (admite uno solo)." />
          <CampoTexto etiqueta="Glosa de la transferencia" requerido {...f.campo("glosa")}
            ayuda="Lo que el proveedor lee en su cartola." />
          <CampoDinero etiqueta="Tope por transferencia" requerido {...f.campo("tope")}
            ayuda="Sobre este monto el banco no procesa: el pago se parte en varias transferencias." />
        </Campos>
        <Pie error={f.error} guardando={f.guardando} alCancelar={alCerrar} />
      </form>
    </Dialogo>
  );
}
