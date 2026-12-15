"use client";

import { useEffect, useState, type FormEvent } from "react";
import { Chip } from "../ui/Chip";
import { Boton } from "../ui/Boton";
import { Buscador } from "../ui/Buscador";
import { Ancho, CampoDinero, CampoFecha, CampoMes, CampoNumero, CampoTexto, Campos, Dialogo, Pie, useFormulario } from "../ui/Formulario";
import { Tabla } from "../ui/Tabla";
import { Contenido, Encabezado, Resumen } from "../ui/Vista";
import { FormularioCompra } from "../formularios/FormularioCompra";
import { FormularioOficina } from "./VistaOficinaCentral";
import { CENTRO_GENERAL, cargarCatalogoOficina, cargarEgresosOficina } from "@/lib/oficina-central";
import { useConsulta } from "@/lib/consulta";
import { mensajeParaPersona } from "@/lib/errores";
import { formatearFecha, formatearMonto, formatearPesos } from "@/lib/formato";
import { cargarProveedores, type Proveedor } from "@/lib/abastecimiento";
import { cargarCampos, type CampoContrato } from "@/lib/campos";
import { cargarCategorias, type Categoria } from "@/lib/categorias";
import { cargarContratosBreve, esOficina, type ContratoBreve } from "@/lib/contratos";
import { cargarCompras, type Compra } from "@/lib/egresos";
import { usePuede } from "@/lib/sesion";
import { useRetardado } from "@/lib/lista-servidor";
import { hoyLocal } from "@/lib/depreciacion";
import {
  asignarTarjeta, buscarComprasSinTarjeta, cargarComprasDeTarjeta, cargarEstadoDeCuenta, cargarPagosTarjeta, cargarTarjetas, guardarTarjeta,
  quitarPagoTarjeta, registrarPagoTarjeta,
  type CompraConTarjeta, type CuotaDelMes, type DatosTarjeta, type PagoTarjeta, type Tarjeta,
} from "@/lib/tarjetas";
import { calendarioDeCuotas, cuotasPendientes } from "@/lib/cuotas-tarjeta";

/**
 * Pagos → Tarjeta de crédito (0147).
 *
 * Cada compra con la tarjeta es costo de su contrato en su mes y nace pagada.
 * Pagar el estado de cuenta no es costo: solo libera cupo. Quien usó la tarjeta
 * sube cada compra (sabe qué compró): no hay un segundo paso de revisión. El control
 * es que lo cargado cuadre con el estado de cuenta del banco (15-12-2026).
 */

type Datos = { tarjetas: Tarjeta[]; contratos: ContratoBreve[] };

async function cargar(): Promise<Datos> {
  const [tarjetas, contratos] = await Promise.all([cargarTarjetas(), cargarContratosBreve({ conOficina: true })]);
  return { tarjetas, contratos };
}

export function VistaTarjetas() {
  const { estado, recargar } = useConsulta<Datos>(cargar);
  const puedeMarcar = usePuede("pagos.marcar");
  const [editando, setEditando] = useState<Tarjeta | "nueva" | null>(null);
  const [elegida, setElegida] = useState<string | null>(null);

  return (
    <>
      <Encabezado
        titulo="Tarjeta de crédito"
        descripcion="Lo que se compra con la tarjeta de la empresa es costo del contrato (u Oficina Central) en su mes y nace pagado. Pagar el estado de cuenta no es costo: solo libera cupo. Lo cargado tiene que cuadrar con el estado de cuenta del banco."
        acciones={puedeMarcar && <Boton onClick={() => setEditando("nueva")}>Nueva tarjeta</Boton>}
      />
      <Contenido consulta={estado}>
        {(d) => {
          if (d.tarjetas.length === 0) {
            return <p className="rounded-2xl border border-mist-deep bg-white px-6 py-14 text-center text-sm text-ink-soft">Todavía no hay tarjetas registradas.{puedeMarcar && " Agrega la de la empresa con «Nueva tarjeta»."}</p>;
          }
          const tarjeta = d.tarjetas.find((t) => t.id === elegida) ?? d.tarjetas[0];
          return (
            <>
              {d.tarjetas.length > 1 && (
                <div className="mb-4 flex flex-wrap gap-2">
                  {d.tarjetas.map((t) => (
                    <button key={t.id} type="button" onClick={() => setElegida(t.id)} aria-pressed={t.id === tarjeta.id}
                      className={`rounded-full px-4 py-1.5 text-sm font-semibold ${t.id === tarjeta.id ? "bg-ink text-white" : "border border-mist-deep text-ink-soft hover:text-ink"}`}>
                      {t.nombre}{t.ultimosDigitos ? ` ·${t.ultimosDigitos}` : ""}
                    </button>
                  ))}
                </div>
              )}
              <DetalleTarjeta key={tarjeta.id} tarjeta={tarjeta} contratos={d.contratos} alCambiar={recargar}
                alEditar={puedeMarcar ? () => setEditando(tarjeta) : undefined} />
            </>
          );
        }}
      </Contenido>
      {editando && (
        <FormularioTarjeta tarjeta={editando === "nueva" ? null : editando} alCerrar={() => setEditando(null)} alGuardado={recargar} />
      )}
    </>
  );
}

