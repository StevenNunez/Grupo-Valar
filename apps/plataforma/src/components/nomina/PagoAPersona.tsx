"use client";

import { useMemo, useRef, useState, type FormEvent } from "react";
import { Boton } from "../ui/Boton";
import { Buscador, coincide } from "../ui/Buscador";
import { CampoDinero, CampoSeleccion, CampoTexto, Campos, Dialogo, Pie, useFormulario } from "../ui/Formulario";
import { formatearRut } from "@/lib/abastecimiento";
import type { ContratoBreve } from "@/lib/contratos";
import { formatearPesos } from "@/lib/formato";
import { BANCOS_BCH, limpiarCuenta, limpiarTexto, partirRutBch, rutValido, type TipoCuentaBch } from "@/lib/nomina-bch";
import {
  agregarFondoANomina,
  crearCuentaBancaria,
  crearFondo,
  type CuentaBancariaFila,
  type FondoPorRendir,
} from "@/lib/nominas";

/**
 * Pagos a personas en la nómina: la caja chica que se entrega y el reembolso
 * de quien pagó de su bolsillo. Una persona no está en el maestro de
 * proveedores; se la reconoce por el RUT de su cuenta bancaria (cuentas sin
 * proveedor, 0137). Si todavía no tiene cuenta, se registra acá mismo y queda
 * «por confirmar»: la nómina no se genera hasta que alguien con
 * `pagos.cuentas` la confirme, igual que cualquier cuenta nueva.
 */

/** "12.345.678-9" → "12345678-9", como se guarda en `cuentas_bancarias`. Nulo si no es un RUT. */
export function rutComoCuenta(rut: string | null | undefined): string | null {
  if (!rut || !rutValido(rut)) return null;
  const { numero, dv } = partirRutBch(rut);
  return `${numero}-${dv}`;
}

/** Para comparar nombres escritos de distinta forma: sin tildes, mayúsculas ni espacios de más. */
const comparable = (t: string | null | undefined) =>
  (t ?? "").normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();

/** Las cuentas que sirven para pagarle a una persona: sin proveedor y no descartadas. */
export function cuentasDePersonas(cuentas: CuentaBancariaFila[]) {
  return cuentas.filter((c) => c.proveedorId === null && (c.estado === "confirmada" || c.estado === "por_confirmar"));
}

const nombreTipo: Record<TipoCuentaBch, string> = { corriente: "Cuenta corriente", vista: "Cuenta vista / RUT", ahorro: "Cuenta de ahorro" };
const nombreBanco = (codigo: string) => BANCOS_BCH.find((b) => b.codigo === codigo)?.nombre ?? `Banco ${codigo}`;

/* ── Los datos bancarios de una cuenta nueva ──────────────────────────────── */

type DatosBanco = { banco: string; tipoCuenta: TipoCuentaBch; numero: string };

function CamposBanco<T extends DatosBanco>({ f }: { f: ReturnType<typeof useFormulario<T>> }) {
  return (
    <>
      <CampoSeleccion etiqueta="Banco" requerido {...f.campo("banco")}
        opciones={BANCOS_BCH.map((b) => ({ id: b.codigo, titulo: b.nombre }))} />
      <CampoSeleccion etiqueta="Tipo de cuenta" requerido {...f.campo("tipoCuenta")}
        opciones={(Object.keys(nombreTipo) as TipoCuentaBch[]).map((t) => ({ id: t, titulo: nombreTipo[t] }))} />
      <CampoTexto etiqueta="Número de cuenta" requerido {...f.campo("numero")}
        ayuda="Sin puntos ni guiones (se quitan solos). En la CuentaRUT es el RUT sin dígito verificador." />
    </>
  );
}

/* ── ¿A qué cuenta? (reembolsos y otros pagos a una persona) ──────────────── */

/**
 * Elegir la cuenta de una persona, o registrarla. Ordena primero las que se
 * llaman como la persona del pago («Ignacio Martis» rindió → su cuenta arriba).
 */