function DetalleTarjeta({ tarjeta: t, contratos, alCambiar, alEditar }: {
  tarjeta: Tarjeta;
  contratos: ContratoBreve[];
  alCambiar: () => void;
  alEditar?: () => void;
}) {
  const puedeMarcar = usePuede("pagos.marcar");
  const [version, setVersion] = useState(0);
  const [compras, setCompras] = useState<CompraConTarjeta[] | null>(null);
  const [pagos, setPagos] = useState<PagoTarjeta[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [registrando, setRegistrando] = useState(false);
  const [asignando, setAsignando] = useState(false);
  const [pagando, setPagando] = useState(false);
  const [cambiandoCuotas, setCambiandoCuotas] = useState<CompraConTarjeta | null>(null);
  const [corrigiendo, setCorrigiendo] = useState<CompraConTarjeta | null>(null);
  const nombre = new Map(contratos.map((c) => [c.id as string, esOficina(c.id) ? "Oficina Central" : c.nombreCorto || c.id]));

  useEffect(() => {
    let vigente = true;
    Promise.all([cargarComprasDeTarjeta(t.id), cargarPagosTarjeta(t.id)])
      .then(([c, p]) => { if (vigente) { setCompras(c); setPagos(p); } })
      .catch((e: unknown) => { if (vigente) setError(mensajeParaPersona(e, "tarjeta de crédito")); });
    return () => { vigente = false; };
  }, [t.id, version]);

  const refrescar = () => { setVersion((v) => v + 1); alCambiar(); };
  async function hacer(accion: () => Promise<void>) {
    setError(null);
    try { await accion(); refrescar(); } catch (e) { setError(mensajeParaPersona(e, "tarjeta de crédito")); }
  }

  const usoPct = t.cupo > 0 ? Math.min(100, Math.round((t.usado / t.cupo) * 100)) : 0;
  const lista = compras ?? [];

  return (
    <>
      <Resumen datos={[
        { etiqueta: "Cupo disponible", valor: formatearMonto(t.disponible), nota: `de ${formatearMonto(t.cupo)} · usado ${usoPct} %`, acento: t.disponible < t.cupo * 0.1 ? "aviso" : "bueno" },
        { etiqueta: "Usado (por pagar al banco)", valor: formatearMonto(t.usado), nota: `Comprado ${formatearMonto(t.comprado)} − pagado ${formatearMonto(t.pagado)}` },
        { etiqueta: "Sin comprobante", valor: String(t.sinComprobante), nota: t.sinComprobante ? "Compras sin N° de documento" : "Todas con documento", acento: t.sinComprobante ? "aviso" : "bueno" },
      ]} />

      <div className="mb-4 flex flex-wrap items-center gap-3 text-sm text-ink-soft">
        <span><strong className="text-ink">{t.nombre}</strong>{t.banco ? ` · ${t.banco}` : ""}{t.ultimosDigitos ? ` · termina en ${t.ultimosDigitos}` : ""} · encargado: {t.encargado}{t.diaCierre ? ` · cierra el día ${t.diaCierre}` : ""}</span>
        {alEditar && <button type="button" onClick={alEditar} className="font-semibold text-cyan-deep hover:underline">Editar tarjeta</button>}
      </div>
      {error && <p role="alert" className="mb-4 rounded-xl bg-peligro-suave px-4 py-3 text-sm text-peligro">{error}</p>}

      <section className="mb-6 rounded-2xl border border-mist-deep bg-white">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-mist px-6 py-4">
          <div>
            <h2 className="font-display text-lg font-semibold text-ink">Compras con la tarjeta</h2>
            <p className="mt-1 text-sm text-ink-soft">Cada una es costo de su contrato en su mes. Montos con IVA (lo que cobra el banco).</p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            {puedeMarcar && <>
              <Boton onClick={() => setRegistrando(true)}>Registrar compra</Boton>
              <button type="button" onClick={() => setAsignando(true)} className="rounded-full border border-mist-deep px-4 py-2 text-sm font-semibold text-ink hover:border-ink">Pasar una compra ya cargada</button>
            </>}
          </div>
        </div>
        {compras === null ? <p className="px-6 py-10 text-center text-sm text-ink-soft">Cargando…</p> : (
          <Tabla filas={lista} claveDe={(c) => c.id} vacio="Todavía no hay compras con esta tarjeta." columnas={[
            { clave: "f", titulo: "Fecha", celda: (c) => formatearFecha(c.fecha) },
            { clave: "d", titulo: "Compra", encabezado: true, celda: (c) => <span>{c.proveedor || "—"}<span className="block text-xs text-ink-soft">{c.detalle || c.id}{c.documento ? ` · doc. ${c.documento}` : ""}</span></span> },
            { clave: "c", titulo: "Centro de costo", celda: (c) => nombre.get(c.contratoId) ?? c.contratoId },
            { clave: "u", titulo: "La usó", celda: (c) => c.usadaPor ?? <span className="text-ink-soft">—</span> },
            { clave: "t", titulo: "Total", derecha: true, celda: (c) => formatearPesos(c.total) },
            {
              clave: "q", titulo: "Cuotas",
              celda: (c) => {
                const cal = calendarioDeCuotas(c.total, c.cuotas, c.fecha, t.diaCierre);
                const quedan = cuotasPendientes(cal, hoyLocal());
                return (
                  <span className="inline-flex flex-col items-start">
                    {c.cuotas > 1
                      ? <span className="whitespace-nowrap tabular-nums">{c.cuotas} × {formatearPesos(cal[cal.length - 1].monto)}</span>
                      : <span className="text-ink-soft">Sin cuotas</span>}
                    {c.cuotas > 1 && (
                      <span className="text-xs text-ink-soft">{quedan.cuotas ? `quedan ${quedan.cuotas} · ${formatearPesos(quedan.monto)}` : "todas cobradas"}</span>
                    )}
                    {puedeMarcar && (
                      <button type="button" onClick={() => setCambiandoCuotas(c)} className="text-xs font-semibold text-cyan-deep hover:underline">Cambiar</button>
                    )}
                  </span>
                );
              },
            },
            {
              clave: "r", titulo: "",
              celda: (c) => (
                <span className="inline-flex flex-wrap items-center gap-2">
                  {!c.documento && <Chip tono="critico">Sin comprobante</Chip>}
                  {puedeMarcar && (
                    <button type="button" onClick={() => setCorrigiendo(c)} className="text-xs font-semibold text-cyan-deep hover:underline">
                      Editar
                    </button>
                  )}
                  {puedeMarcar && (
                    <button type="button" onClick={() => void hacer(() => asignarTarjeta(c.id, null, ""))} className="text-xs font-semibold text-ink-soft hover:text-ink hover:underline">
                      Sacar de la tarjeta
                    </button>
                  )}
                </span>
              ),
            },
          ]} />
        )}
      </section>

      <EstadoDeCuenta tarjeta={t} nombre={nombre} version={version} />

      <section className="rounded-2xl border border-mist-deep bg-white">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-mist px-6 py-4">
          <div>
            <h2 className="font-display text-lg font-semibold text-ink">Pagos del estado de cuenta</h2>
            <p className="mt-1 text-sm text-ink-soft">Lo que se le paga al banco cada mes. No es costo: el costo son las compras.{t.ultimoPago ? ` Último pago: ${formatearFecha(t.ultimoPago)}.` : ""}</p>
          </div>
          {puedeMarcar && <Boton onClick={() => setPagando(true)}>Anotar pago</Boton>}
        </div>
        {pagos === null ? <p className="px-6 py-10 text-center text-sm text-ink-soft">Cargando…</p> : (
          <Tabla filas={pagos} claveDe={(p) => p.id} vacio="Todavía no se anota ningún pago." columnas={[
            { clave: "f", titulo: "Fecha", celda: (p) => formatearFecha(p.fecha) },
            { clave: "p", titulo: "Estado de cuenta", celda: (p) => p.periodo ?? "—" },
            { clave: "r", titulo: "Referencia", celda: (p) => p.referencia ?? "—" },
            { clave: "m", titulo: "Monto", derecha: true, celda: (p) => formatearPesos(p.monto) },
            ...(puedeMarcar ? [{ clave: "x", titulo: "", celda: (p: PagoTarjeta) => <button type="button" onClick={() => void hacer(() => quitarPagoTarjeta(p.id))} className="text-xs font-semibold text-peligro hover:underline">Quitar</button> }] : []),
          ]} />
        )}
      </section>

      {registrando && <CompraNueva tarjeta={t} alCerrar={() => setRegistrando(false)} alGuardado={refrescar} />}
      {asignando && <PasarCompra tarjeta={t} nombre={nombre} alCerrar={() => setAsignando(false)} alGuardado={refrescar} />}
      {pagando && <FormularioPago tarjeta={t} alCerrar={() => setPagando(false)} alGuardado={refrescar} />}
      {corrigiendo && <CorregirCompra compra={corrigiendo} alCerrar={() => setCorrigiendo(null)} alGuardado={refrescar} />}
      {cambiandoCuotas && <CambiarCuotas tarjeta={t} compra={cambiandoCuotas} alCerrar={() => setCambiandoCuotas(null)} alGuardado={refrescar} />}
    </>
  );
}

/* ── El estado de cuenta de un mes: lo que cobra el banco, cuota por cuota ── */

function EstadoDeCuenta({ tarjeta: t, nombre, version }: { tarjeta: Tarjeta; nombre: Map<string, string>; version: number }) {
  const [mes, setMes] = useState(`${hoyLocal().slice(0, 7)}-01`);
  const [cuotas, setCuotas] = useState<CuotaDelMes[] | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let vigente = true;
    cargarEstadoDeCuenta(t.id, mes)
      .then((c) => { if (vigente) { setCuotas(c); setError(null); } })
      .catch((e: unknown) => { if (vigente) setError(mensajeParaPersona(e, "estado de cuenta de la tarjeta")); });
    return () => { vigente = false; };
  }, [t.id, mes, version]);

  const total = (cuotas ?? []).reduce((s, c) => s + c.monto, 0);
  return (
    <section className="mb-6 rounded-2xl border border-mist-deep bg-white">
      <div className="flex flex-wrap items-end justify-between gap-3 border-b border-mist px-6 py-4">
        <div>
          <h2 className="font-display text-lg font-semibold text-ink">Estado de cuenta del mes</h2>
          <p className="mt-1 text-sm text-ink-soft">
            Lo que cobra el banco ese mes: cada compra en cuotas aparece una vez por mes con su cuota.
            {t.diaCierre ? ` Lo comprado después del día ${t.diaCierre} pasa al mes siguiente.` : ""} No es costo: el costo va entero en el mes de la compra.
          </p>
        </div>
        <div className="w-48"><CampoMes etiqueta="Mes" valor={mes} alCambiar={(v) => { if (v) { setMes(v); setCuotas(null); setError(null); } }} /></div>
      </div>
      {error ? <p role="alert" className="px-6 py-6 text-sm text-peligro">{error}</p>
        : cuotas === null ? <p className="px-6 py-10 text-center text-sm text-ink-soft">Cargando…</p> : (
          <>
            <Tabla filas={cuotas} claveDe={(c) => `${c.compraId}|${c.numero}`} vacio="El banco no cobra nada de esta tarjeta ese mes." columnas={[
              { clave: "f", titulo: "Compra del", celda: (c) => formatearFecha(c.fecha) },
              { clave: "d", titulo: "Compra", encabezado: true, celda: (c) => <span>{c.proveedor || "—"}<span className="block text-xs text-ink-soft">{c.detalle || c.compraId}{c.documento ? ` · doc. ${c.documento}` : ""}</span></span> },
              { clave: "c", titulo: "Centro de costo", celda: (c) => nombre.get(c.contratoId) ?? c.contratoId },
              { clave: "u", titulo: "La usó", celda: (c) => c.usadaPor ?? <span className="text-ink-soft">—</span> },
              { clave: "n", titulo: "Cuota", celda: (c) => c.cuotas > 1 ? `${c.numero} de ${c.cuotas}` : <span className="text-ink-soft">Sin cuotas</span> },
              { clave: "m", titulo: "Monto", derecha: true, celda: (c) => formatearPesos(c.monto) },
            ]} />
            {cuotas.length > 0 && (
              <p className="border-t border-mist px-6 py-3 text-right text-sm text-ink-soft">
                Total del mes <span className="ml-2 font-display text-base font-semibold tabular-nums text-ink">{formatearPesos(total)}</span>
              </p>
            )}
          </>
        )}
    </section>
  );
}

/* ── Cambiar las cuotas de una compra de la tarjeta ───────────────────────── */

function CambiarCuotas({ tarjeta, compra, alCerrar, alGuardado }: { tarjeta: Tarjeta; compra: CompraConTarjeta; alCerrar: () => void; alGuardado: () => void }) {
  const f = useFormulario({ cuotas: compra.cuotas });
  const cal = calendarioDeCuotas(compra.total, f.datos.cuotas, compra.fecha, tarjeta.diaCierre);
  function guardar(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    void f.enviar(() => asignarTarjeta(compra.id, tarjeta.id, compra.usadaPor ?? "", f.datos.cuotas), () => { alGuardado(); alCerrar(); });
  }
  return (
    <Dialogo abierto alCerrar={alCerrar} titulo="Cuotas de la compra" descripcion={`${compra.proveedor || compra.id} · ${formatearPesos(compra.total)}. El costo no cambia: va entero en el mes de la compra.`}>
      <form onSubmit={guardar}>
        <Campos>
          <CampoNumero etiqueta="Cuotas" min={1} max={48} {...f.campo("cuotas")} ayuda="1 = sin cuotas." />
          <Ancho><p className="text-sm text-ink-soft">{textoCuotas(cal)}</p></Ancho>
        </Campos>
        <Pie error={f.error} guardando={f.guardando} alCancelar={alCerrar} />
      </form>
    </Dialogo>
  );
}