export function CuentaDePersona({
  titulo,
  nombre,
  monto,
  cuentas,
  alCerrar,
  alElegir,
}: {
  titulo: string;
  /** A quién se le paga, como lo dice el gasto: sirve para sugerir. */
  nombre: string;
  monto: number;
  cuentas: CuentaBancariaFila[];
  alCerrar: () => void;
  alElegir: (cuentaId: string) => Promise<void>;
}) {
  const [texto, setTexto] = useState("");
  const [nueva, setNueva] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [trabajando, setTrabajando] = useState(false);

  const opciones = useMemo(() => {
    const quien = comparable(nombre);
    const parecido = (c: CuentaBancariaFila) => {
      const titular = comparable(c.titularNombre);
      if (!quien) return 0;
      if (titular === quien) return 3;
      const palabras = quien.split(" ").filter((p) => p.length > 2);
      const comunes = palabras.filter((p) => titular.includes(p)).length;
      return comunes >= 2 ? 2 : comunes === 1 ? 1 : 0;
    };
    return cuentasDePersonas(cuentas)
      .filter((c) => coincide(texto, [c.titularNombre, c.titularRut, c.numero]))
      .map((c) => ({ c, puntos: parecido(c) }))
      .sort((a, b) => b.puntos - a.puntos || Number(b.c.estado === "confirmada") - Number(a.c.estado === "confirmada")
        || a.c.titularNombre.localeCompare(b.c.titularNombre));
  }, [cuentas, nombre, texto]);

  async function elegir(id: string) {
    setError(null);
    setTrabajando(true);
    try {
      await alElegir(id);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setTrabajando(false);
    }
  }

  if (nueva) {
    return <CuentaNuevaDePersona nombre={nombre} alCerrar={() => setNueva(false)} alCreada={elegir} />;
  }

  return (
    <Dialogo abierto alCerrar={alCerrar} ancho="max-w-2xl" titulo={titulo}
      descripcion={`${formatearPesos(monto)} para ${nombre || "una persona"}. Elige su cuenta o regístrala si todavía no está.`}>
      <Buscador valor={texto} alCambiar={setTexto} etiqueta="Buscar" placeholder="Nombre, RUT o número de cuenta" />
      {error && <p role="alert" className="mx-6 mt-4 rounded-xl bg-peligro-suave px-4 py-3 text-sm font-medium text-peligro">{error}</p>}
      <div className="max-h-[50vh] overflow-y-auto px-6 py-4">
        {opciones.length === 0 ? (
          <p className="py-6 text-center text-sm text-ink-soft">No hay cuentas de personas que calcen. Regístrala abajo.</p>
        ) : (
          <ul className="divide-y divide-mist rounded-xl border border-mist">
            {opciones.slice(0, 60).map(({ c, puntos }) => (
              <li key={c.id} className="flex items-center gap-3 px-4 py-2.5 text-sm">
                <span className="min-w-0 flex-1">
                  <span className="block font-semibold text-ink">
                    {c.titularNombre}
                    {puntos >= 2 && <span className="ml-2 rounded-full bg-cyan/10 px-2 py-0.5 text-xs font-semibold text-cyan-deep">Sugerida</span>}
                  </span>
                  <span className="block text-xs text-ink-soft">
                    {formatearRut(c.titularRut)} · {nombreBanco(c.banco)} {c.numero}
                    {c.estado !== "confirmada" && <span className="ml-1 font-semibold text-alerta">· por confirmar</span>}
                  </span>
                </span>
                <Boton tamano="chico" disabled={trabajando} onClick={() => void elegir(c.id)}>Esta</Boton>
              </li>
            ))}
          </ul>
        )}
      </div>
      <div className="flex flex-wrap items-center justify-between gap-3 border-t border-mist px-6 py-4">
        <Boton variante="secundario" onClick={() => setNueva(true)}>Registrar cuenta nueva</Boton>
        <Boton variante="enlace" onClick={alCerrar}>Cancelar</Boton>
      </div>
    </Dialogo>
  );
}