/** «3 cuotas de $333.334 (la primera) y $333.333, de dic 2026 a feb 2027». */
function textoCuotas(cal: { monto: number; mes: string }[]) {
  if (cal.length <= 1) return "Sin cuotas: el banco la cobra entera en un estado de cuenta.";
  const mes = (m: string) => new Date(`${m}-15T12:00:00`).toLocaleDateString("es-CL", { month: "short", year: "numeric" });
  const primera = cal[0].monto, resto = cal[cal.length - 1].monto;
  const montos = primera === resto ? `de ${formatearPesos(resto)}` : `de ${formatearPesos(resto)} (la primera, ${formatearPesos(primera)})`;
  return `${cal.length} cuotas ${montos}, de ${mes(cal[0].mes)} a ${mes(cal[cal.length - 1].mes)}.`;
}

/* ── La tarjeta ───────────────────────────────────────────────────────────── */

function FormularioTarjeta({ tarjeta, alCerrar, alGuardado }: { tarjeta: Tarjeta | null; alCerrar: () => void; alGuardado: () => void }) {
  const f = useFormulario<DatosTarjeta>({
    nombre: tarjeta?.nombre ?? "Tarjeta empresa", banco: tarjeta?.banco ?? "", ultimosDigitos: tarjeta?.ultimosDigitos ?? "",
    encargado: tarjeta?.encargado ?? "", cupo: tarjeta?.cupo ?? 8_000_000, diaCierre: tarjeta?.diaCierre ?? 0, observaciones: tarjeta?.observaciones ?? "",
  });
  function guardar(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (!f.datos.encargado.trim()) return f.marcarCampo("encargado", "Indica quién está a cargo.");
    if (!(f.datos.cupo > 0)) return f.marcarCampo("cupo", "Indica el cupo.");
    void f.enviar(() => guardarTarjeta(tarjeta?.id ?? null, f.datos), () => { alGuardado(); alCerrar(); });
  }
  return (
    <Dialogo abierto alCerrar={alCerrar} titulo={tarjeta ? "Editar tarjeta" : "Nueva tarjeta"}
      descripcion="Nunca el número completo: basta con los 4 últimos dígitos para reconocerla.">
      <form onSubmit={guardar}>
        <Campos>
          <CampoTexto etiqueta="Nombre" {...f.campo("nombre")} requerido />
          <CampoTexto etiqueta="Banco" {...f.campo("banco")} />
          <CampoTexto etiqueta="Últimos 4 dígitos" {...f.campo("ultimosDigitos")} />
          <CampoTexto etiqueta="Encargado" {...f.campo("encargado")} requerido ayuda="Revisa las compras de todos y paga el estado de cuenta." />
          <CampoDinero etiqueta="Cupo" {...f.campo("cupo")} />
          <CampoNumero etiqueta="Día de cierre" min={0} max={31} {...f.campo("diaCierre")} ayuda="El día en que el banco cierra el estado de cuenta. 0 si no se sabe." />
          <Ancho><CampoTexto etiqueta="Observaciones" {...f.campo("observaciones")} /></Ancho>
        </Campos>
        <Pie error={f.error} guardando={f.guardando} alCancelar={alCerrar} />
      </form>
    </Dialogo>
  );
}