function CuentaNuevaDePersona({ nombre, alCerrar, alCreada }: {
  nombre: string;
  alCerrar: () => void;
  alCreada: (cuentaId: string) => Promise<void>;
}) {
  const f = useFormulario({ titularRut: "", titularNombre: nombre, banco: "012", tipoCuenta: "vista" as TipoCuentaBch, numero: "" });
  const d = f.datos;

  function guardar(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const rut = rutComoCuenta(d.titularRut);
    if (!rut) return f.marcarCampo("titularRut", "El RUT no es válido (revisa el dígito verificador).");
    if (!limpiarTexto(d.titularNombre)) return f.marcarCampo("titularNombre", "¿A nombre de quién está la cuenta?");
    const numero = limpiarCuenta(d.numero);
    if (!/^\d{1,22}$/.test(numero)) return f.marcarCampo("numero", "Solo dígitos, hasta 22.");
    void f.enviar(async () => {
      const id = await crearCuentaBancaria({
        proveedorId: null, titularRut: rut, titularNombre: limpiarTexto(d.titularNombre),
        banco: d.banco, tipoCuenta: d.tipoCuenta, numero, origen: "Registrada al armar una nómina",
      });
      await alCreada(id);
    }, () => undefined);
  }

  return (
    <Dialogo abierto alCerrar={alCerrar} titulo="Cuenta nueva de una persona"
      descripcion="Queda por confirmar: la nómina no se genera hasta que quien administra los pagos la revise en Cuentas bancarias.">
      <form onSubmit={guardar}>
        <Campos>
          <CampoTexto etiqueta="RUT del titular" requerido {...f.campo("titularRut")} marcador="12.345.678-9" />
          <CampoTexto etiqueta="Nombre del titular" requerido {...f.campo("titularNombre")} />
          <CamposBanco f={f} />
        </Campos>
        <Pie error={f.error} guardando={f.guardando} alCancelar={alCerrar} textoGuardar="Registrar y agregar" />
      </form>
    </Dialogo>
  );
}

/* ── Caja chica nueva, directo a la nómina ────────────────────────────────── */

/**
 * Entregar caja chica (o reponerla) sin salir de la nómina: crea el fondo por
 * rendir y lo agrega como pago. Entregar no es costo; el costo nace cuando la
 * persona rinde sus boletas (Pagos → Fondos por rendir).
 */