/* ── Registrar una compra: el formulario de Egresos, y queda en la tarjeta ── */

type Apoyo = { compras: Compra[]; contratos: ContratoBreve[]; campos: CampoContrato[]; proveedores: Proveedor[]; categorias: Categoria[] };

async function cargarApoyo(): Promise<Apoyo> {
  const [compras, contratos, campos, proveedores, categorias] = await Promise.all([
    cargarCompras(), cargarContratosBreve(), cargarCampos(), cargarProveedores(), cargarCategorias(),
  ]);
  return { compras: compras.filter((c) => !esOficina(c.contratoId)), contratos, campos, proveedores, categorias };
}

function CompraNueva({ tarjeta, alCerrar, alGuardado }: { tarjeta: Tarjeta; alCerrar: () => void; alGuardado: () => void }) {
  const { estado } = useConsulta<Apoyo>(cargarApoyo);
  const [quien, setQuien] = useState<string | null>(null);
  const [nombreQuien, setNombreQuien] = useState(tarjeta.encargado);
  const [cuotas, setCuotas] = useState(1);
  const [error, setError] = useState<string | null>(null);
  /* Oficina Central no es un contrato: su gasto es un egreso suyo, y desde la 0162
     también puede ir en la tarjeta. */
  const [oficina, setOficina] = useState(false);
  const veOficina = usePuede("oficina_central.ver");
  const enTarjeta = (id: string | undefined, que: string) => {
    if (!id) return alGuardado();
    asignarTarjeta(id, tarjeta.id, quien ?? tarjeta.encargado, cuotas)
      .then(alGuardado)
      .catch((e: unknown) => setError(`${que} quedó guardado, pero no en la tarjeta: ${mensajeParaPersona(e, "tarjeta")}`));
  };

  if (quien === null) {
    return (
      <Dialogo abierto alCerrar={alCerrar} titulo="Compra con la tarjeta" descripcion="Primero, quién usó la tarjeta y en cuántas cuotas. Después se llena la compra como cualquier gasto: contrato, categoría, documento y líneas (una línea puede ser «Activo», y se puede repartir entre contratos).">
        <form onSubmit={(e) => { e.preventDefault(); if (nombreQuien.trim()) setQuien(nombreQuien.trim()); }}>
          <Campos>
            <CampoTexto etiqueta="La usó" valor={nombreQuien} alCambiar={setNombreQuien} requerido />
            <CampoNumero etiqueta="Cuotas" min={1} max={48} valor={cuotas} alCambiar={(v) => setCuotas(Math.min(48, Math.max(1, Math.floor(v) || 1)))}
              ayuda="1 = sin cuotas. El costo va entero en el mes de la compra." />
          </Campos>
          <Pie error={null} guardando={false} alCancelar={alCerrar} textoGuardar="Seguir" />
        </form>
      </Dialogo>
    );
  }
  if (estado.estado !== "listo" || error) {
    return (
      <Dialogo abierto alCerrar={alCerrar} titulo="Compra con la tarjeta">
        <p className={`px-6 py-8 text-sm ${error ? "text-peligro" : "text-ink-soft"}`}>{error ?? (estado.estado === "error" ? estado.mensaje : "Cargando…")}</p>
      </Dialogo>
    );
  }
  const d = estado.datos;
  if (oficina) {
    return <GastoDeOficinaConTarjeta alCerrar={() => { if (!error) alCerrar(); }} alGuardado={(id) => enTarjeta(id, "El gasto de Oficina Central")} />;
  }
  return (
    <FormularioCompra compra={null} compras={d.compras} contratos={d.contratos} campos={d.campos}
      proveedores={d.proveedores} categorias={d.categorias} alCerrar={() => { if (!error) alCerrar(); }}
      alElegirOficina={veOficina ? () => setOficina(true) : undefined}
      alGuardado={(codigo) => enTarjeta(codigo, `La compra ${codigo}`)} />
  );
}