export function CajaChicaNueva({
  nominaId,
  orden,
  contratos,
  cuentas,
  fondos,
  alCerrar,
  alAgregada,
}: {
  nominaId: string;
  orden: number;
  contratos: ContratoBreve[];
  cuentas: CuentaBancariaFila[];
  /** Los fondos que ya existen: de ahí se conocen las personas que reciben caja chica. */
  fondos: FondoPorRendir[];
  alCerrar: () => void;
  alAgregada: () => void;
}) {
  const f = useFormulario({
    personaNombre: "",
    personaRut: "",
    contratoId: contratos[0]?.id ?? "",
    concepto: "Caja chica",
    monto: 0,
    cuentaId: "",
    banco: "012",
    tipoCuenta: "vista" as TipoCuentaBch,
    numero: "",
  });
  const d = f.datos;
  /* Si un paso falla y se reintenta, lo ya creado se reutiliza: ni dos fondos ni dos cuentas. */
  const creados = useRef<{ cuentaId?: string; fondoId?: string }>({});

  /* Las personas conocidas: titulares de cuentas sin proveedor y quienes ya
     recibieron caja chica. Elegir una por su nombre completa el RUT. */
  const personas = useMemo(() => {
    const m = new Map<string, string>();
    for (const c of cuentasDePersonas(cuentas)) if (!m.has(c.titularNombre)) m.set(c.titularNombre, c.titularRut);
    for (const x of fondos) if (!m.has(x.personaNombre)) m.set(x.personaNombre, x.personaRut);
    return m;
  }, [cuentas, fondos]);

  const rut = rutComoCuenta(d.personaRut);
  const suyas = rut ? cuentasDePersonas(cuentas).filter((c) => c.titularRut === rut) : [];
  const cuentaElegida = suyas.find((c) => c.id === d.cuentaId) ?? suyas.find((c) => c.estado === "confirmada") ?? suyas[0] ?? null;

  function cambiarNombre(nombre: string) {
    f.cambiar("personaNombre", nombre);
    const conocido = personas.get(nombre);
    if (conocido && !d.personaRut.trim()) f.cambiar("personaRut", formatearRut(conocido));
  }

  function guardar(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (!limpiarTexto(d.personaNombre)) return f.marcarCampo("personaNombre", "¿A quién se le entrega?");
    if (!rut) return f.marcarCampo("personaRut", "El RUT no es válido (revisa el dígito verificador).");
    if (!d.contratoId) return f.marcarCampo("contratoId", "¿De qué contrato es la caja chica?");
    if (!(d.monto > 0) || !Number.isInteger(d.monto)) return f.marcarCampo("monto", "Un monto en pesos, sin decimales.");
    const numero = limpiarCuenta(d.numero);
    if (!cuentaElegida && !/^\d{1,22}$/.test(numero)) return f.marcarCampo("numero", "Solo dígitos, hasta 22.");

    void f.enviar(async () => {
      const nombre = limpiarTexto(d.personaNombre);
      const cuentaId = cuentaElegida?.id ?? creados.current.cuentaId ?? await crearCuentaBancaria({
        proveedorId: null, titularRut: rut, titularNombre: nombre,
        banco: d.banco, tipoCuenta: d.tipoCuenta, numero, origen: "Registrada al entregar caja chica",
      });
      creados.current.cuentaId = cuentaId;
      const concepto = limpiarTexto(d.concepto) || "Caja chica";
      const fondoId = creados.current.fondoId ?? await crearFondo({ contratoId: d.contratoId, personaRut: rut, personaNombre: nombre, concepto, monto: d.monto });
      creados.current.fondoId = fondoId;
      const contrato = contratos.find((c) => c.id === d.contratoId);
      await agregarFondoANomina(nominaId, {
        id: fondoId, contratoId: d.contratoId, contrato: contrato?.nombreCorto || contrato?.nombre || d.contratoId,
        personaNombre: nombre, personaRut: rut, concepto, monto: d.monto,
      } as FondoPorRendir, cuentaId, orden);
    }, alAgregada);
  }

  return (
    <Dialogo abierto alCerrar={alCerrar} titulo="Caja chica nueva"
      descripcion="Se crea el fondo por rendir y queda en esta nómina. Entregarla no es costo: el costo nace cuando la persona rinde sus boletas.">
      <form onSubmit={guardar}>
        <Campos>
          <CampoTexto etiqueta="Persona" requerido valor={d.personaNombre} alCambiar={cambiarNombre}
            error={f.campo("personaNombre").error} sugerencias={[...personas.keys()]} marcador="Eduardo Barra" />
          <CampoTexto etiqueta="RUT" requerido {...f.campo("personaRut")} marcador="12.345.678-9" />
          <CampoSeleccion etiqueta="Contrato" requerido {...f.campo("contratoId")}
            opciones={contratos.map((c) => ({ id: c.id, titulo: c.nombreCorto || c.nombre }))} />
          <CampoTexto etiqueta="Concepto" requerido {...f.campo("concepto")} />
          <CampoDinero etiqueta="Monto" requerido {...f.campo("monto")} />

          {rut && suyas.length > 1 && (
            <CampoSeleccion etiqueta="Cuenta" requerido valor={cuentaElegida?.id ?? ""} alCambiar={(v) => f.cambiar("cuentaId", v)}
              opciones={suyas.map((c) => ({ id: c.id, titulo: `${nombreBanco(c.banco)} ${c.numero}${c.estado === "confirmada" ? "" : " (por confirmar)"}` }))} />
          )}
          {rut && suyas.length === 1 && cuentaElegida && (
            <p className="text-sm text-ink-soft">
              Se transfiere a su cuenta {nombreBanco(cuentaElegida.banco)} {cuentaElegida.numero}
              {cuentaElegida.estado !== "confirmada" && <span className="font-semibold text-alerta"> (por confirmar)</span>}.
            </p>
          )}
          {rut && suyas.length === 0 && (
            <>
              <p className="text-sm font-semibold text-ink">
                Todavía no tiene cuenta registrada: escríbela y queda por confirmar.
              </p>
              <CamposBanco f={f} />
            </>
          )}
        </Campos>
        <Pie error={f.error} guardando={f.guardando} alCancelar={alCerrar} textoGuardar="Crear y agregar a la nómina" />
      </form>
    </Dialogo>
  );
}