function GastoDeOficinaConTarjeta({ alCerrar, alGuardado }: { alCerrar: () => void; alGuardado: (id?: string) => void }) {
  const { estado } = useConsulta(cargarCatalogoOficina);
  if (estado.estado !== "listo") {
    return (
      <Dialogo abierto alCerrar={alCerrar} titulo="Compra con la tarjeta · Oficina Central">
        <p className="px-6 py-8 text-sm text-ink-soft">{estado.estado === "error" ? estado.mensaje : "Cargando…"}</p>
      </Dialogo>
    );
  }
  return (
    <FormularioOficina registro={null} categoriaInicial="compras" centroInicial={CENTRO_GENERAL} catalogo={estado.datos}
      alCerrar={alCerrar} alGuardado={alGuardado} />
  );
}

/* ── Corregir una compra ya registrada: el mismo formulario con que se cargó ── */

/** La tarjeta, quién la usó y las cuotas no se tocan: el formulario solo guarda la compra. */
function CorregirCompra({ compra, alCerrar, alGuardado }: { compra: CompraConTarjeta; alCerrar: () => void; alGuardado: () => void }) {
  const deOficina = esOficina(compra.contratoId);
  return deOficina
    ? <CorregirGastoDeOficina id={compra.id} alCerrar={alCerrar} alGuardado={alGuardado} />
    : <CorregirCompraDeContrato id={compra.id} alCerrar={alCerrar} alGuardado={alGuardado} />;
}

function CorregirCompraDeContrato({ id, alCerrar, alGuardado }: { id: string; alCerrar: () => void; alGuardado: () => void }) {
  const { estado } = useConsulta<Apoyo>(cargarApoyo);
  const compra = estado.estado === "listo" ? estado.datos.compras.find((c) => c.id === id) ?? null : null;
  if (estado.estado !== "listo" || !compra) {
    return (
      <Dialogo abierto alCerrar={alCerrar} titulo="Corregir la compra">
        <p className="px-6 py-8 text-sm text-ink-soft">
          {estado.estado === "error" ? estado.mensaje : estado.estado === "listo" ? `No encontré la compra ${id}.` : "Cargando…"}
        </p>
      </Dialogo>
    );
  }
  const d = estado.datos;
  return (
    <FormularioCompra compra={compra} compras={d.compras} contratos={d.contratos} campos={d.campos}
      proveedores={d.proveedores} categorias={d.categorias} alCerrar={alCerrar} alGuardado={() => alGuardado()} />
  );
}

async function cargarGastoDeOficina(id: string) {
  const catalogo = await cargarCatalogoOficina();
  const egresos = await cargarEgresosOficina(catalogo);
  return { catalogo, registro: egresos.find((e) => e.id === id) ?? null };
}

function CorregirGastoDeOficina({ id, alCerrar, alGuardado }: { id: string; alCerrar: () => void; alGuardado: () => void }) {
  const { estado } = useConsulta(() => cargarGastoDeOficina(id));
  if (estado.estado !== "listo" || !estado.datos.registro) {
    return (
      <Dialogo abierto alCerrar={alCerrar} titulo="Corregir el gasto · Oficina Central">
        <p className="px-6 py-8 text-sm text-ink-soft">
          {estado.estado === "error" ? estado.mensaje : estado.estado === "listo" ? "No encontré ese gasto de Oficina Central." : "Cargando…"}
        </p>
      </Dialogo>
    );
  }
  const { registro, catalogo } = estado.datos;
  return (
    <FormularioOficina registro={registro} categoriaInicial={registro.categoria} centroInicial={registro.centro_costo} catalogo={catalogo}
      alCerrar={alCerrar} alGuardado={() => alGuardado()} />
  );
}

/* ── Pasar a la tarjeta una compra ya cargada en Egresos ──────────────────── */

function PasarCompra({ tarjeta, nombre, alCerrar, alGuardado }: { tarjeta: Tarjeta; nombre: Map<string, string>; alCerrar: () => void; alGuardado: () => void }) {
  const [texto, setTexto] = useState("");
  const buscado = useRetardado(texto);
  const [lista, setLista] = useState<CompraConTarjeta[] | null>(null);
  const [quien, setQuien] = useState(tarjeta.encargado);
  const [cuotas, setCuotas] = useState(1);
  const [error, setError] = useState<string | null>(null);
  const [pasadas, setPasadas] = useState<Set<string>>(new Set());

  useEffect(() => {
    let vigente = true;
    buscarComprasSinTarjeta(buscado)
      .then((l) => { if (vigente) { setLista(l); setError(null); } })
      .catch((e: unknown) => { if (vigente) setError(mensajeParaPersona(e, "tarjeta")); });
    return () => { vigente = false; };
  }, [buscado]);

  async function pasar(c: CompraConTarjeta) {
    setError(null);
    try {
      await asignarTarjeta(c.id, tarjeta.id, quien, cuotas);
      setPasadas((s) => new Set(s).add(c.id));
      alGuardado();
    } catch (e) {
      setError(mensajeParaPersona(e, "tarjeta"));
    }
  }

  return (
    <Dialogo abierto alCerrar={alCerrar} ancho="max-w-4xl" titulo="Pasar una compra a la tarjeta"
      descripcion="Compras al contado ya cargadas (sin orden de compra y sin pagos anotados). Al pasarlas quedan pagadas con la tarjeta el día de la compra.">
      <div className="px-6 py-4">
        <div className="mb-3 grid gap-3 sm:grid-cols-[1fr_14rem_6rem]">
          <Buscador valor={texto} alCambiar={setTexto} etiqueta="Buscar compras" placeholder="Buscar por proveedor, detalle o documento…" />
          <label className="text-xs text-ink-soft">La usó
            <input value={quien} onChange={(e) => setQuien(e.target.value)} className="mt-1 block w-full rounded-lg border border-mist-deep px-3 py-2 text-sm text-ink" />
          </label>
          <label className="text-xs text-ink-soft">Cuotas
            <input type="number" min={1} max={48} value={cuotas} onChange={(e) => setCuotas(Math.min(48, Math.max(1, Math.floor(Number(e.target.value)) || 1)))}
              className="mt-1 block w-full rounded-lg border border-mist-deep px-3 py-2 text-right text-sm tabular-nums text-ink" />
          </label>
        </div>
        {error && <p role="alert" className="mb-3 rounded-xl bg-peligro-suave px-4 py-3 text-sm text-peligro">{error}</p>}
        {lista === null ? <p className="py-8 text-center text-sm text-ink-soft">Buscando…</p> : (
          <Tabla filas={lista} claveDe={(c) => c.id} vacio="Ninguna compra coincide." columnas={[
            { clave: "f", titulo: "Fecha", celda: (c) => formatearFecha(c.fecha) },
            { clave: "d", titulo: "Compra", encabezado: true, celda: (c) => <span>{c.proveedor || "—"}<span className="block text-xs text-ink-soft">{c.id}{c.documento ? ` · doc. ${c.documento}` : ""}</span></span> },
            { clave: "c", titulo: "Centro de costo", celda: (c) => nombre.get(c.contratoId) ?? c.contratoId },
            { clave: "t", titulo: "Total", derecha: true, celda: (c) => formatearPesos(c.total) },
            { clave: "a", titulo: "", celda: (c) => pasadas.has(c.id) ? <Chip tono="bueno">En la tarjeta</Chip> : <button type="button" onClick={() => void pasar(c)} className="rounded-full border border-mist-deep px-3 py-1 text-xs font-semibold text-ink hover:border-ink">Pasar</button> },
          ]} />
        )}
      </div>
      <div className="flex justify-end border-t border-mist px-6 py-4">
        <button type="button" onClick={alCerrar} className="rounded-full bg-ink px-5 py-2 text-sm font-semibold text-white">Listo</button>
      </div>
    </Dialogo>
  );
}

/* ── Pago del estado de cuenta ────────────────────────────────────────────── */

function FormularioPago({ tarjeta, alCerrar, alGuardado }: { tarjeta: Tarjeta; alCerrar: () => void; alGuardado: () => void }) {
  const hoy = hoyLocal();
  const f = useFormulario({ fecha: hoy, monto: tarjeta.usado, periodo: `${hoy.slice(0, 7)}-01`, referencia: "" });
  function guardar(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (!(f.datos.monto > 0)) return f.marcarCampo("monto", "Indica el monto.");
    void f.enviar(() => registrarPagoTarjeta(tarjeta.id, { ...f.datos, periodo: f.datos.periodo.slice(0, 7) }), () => { alGuardado(); alCerrar(); });
  }
  return (
    <Dialogo abierto alCerrar={alCerrar} titulo="Pago del estado de cuenta"
      descripcion={`Lo que se le pagó al banco. Libera cupo; no es costo. Hoy se deben ${formatearPesos(tarjeta.usado)}.`}>
      <form onSubmit={guardar}>
        <Campos>
          <CampoFecha etiqueta="Fecha del pago" {...f.campo("fecha")} />
          <CampoDinero etiqueta="Monto pagado" {...f.campo("monto")} />
          <CampoMes etiqueta="Estado de cuenta de" {...f.campo("periodo")} />
          <CampoTexto etiqueta="Referencia" {...f.campo("referencia")} ayuda="N° de operación o comprobante del banco." />
        </Campos>
        <Pie error={f.error} guardando={f.guardando} alCancelar={alCerrar} textoGuardar="Anotar pago" />
      </form>
    </Dialogo>
  );
}
