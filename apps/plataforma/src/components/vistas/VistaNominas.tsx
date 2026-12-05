"use client";

import { useEffect, useMemo, useState } from "react";
import { Chip, type Tono } from "../ui/Chip";
import { Boton } from "../ui/Boton";
import { Buscador, coincide } from "../ui/Buscador";
import { Dialogo } from "../ui/Formulario";
import { Contenido, Encabezado } from "../ui/Vista";
import { FormularioCompra } from "../formularios/FormularioCompra";
import { FormularioReembolso } from "../formularios/FormularioReembolso";
import { CajaChicaNueva, CuentaDePersona, CuentaDeProveedor, rutComoCuenta } from "../nomina/PagoAPersona";
import { useConsulta } from "@/lib/consulta";
import { mensajeParaPersona } from "@/lib/errores";
import { formatearFecha, formatearPesos } from "@/lib/formato";
import { formatearRut } from "@/lib/abastecimiento";
import { cargarProveedores, type Proveedor } from "@/lib/abastecimiento";
import { cargarCampos, type CampoContrato } from "@/lib/campos";
import { cargarCategorias, type Categoria } from "@/lib/categorias";
import { cargarContratosBreve, esOficina, type ContratoBreve } from "@/lib/contratos";
import { cargarCompras, type Compra } from "@/lib/egresos";
import { usePuede } from "@/lib/sesion";
import { cargarCuentasPorPagar, montoAPagar, type CuentaPorPagar } from "@/lib/pagos";
import {
  enChile,
  nombrePorDefecto,
  revisarNomina,
  transferenciasDeLineas,
  type CuentaBancaria,
  type ProblemaNomina,
} from "@/lib/nomina-bch";
import {
  actualizarNomina,
  agregarFondoANomina,
  agregarPagoANomina,
  anularNomina,
  cambiarCuentaDeLinea,
  cambiarMontoDeLinea,
  cargarComprasEnNominas,
  cargarConfigBch,
  correosDelArchivo,
  cargarCuentasBancarias,
  cargarFondos,
  cargarLineasDeNomina,
  cargarNominas,
  crearNomina,
  descargarArchivoNomina,
  eliminarNomina,
  generarArchivoNomina,
  marcarNominaPagada,
  avisarPagoAProveedores,
  cargarAvisosDeNomina,
  type AvisoDeProveedor,
  type ResultadoAviso,
  quitarLineaDeNomina,
  reabrirNomina,
  type ConfigBch,
  type CuentaBancariaFila,
  type EstadoNomina,
  type FondoPorRendir,
  type LineaDeNomina,
  type Nomina,
} from "@/lib/nominas";
import { nombreBanco } from "./VistaCuentasBancarias";

/**
 * Pagos → Nóminas. Reemplaza la planilla «Flujo de pago» + la «Macro BCH»:
 * se juntan los pagos (facturas, cuotas, reembolsos, gastos al contado y
 * fondos por rendir), cada uno a una cuenta confirmada, y la plataforma
 * escribe el TXT del Banco de Chile. Cuando el banco procesa todo, se marca
 * pagada y cada factura queda pagada con esa fecha (0137).
 */

const estados: Record<EstadoNomina, { titulo: string; tono: Tono }> = {
  borrador: { titulo: "Borrador", tono: "neutro" },
  generada: { titulo: "Generada · esperando al banco", tono: "info" },
  pagada: { titulo: "Pagada", tono: "bueno" },
  anulada: { titulo: "Anulada", tono: "critico" },
};

const hoy = () => enChile().hoy;

export function VistaNominas() {
  const lista = useConsulta<Nomina[]>(() => cargarNominas());
  const puedeProgramar = usePuede("pagos.programar");
  const [abierta, setAbierta] = useState<string | null>(null);
  const [creando, setCreando] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function nueva() {
    setCreando(true);
    setError(null);
    try {
      const fecha = hoy();
      const id = await crearNomina(nombrePorDefecto(fecha), fecha);
      lista.recargar();
      setAbierta(id);
    } catch (e) {
      setError(mensajeParaPersona(e, "crear nómina"));
    } finally {
      setCreando(false);
    }
  }

  if (abierta) {
    return <Detalle id={abierta} alVolver={() => { setAbierta(null); lista.recargar(); }} />;
  }

  return (
    <>
      <Encabezado
        titulo="Nóminas de pago"
        descripcion="Junta lo que se paga en un día —facturas, cuotas, reembolsos, gastos al contado y caja chica— y la plataforma escribe el archivo para el Banco de Chile. Cuando el banco procesa todo, la marcas pagada y cada factura queda pagada con esa fecha."
        acciones={puedeProgramar && <Boton onClick={() => void nueva()} cargando={creando} trabajando="Creando…">Nueva nómina</Boton>}
      />
      {error && <p role="alert" className="mb-4 rounded-xl bg-peligro-suave px-4 py-3 text-sm font-medium text-peligro">{error}</p>}
      <Contenido consulta={lista.estado}>
        {(nominas) =>
          nominas.length === 0 ? (
            <p className="rounded-2xl border border-mist-deep bg-white px-6 py-14 text-center text-sm text-ink-soft">
              Todavía no hay nóminas. Crea la primera con «Nueva nómina».
            </p>
          ) : (
            <ul className="divide-y divide-mist rounded-2xl border border-mist-deep bg-white">
              {nominas.map((n) => (
                <li key={n.id}>
                  <button type="button" onClick={() => setAbierta(n.id)}
                    className="flex w-full flex-wrap items-center gap-4 px-5 py-4 text-left hover:bg-mist/50">
                    <span className="min-w-0 flex-1">
                      <span className="block font-semibold text-ink">{n.nombre}</span>
                      <span className="block text-xs text-ink-soft">
                        {n.id} · pago {formatearFecha(n.fechaPago)}
                        {n.transferencias ? ` · ${n.transferencias} transferencia(s)` : ""}
                        {n.pagadaEn ? ` · pagada el ${formatearFecha(n.pagadaEn)}` : ""}
                      </span>
                    </span>
                    <Chip tono={estados[n.estado].tono}>{estados[n.estado].titulo}</Chip>
                    <span className="w-32 text-right font-semibold tabular-nums text-ink">
                      {n.total != null ? formatearPesos(n.total) : "—"}
                    </span>
                  </button>
                </li>
              ))}
            </ul>
          )
        }
      </Contenido>
    </>
  );
}

/* ── Una nómina ───────────────────────────────────────────────────────────── */

type DatosDetalle = {
  nomina: Nomina;
  lineas: LineaDeNomina[];
  cuentas: CuentaBancariaFila[];
  porPagar: CuentaPorPagar[];
  fondos: FondoPorRendir[];
  ocupados: Set<string>;
  config: ConfigBch | null;
  /** Los correos escritos en el archivo ya generado; nulo si aún no hay archivo. */
  correosArchivo: string[] | null;
};

async function cargarDetalle(id: string): Promise<DatosDetalle> {
  const [nominas, lineas, cuentas, porPagar, fondos, ocupados, config] = await Promise.all([
    cargarNominas(200),
    cargarLineasDeNomina(id),
    cargarCuentasBancarias(),
    cargarCuentasPorPagar(),
    cargarFondos(),
    cargarComprasEnNominas(),
    cargarConfigBch(),
  ]);
  const nomina = nominas.find((n) => n.id === id);
  if (!nomina) throw new Error("No se encontró la nómina.");
  const correosArchivo = nomina.archivoNombre ? await correosDelArchivo(id) : null;
  return { nomina, lineas, cuentas, porPagar, fondos, ocupados, config, correosArchivo };
}

const aCuenta = (c: CuentaBancariaFila): CuentaBancaria => ({
  id: c.id,
  titularRut: c.titularRut,
  titularNombre: c.titularNombre,
  banco: c.banco,
  tipoCuenta: c.tipoCuenta,
  numero: c.numero,
});

function Detalle({ id, alVolver }: { id: string; alVolver: () => void }) {
  const { estado, recargar } = useConsulta<DatosDetalle>(() => cargarDetalle(id));
  return (
    <>
      <div className="mb-4">
        <Boton variante="enlace" onClick={alVolver}>← Todas las nóminas</Boton>
      </div>
      <Contenido consulta={estado}>
        {(datos) => <CuerpoDetalle datos={datos} recargar={recargar} alVolver={alVolver} />}
      </Contenido>
    </>
  );
}

function CuerpoDetalle({ datos, recargar, alVolver }: { datos: DatosDetalle; recargar: () => void; alVolver: () => void }) {
  const { nomina, lineas, cuentas, config } = datos;
  const puedeProgramar = usePuede("pagos.programar");
  const puedeMarcar = usePuede("pagos.marcar");
  const editable = nomina.estado === "borrador" && puedeProgramar;

  const [nombre, setNombre] = useState(nomina.nombre);
  const [fecha, setFecha] = useState(nomina.fechaPago);
  const [trabajando, setTrabajando] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [problemasServidor, setProblemasServidor] = useState<ProblemaNomina[]>([]);
  const [dialogo, setDialogo] = useState<"agregar" | "pagada" | "anular" | "gasto" | "caja" | "reembolso" | null>(null);

  const porId = useMemo(() => new Map(cuentas.map((c) => [c.id, c])), [cuentas]);
  const compraPorId = useMemo(() => new Map(datos.porPagar.filter((c) => c.compraId).map((c) => [c.compraId!, c])), [datos.porPagar]);
  const servicioPorId = useMemo(() => new Map(datos.porPagar.filter((c) => c.servicioId).map((c) => [c.servicioId!, c])), [datos.porPagar]);
  const ordenPorId = useMemo(
    () => new Map(datos.porPagar.filter((c) => c.origen === "orden" && c.ordenId).map((c) => [c.ordenId!, c])),
    [datos.porPagar],
  );
  const proveedorDeLinea = (l: LineaDeNomina) =>
    (l.compraId ? compraPorId.get(l.compraId)
      : l.servicioId ? servicioPorId.get(l.servicioId)
      : l.ordenId ? ordenPorId.get(l.ordenId)
      : undefined)?.proveedorId ?? null;

  // La vista previa: las mismas transferencias y revisiones que hará el servidor.
  const vista = useMemo(() => {
    const mapa = new Map(cuentas.map((c) => [c.id, aCuenta(c)]));
    try {
      const transferencias = transferenciasDeLineas(lineas, mapa, {
        tope: config?.tope ?? 5_000_000,
        glosa: config?.glosa ?? "Pago Proveedores",
        correo: config?.correoAviso ?? null,
      });
      const problemas = lineas.length
        ? revisarNomina({ rut: "11111111-1", convenio: config?.convenio ?? "0" }, { nombre, fechaPago: fecha, transferencias }, hoy())
        : [];
      const sinConfirmar = [...new Set(lineas.map((l) => porId.get(l.cuentaId)).filter((c) => c && c.estado !== "confirmada"))]
        .map((c) => ({ fila: null, mensaje: `La cuenta de ${c!.titularNombre} no está confirmada (Cuentas bancarias).` }));
      return { transferencias, problemas: [...sinConfirmar, ...problemas] };
    } catch (e) {
      return { transferencias: [], problemas: [{ fila: null, mensaje: mensajeParaPersona(e, "vista previa nómina") }] };
    }
  }, [lineas, cuentas, config, nombre, fecha, porId]);

  const total = lineas.reduce((t, l) => t + l.monto, 0);

  const [versionAvisos, setVersionAvisos] = useState(0);
  const [resultadosAvisos, setResultadosAvisos] = useState<ResultadoAviso[] | null>(null);

  async function hacer(accion: () => Promise<unknown>, despues?: () => void) {
    setTrabajando(true);
    setError(null);
    try {
      await accion();
      despues?.();
      recargar();
    } catch (e) {
      setError(mensajeParaPersona(e, "nómina"));
    } finally {
      setTrabajando(false);
    }
  }

  async function guardarEncabezado() {
    if (nombre === nomina.nombre && fecha === nomina.fechaPago) return;
    await hacer(() => actualizarNomina(nomina.id, { nombre: nombre.trim(), fechaPago: fecha }));
  }

  async function generar() {
    setProblemasServidor([]);
    await hacer(async () => {
      await guardarEncabezado();
      const r = await generarArchivoNomina(nomina.id);
      if (!r.ok) {
        setProblemasServidor(r.problemas ?? []);
        throw new Error(r.error);
      }
    });
  }

  const sinConvenio = !config;
  const puedeGenerar = editable && lineas.length > 0 && vista.problemas.length === 0 && !sinConvenio;

  return (
    <>
      <Encabezado
        titulo={nomina.nombre}
        descripcion={`${nomina.id} · ${lineas.length} pago(s) en ${vista.transferencias.length} transferencia(s)${
          config?.esPrueba ? " · empresa de prueba: el archivo sale marcado PRUEBA" : ""
        }`}
        acciones={<Chip tono={estados[nomina.estado].tono}>{estados[nomina.estado].titulo}</Chip>}
      />

      {error && <p role="alert" className="mb-4 rounded-xl bg-peligro-suave px-4 py-3 text-sm font-medium text-peligro">{error}</p>}
      {nomina.motivoAnulacion && (
        <p className="mb-4 rounded-xl bg-peligro-suave px-4 py-3 text-sm text-ink">Anulada: {nomina.motivoAnulacion}</p>
      )}

      <div className="mb-5 flex flex-wrap items-end gap-4 rounded-2xl border border-mist-deep bg-white px-5 py-4">
        <label className="flex flex-col gap-1">
          <span className="text-xs font-semibold text-ink-soft">Nombre (máx. 25)</span>
          <input value={nombre} maxLength={25} disabled={!editable} onChange={(e) => setNombre(e.target.value)} onBlur={() => void guardarEncabezado()}
            className="rounded-xl border border-mist-deep px-3 py-2 text-sm disabled:bg-mist/40" />
        </label>
        <label className="flex flex-col gap-1">
          <span className="text-xs font-semibold text-ink-soft">Fecha de pago</span>
          <input type="date" value={fecha} min={editable ? hoy() : undefined} disabled={!editable}
            onChange={(e) => setFecha(e.target.value)} onBlur={() => void guardarEncabezado()}
            className="rounded-xl border border-mist-deep px-3 py-2 text-sm disabled:bg-mist/40" />
        </label>
        <div className="ml-auto text-right">
          <p className="text-xs font-semibold text-ink-soft">Total</p>
          <p className="font-display text-2xl font-semibold tabular-nums text-ink">{formatearPesos(total)}</p>
        </div>
      </div>

      {/* Los pagos */}
      <div className="mb-5 rounded-2xl border border-mist-deep bg-white">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-mist px-5 py-4">
          <p className="font-semibold text-ink">Pagos</p>
          {editable && (
            <div className="flex flex-wrap gap-2">
              <Boton variante="secundario" tamano="chico" onClick={() => setDialogo("gasto")}>Gasto al contado nuevo</Boton>
              <Boton variante="secundario" tamano="chico" onClick={() => setDialogo("reembolso")}>Reembolso nuevo</Boton>
              <Boton variante="secundario" tamano="chico" onClick={() => setDialogo("caja")}>Caja chica nueva</Boton>
              <Boton tamano="chico" onClick={() => setDialogo("agregar")}>Agregar pagos</Boton>
            </div>
          )}
        </div>
        {lineas.length === 0 ? (
          <p className="px-6 py-10 text-center text-sm text-ink-soft">
            Sin pagos todavía. Usa «Agregar pagos» para sumar facturas, cuotas, reembolsos o caja chica.
          </p>
        ) : (
          <ul className="divide-y divide-mist">
            {lineas.map((l) => {
              const c = porId.get(l.cuentaId);
              const opciones = cuentasPara(cuentas, proveedorDeLinea(l), c?.titularRut ?? null);
              return (
                <li key={l.id} className="flex flex-wrap items-center gap-3 px-5 py-3 text-sm">
                  <div className="min-w-0 flex-1">
                    <p className="text-ink">{l.detalle ?? (l.fondoId ? "Fondo por rendir" : l.compraId ?? l.servicioId ?? l.ordenId)}</p>
                    {l.ordenId && (
                      <p className="text-xs text-ink-soft">Se paga antes de la factura: cuando llegue, queda pagada sola.</p>
                    )}
                    {c && (
                      <p className="text-xs text-ink-soft">
                        → {c.titularNombre} · {nombreBanco(c.banco)} {c.numero}
                        {c.estado !== "confirmada" && <span className="ml-1 font-semibold text-alerta">(cuenta por confirmar)</span>}
                      </p>
                    )}
                  </div>
                  {editable && opciones.length > 1 && (
                    <select value={l.cuentaId} onChange={(e) => void hacer(() => cambiarCuentaDeLinea(l.id, e.target.value))}
                      className="max-w-56 rounded-lg border border-mist-deep px-2 py-1 text-xs" aria-label="Cuenta">
                      {opciones.map((o) => <option key={o.id} value={o.id}>{o.titularNombre} · {o.numero}</option>)}
                    </select>
                  )}
                  {/* Un servicio se paga entero: su monto no se toca (0143). */}
                  {editable && !l.cuotaId && !l.fondoId && !l.servicioId ? (
                    <MontoEditable monto={l.monto} alCambiar={(m) => void hacer(() => cambiarMontoDeLinea(l.id, m))} />
                  ) : (
                    <span className="w-32 text-right font-semibold tabular-nums text-ink">{formatearPesos(l.monto)}</span>
                  )}
                  {editable && (
                    <button type="button" onClick={() => void hacer(() => quitarLineaDeNomina(l.id))} disabled={trabajando}
                      className="text-xs font-semibold text-peligro hover:underline">Quitar</button>
                  )}
                </li>
              );
            })}
          </ul>
        )}
      </div>

      {/* Lo que va al banco */}
      {vista.transferencias.length > 0 && (
        <div className="mb-5 rounded-2xl border border-mist-deep bg-white">
          <p className="border-b border-mist px-5 py-4 font-semibold text-ink">Lo que va al banco</p>
          <ul className="divide-y divide-mist">
            {vista.transferencias.map((t, i) => (
              <li key={i} className="flex flex-wrap items-center gap-3 px-5 py-2.5 text-sm">
                <span className="w-8 text-xs tabular-nums text-ink-soft">{String(i + 1).padStart(4, "0")}</span>
                <span className="min-w-0 flex-1">
                  {t.nombre} <span className="text-ink-soft">· {formatearRut(t.rut)} · {nombreBanco(t.banco)} {t.numeroCuenta}</span>
                </span>
                <span className="w-32 text-right font-semibold tabular-nums">{formatearPesos(t.monto)}</span>
              </li>
            ))}
          </ul>
          {config && vista.transferencias.length > new Set(lineas.map((l) => l.cuentaId)).size && (
            <p className="border-t border-mist px-5 py-3 text-xs text-ink-soft">
              Los pagos sobre {formatearPesos(config.tope)} se partieron en varias transferencias: sobre ese monto el banco no procesa.
            </p>
          )}
        </div>
      )}

      {/* Problemas */}
      {(vista.problemas.length > 0 || problemasServidor.length > 0 || sinConvenio) && nomina.estado === "borrador" && (
        <div className="mb-5 rounded-2xl border border-alerta/40 bg-alerta-suave px-5 py-4 text-sm">
          <p className="mb-2 font-semibold text-ink">Antes de generar el archivo:</p>
          <ul className="list-disc pl-5 text-ink">
            {sinConvenio && <li>Faltan los datos del convenio con el banco (Cuentas bancarias → Convenio con el banco).</li>}
            {[...vista.problemas, ...problemasServidor].map((p, i) => <li key={i}>{p.mensaje}</li>)}
          </ul>
        </div>
      )}

      {nomina.estado !== "anulada" && (
        <ComprobantesDelBanco
          correoConvenio={config?.correoAviso ?? null}
          correosArchivo={nomina.estado === "borrador" ? null : datos.correosArchivo}
          esPrueba={Boolean(config?.esPrueba)}
          sePuedeRegenerar={nomina.estado === "generada"}
        />
      )}

      {nomina.estado === "pagada" && (
        <AvisosDePago nominaId={nomina.id} puedeAvisar={puedeMarcar} version={versionAvisos} resultadosPrevios={resultadosAvisos} />
      )}

      {/* Acciones */}
      <div className="flex flex-wrap items-center justify-end gap-2">
        {nomina.estado === "borrador" && puedeProgramar && (
          <>
            <Boton variante="secundario" className="mr-auto" disabled={trabajando}
              onClick={() => void hacer(() => eliminarNomina(nomina.id), alVolver)}>Eliminar borrador</Boton>
            <Boton onClick={() => void generar()} cargando={trabajando} trabajando="Generando…" disabled={!puedeGenerar}>
              Generar archivo para el banco
            </Boton>
          </>
        )}
        {nomina.estado === "generada" && (
          <>
            {puedeProgramar && (
              <>
                <Boton variante="secundario" className="mr-auto" disabled={trabajando} onClick={() => setDialogo("anular")}>Anular</Boton>
                <Boton variante="secundario" disabled={trabajando} onClick={() => void hacer(() => reabrirNomina(nomina.id))}>
                  Reabrir (el banco la rechazó)
                </Boton>
              </>
            )}
            <Boton variante="secundario" disabled={trabajando} onClick={() => void hacer(() => descargarArchivoNomina(nomina.id))}>
              Descargar de nuevo
            </Boton>
            {puedeMarcar && <Boton onClick={() => setDialogo("pagada")} disabled={trabajando}>El banco la procesó: marcar pagada</Boton>}
          </>
        )}
        {nomina.estado === "pagada" && (
          <Boton variante="secundario" disabled={trabajando} onClick={() => void hacer(() => descargarArchivoNomina(nomina.id))}>
            Descargar archivo
          </Boton>
        )}
      </div>

      {nomina.estado === "generada" && (
        <p className="mt-3 text-right text-xs text-ink-soft">
          {nomina.archivoNombre} · súbelo al portal del banco. Mientras no la marques pagada, estos pagos no entran a otra nómina.
        </p>
      )}

      {dialogo === "agregar" && (
        <DialogoAgregar datos={datos} alCerrar={() => setDialogo(null)} alCambiar={recargar} />
      )}
      {dialogo === "gasto" && (
        <GastoAlContado alCerrar={() => setDialogo(null)} alGuardado={() => { setDialogo(null); recargar(); }} />
      )}
      {dialogo === "reembolso" && (
        <ReembolsoNuevo alCerrar={() => setDialogo(null)} alGuardado={() => { setDialogo(null); recargar(); setDialogo("agregar"); }} />
      )}
      {dialogo === "caja" && (
        <CajaChicaDeNomina datos={datos} alCerrar={() => setDialogo(null)} alAgregada={() => { setDialogo(null); recargar(); }} />
      )}
      {dialogo === "pagada" && (
        <DialogoPagada nomina={nomina} alCerrar={() => setDialogo(null)}
          alConfirmar={(f, ref, avisar) => hacer(async () => {
            await marcarNominaPagada(nomina.id, f, ref);
            if (!avisar) return;
            // La nómina ya quedó pagada: si el aviso falla, se reintenta desde el panel.
            try {
              setResultadosAvisos(await avisarPagoAProveedores(nomina.id));
            } catch (e) {
              setResultadosAvisos([{ proveedorId: "", nombre: "Aviso a los proveedores", ok: false, error: mensajeParaPersona(e, "aviso de pago") }]);
            }
            setVersionAvisos((v) => v + 1);
          }, () => setDialogo(null))} />
      )}
      {dialogo === "anular" && (
        <DialogoAnular alCerrar={() => setDialogo(null)}
          alConfirmar={(motivo) => hacer(() => anularNomina(nomina.id, motivo), () => setDialogo(null))} />
      )}
    </>
  );
}

/**
 * Las cuentas que tienen sentido para un pago: las del proveedor y, si no, las
 * del mismo titular. Solo las confirmadas; una por confirmar aparece únicamente
 * si no hay ninguna confirmada (y la nómina no se genera hasta revisarla).
 */
function cuentasPara(cuentas: CuentaBancariaFila[], proveedorId: string | null, titularRut: string | null) {
  const de = (estado: CuentaBancariaFila["estado"]) => {
    const vivas = cuentas.filter((c) => c.estado === estado);
    const delProveedor = proveedorId ? vivas.filter((c) => c.proveedorId === proveedorId) : [];
    if (delProveedor.length) return delProveedor;
    return titularRut ? vivas.filter((c) => c.titularRut === titularRut) : [];
  };
  const confirmadas = de("confirmada");
  return confirmadas.length ? confirmadas : de("por_confirmar");
}

function MontoEditable({ monto, alCambiar }: { monto: number; alCambiar: (m: number) => void }) {
  const [valor, setValor] = useState(String(monto));
  return (
    <input inputMode="numeric" value={valor} aria-label="Monto"
      onChange={(e) => setValor(e.target.value.replace(/[^\d]/g, ""))}
      onBlur={() => { const n = Number(valor); if (n > 0 && n !== monto) alCambiar(n); else setValor(String(monto)); }}
      className="w-32 rounded-lg border border-mist-deep px-2 py-1 text-right text-sm font-semibold tabular-nums" />
  );
}

/* ── Agregar pagos ────────────────────────────────────────────────────────── */

function DialogoAgregar({ datos, alCerrar, alCambiar }: { datos: DatosDetalle; alCerrar: () => void; alCambiar: () => void }) {
  const [texto, setTexto] = useState("");
  const [agregados, setAgregados] = useState<Set<string>>(new Set());
  const [error, setError] = useState<string | null>(null);
  const [eligiendo, setEligiendo] = useState<{ clave: string; opciones: CuentaBancariaFila[]; hacer: (cuentaId: string) => Promise<void> } | null>(null);
  /* Un pago sin proveedor (un reembolso): se le paga a una persona, a la cuenta que se elija o se registre. */
  const [aPersona, setAPersona] = useState<CuentaPorPagar | null>(null);
  /* Un proveedor sin cuenta en el registro: se registra con los datos de su ficha. */
  const [cuentaProveedor, setCuentaProveedor] = useState<CuentaPorPagar | null>(null);
  const orden = datos.lineas.length;

  const pendientes = datos.porPagar.filter(
    (c) =>
      /* Una OC al contado (0144) entra por lo que falta pagarle con IVA, sin esperar la factura. */
      (c.origen === "orden" ? (c.porAnticipar ?? 0) > 0 : (c.compraId || c.servicioId) && c.saldo > 0 && !c.fechaPago) &&
      !datos.ocupados.has(
        c.origen === "orden" ? `orden:${c.ordenId}` : c.servicioId ? `servicio:${c.servicioId}` : `compra:${c.compraId}`,
      ) &&
      !agregados.has(c.id) &&
      coincide(texto, [c.proveedor, c.documento, c.ordenNumero, c.contrato, c.detalle]),
  );
  const fondos = datos.fondos.filter(
    (f) => f.estado === "por_entregar" && !datos.ocupados.has(`fondo:${f.id}`) && !agregados.has(f.id) &&
      coincide(texto, [f.personaNombre, f.concepto]),
  );

  async function agregar(clave: string, opciones: CuentaBancariaFila[], hacer: (cuentaId: string) => Promise<void>) {
    setError(null);
    if (opciones.length === 0) {
      setError("No tiene cuenta bancaria registrada. Agrégala en Pagos → Cuentas bancarias y confírmala.");
      return;
    }
    if (opciones.length > 1) {
      setEligiendo({ clave, opciones, hacer });
      return;
    }
    await ejecutar(clave, () => hacer(opciones[0].id));
  }

  async function ejecutar(clave: string, accion: () => Promise<void>) {
    try {
      await accion();
      setAgregados((s) => new Set(s).add(clave));
      alCambiar();
    } catch (e) {
      setError(mensajeParaPersona(e, "agregar a nómina"));
    }
  }

  return (
    <Dialogo abierto alCerrar={alCerrar} ancho="max-w-3xl" titulo="Agregar pagos"
      descripcion="Lo que se debe y todavía no está en otra nómina. Cada pago va a la cuenta del proveedor; un reembolso, a la cuenta de la persona que eliges.">
      <Buscador valor={texto} alCambiar={setTexto} etiqueta="Buscar" placeholder="Proveedor, factura, OC o contrato" />
      {error && <p role="alert" className="mx-6 mt-4 rounded-xl bg-peligro-suave px-4 py-3 text-sm font-medium text-peligro">{error}</p>}
      <div className="max-h-[55vh] overflow-y-auto px-6 py-4">
        {fondos.length > 0 && (
          <>
            <p className="mb-2 text-xs font-semibold uppercase tracking-wide text-ink-soft">Caja chica por entregar</p>
            <ul className="mb-5 divide-y divide-mist rounded-xl border border-mist">
              {fondos.map((f) => (
                <li key={f.id} className="flex items-center gap-3 px-4 py-2.5 text-sm">
                  <span className="min-w-0 flex-1">{f.concepto} · {f.personaNombre}</span>
                  <span className="font-semibold tabular-nums">{formatearPesos(f.monto)}</span>
                  <Boton tamano="chico" onClick={() => void agregar(f.id,
                    cuentasPara(datos.cuentas.filter((c) => c.proveedorId === null), null, f.personaRut),
                    (cuentaId) => agregarFondoANomina(datos.nomina.id, f, cuentaId, orden + agregados.size))}>Agregar</Boton>
                </li>
              ))}
            </ul>
          </>
        )}
        <p className="mb-2 text-xs font-semibold uppercase tracking-wide text-ink-soft">Por pagar</p>
        {pendientes.length === 0 ? (
          <p className="py-6 text-center text-sm text-ink-soft">Nada pendiente que calce con la búsqueda.</p>
        ) : (
          <ul className="divide-y divide-mist rounded-xl border border-mist">
            {pendientes.slice(0, 80).map((c) => (
              <li key={c.id} className="flex flex-wrap items-center gap-3 px-4 py-2.5 text-sm">
                <span className="min-w-0 flex-1">
                  <span className="block font-semibold text-ink">{c.proveedor}</span>
                  <span className="block text-xs text-ink-soft">
                    {c.origen === "servicio" ? `Servicio · ${c.documento ?? "sin documento"}`
                      : c.origen === "orden" ? `${c.ordenNumero ?? "OC"} · al contado, sin factura (con IVA)`
                      : c.documento ? `Factura ${c.documento}` : c.ordenNumero ?? "Sin documento"} · {c.contrato}
                    {c.cuotas > 0 ? ` · cuota ${c.cuotaNumero} de ${c.cuotas}` : ""}
                    {c.vencimiento ? ` · vence ${formatearFecha(c.vencimiento)}` : ""}
                    {c.estadoDocumento === "retenido" ? " · RETENIDA" : ""}
                  </span>
                </span>
                <span className="font-semibold tabular-nums">{formatearPesos(c.origen === "orden" ? c.porAnticipar ?? 0 : montoAPagar(c))}</span>
                <Boton tamano="chico" onClick={() => c.origen === "servicio" && !c.proveedorId
                  ? setError(`El servicio ${c.servicioId} no tiene proveedor del maestro, y de ahí sale la cuenta. Ábrelo en Egresos → Servicios y elige el proveedor.`)
                  : c.origen === "orden" && !c.proveedorId
                    ? setError(`La orden ${c.ordenNumero} no tiene proveedor del maestro, y de ahí sale la cuenta. Elígelo en la orden.`)
                  : !c.proveedorId
                    ? setAPersona(c)
                    : (() => {
                        // Por proveedor y, si su cuenta se registró sin enlazarlo, por su RUT.
                        const opciones = cuentasPara(datos.cuentas, c.proveedorId, rutComoCuenta(c.rut));
                        // Sin cuenta en el registro: se registra acá, con lo que trae su ficha.
                        if (opciones.length === 0) { setError(null); setCuentaProveedor(c); return; }
                        void agregar(c.id, opciones, (cuentaId) => agregarPagoANomina(datos.nomina.id, c, cuentaId, orden + agregados.size));
                      })()}>Agregar</Boton>
              </li>
            ))}
          </ul>
        )}
      </div>
      <div className="flex justify-end border-t border-mist px-6 py-4">
        <Boton variante="secundario" onClick={alCerrar}>Listo</Boton>
      </div>

      {eligiendo && (
        <Dialogo abierto alCerrar={() => setEligiendo(null)} ancho="max-w-md" titulo="¿A qué cuenta?"
          descripcion="Este proveedor tiene más de una cuenta.">
          <ul className="divide-y divide-mist px-6 py-4">
            {eligiendo.opciones.map((o) => (
              <li key={o.id} className="flex items-center gap-3 py-2.5 text-sm">
                <span className="min-w-0 flex-1">
                  {o.titularNombre}
                  <span className="block text-xs text-ink-soft">{nombreBanco(o.banco)} · {o.numero} · {o.estado === "confirmada" ? "confirmada" : "por confirmar"}</span>
                </span>
                <Boton tamano="chico" onClick={() => { const e = eligiendo; setEligiendo(null); void ejecutar(e.clave, () => e.hacer(o.id)); }}>Esta</Boton>
              </li>
            ))}
          </ul>
        </Dialogo>
      )}

      {cuentaProveedor && cuentaProveedor.proveedorId && (
        <CuentaDeProveedor proveedorId={cuentaProveedor.proveedorId} proveedor={cuentaProveedor.proveedor} rut={cuentaProveedor.rut}
          monto={cuentaProveedor.origen === "orden" ? cuentaProveedor.porAnticipar ?? 0 : montoAPagar(cuentaProveedor)}
          alCerrar={() => setCuentaProveedor(null)}
          alCreada={async (cuentaId) => {
            const c = cuentaProveedor;
            await agregarPagoANomina(datos.nomina.id, c, cuentaId, orden + agregados.size);
            setAgregados((s) => new Set(s).add(c.id));
            setCuentaProveedor(null);
            alCambiar();
          }} />
      )}

      {aPersona && (
        <CuentaDePersona titulo="¿A qué cuenta se le paga?" nombre={aPersona.proveedor} monto={montoAPagar(aPersona)}
          cuentas={datos.cuentas} alCerrar={() => setAPersona(null)}
          alElegir={async (cuentaId) => {
            const c = aPersona;
            await agregarPagoANomina(datos.nomina.id, c, cuentaId, orden + agregados.size);
            setAgregados((s) => new Set(s).add(c.id));
            setAPersona(null);
            alCambiar();
          }} />
      )}
    </Dialogo>
  );
}

/* ── Gasto al contado nuevo: el mismo formulario de Egresos ───────────────── */

type Apoyo = { compras: Compra[]; contratos: ContratoBreve[]; campos: CampoContrato[]; proveedores: Proveedor[]; categorias: Categoria[] };

async function cargarApoyo(): Promise<Apoyo> {
  const [compras, contratos, campos, proveedores, categorias] = await Promise.all([
    cargarCompras(), cargarContratosBreve(), cargarCampos(), cargarProveedores(), cargarCategorias(),
  ]);
  return { compras: compras.filter((c) => !esOficina(c.contratoId)), contratos, campos, proveedores, categorias };
}

function GastoAlContado({ alCerrar, alGuardado }: { alCerrar: () => void; alGuardado: () => void }) {
  const { estado } = useConsulta<Apoyo>(cargarApoyo);
  if (estado.estado !== "listo") {
    return (
      <Dialogo abierto alCerrar={alCerrar} titulo="Gasto al contado nuevo">
        <p className="px-6 py-8 text-sm text-ink-soft">{estado.estado === "error" ? estado.mensaje : "Cargando…"}</p>
      </Dialogo>
    );
  }
  const d = estado.datos;
  return (
    <FormularioCompra compra={null} compras={d.compras} contratos={d.contratos} campos={d.campos}
      proveedores={d.proveedores} categorias={d.categorias} alCerrar={alCerrar} alGuardado={alGuardado} />
  );
}

/* ── Reembolso nuevo: la rendición de Egresos, que queda por devolver ────── */

function ReembolsoNuevo({ alCerrar, alGuardado }: { alCerrar: () => void; alGuardado: () => void }) {
  const { estado } = useConsulta<Apoyo>(cargarApoyo);
  if (estado.estado !== "listo") {
    return (
      <Dialogo abierto alCerrar={alCerrar} titulo="Reembolso nuevo">
        <p className="px-6 py-8 text-sm text-ink-soft">{estado.estado === "error" ? estado.mensaje : "Cargando…"}</p>
      </Dialogo>
    );
  }
  const d = estado.datos;
  /* Sin marcar «ya devuelto», el reembolso queda por pagar: al guardarlo se abre
     «Agregar pagos» para sumarlo a esta nómina con la cuenta de la persona. */
  return (
    <FormularioReembolso compra={null} compras={d.compras} contratos={d.contratos} categorias={d.categorias}
      alCerrar={alCerrar} alGuardado={() => alGuardado()} />
  );
}

/* ── Caja chica nueva, directo a esta nómina ──────────────────────────────── */

function CajaChicaDeNomina({ datos, alCerrar, alAgregada }: { datos: DatosDetalle; alCerrar: () => void; alAgregada: () => void }) {
  const { estado } = useConsulta<ContratoBreve[]>(() => cargarContratosBreve());
  if (estado.estado !== "listo") {
    return (
      <Dialogo abierto alCerrar={alCerrar} titulo="Caja chica nueva">
        <p className="px-6 py-8 text-sm text-ink-soft">{estado.estado === "error" ? estado.mensaje : "Cargando…"}</p>
      </Dialogo>
    );
  }
  return (
    <CajaChicaNueva nominaId={datos.nomina.id} orden={datos.lineas.length} contratos={estado.datos.filter((c) => !esOficina(c.id))}
      cuentas={datos.cuentas} fondos={datos.fondos} alCerrar={alCerrar} alAgregada={alAgregada} />
  );
}

/* ── Marcar pagada y anular ───────────────────────────────────────────────── */

function DialogoPagada({ nomina, alCerrar, alConfirmar }: {
  nomina: Nomina;
  alCerrar: () => void;
  alConfirmar: (fecha: string, referencia: string, avisar: boolean) => Promise<void>;
}) {
  const [fecha, setFecha] = useState(nomina.fechaPago <= hoy() ? nomina.fechaPago : hoy());
  const [referencia, setReferencia] = useState("");
  const [avisar, setAvisar] = useState(true);
  const [trabajando, setTrabajando] = useState(false);
  return (
    <Dialogo abierto alCerrar={alCerrar} ancho="max-w-md" titulo="Marcar la nómina pagada"
      descripcion="Hazlo cuando el banco haya procesado todas las transferencias. Cada factura, cuota y caja chica de la nómina queda pagada con esta fecha.">
      <div className="flex flex-col gap-3 px-6 py-5">
        <label className="flex flex-col gap-1 text-sm">
          <span className="text-xs font-semibold text-ink-soft">Fecha en que el banco pagó</span>
          <input type="date" value={fecha} max={hoy()} onChange={(e) => setFecha(e.target.value)}
            className="rounded-xl border border-mist-deep px-3 py-2" />
        </label>
        <label className="flex flex-col gap-1 text-sm">
          <span className="text-xs font-semibold text-ink-soft">N.º de operación del banco (opcional)</span>
          <input value={referencia} onChange={(e) => setReferencia(e.target.value)} className="rounded-xl border border-mist-deep px-3 py-2" />
        </label>
        <label className="flex items-start gap-2 rounded-xl bg-mist/60 px-3 py-2.5 text-sm">
          <input type="checkbox" checked={avisar} onChange={(e) => setAvisar(e.target.checked)} className="mt-0.5" />
          <span>
            <span className="font-semibold text-ink">Avisar por correo a los proveedores</span>
            <span className="block text-xs text-ink-soft">Cada uno recibe qué se le pagó y a qué cuenta. Tú vas con copia y te responden a ti.</span>
          </span>
        </label>
      </div>
      <div className="flex justify-end gap-2 border-t border-mist px-6 py-4">
        <Boton variante="secundario" onClick={alCerrar} disabled={trabajando}>Cancelar</Boton>
        <Boton cargando={trabajando} disabled={!fecha}
          onClick={async () => { setTrabajando(true); try { await alConfirmar(fecha, referencia, avisar); } finally { setTrabajando(false); } }}>
          Marcar pagada
        </Boton>
      </div>
    </Dialogo>
  );
}

/* ── Aviso de pago a los proveedores (0139) ───────────────────────────────── */

function AvisosDePago({ nominaId, puedeAvisar, version, resultadosPrevios }: {
  nominaId: string;
  puedeAvisar: boolean;
  version: number;
  resultadosPrevios: ResultadoAviso[] | null;
}) {
  const [lista, setLista] = useState<AvisoDeProveedor[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [enviando, setEnviando] = useState(false);
  const [resultados, setResultados] = useState<ResultadoAviso[] | null>(null);
  const [vuelta, setVuelta] = useState(0);

  useEffect(() => {
    let vigente = true;
    cargarAvisosDeNomina(nominaId)
      .then((l) => { if (vigente) { setLista(l); setError(null); } })
      .catch((e) => { if (vigente) setError(mensajeParaPersona(e, "avisos de pago")); });
    return () => { vigente = false; };
  }, [nominaId, version, vuelta]);

  const porAvisar = (lista ?? []).filter((p) => !p.avisado && p.correo);
  const fallidos = (resultados ?? resultadosPrevios ?? []).filter((r) => !r.ok);

  async function avisar() {
    setEnviando(true);
    try {
      setResultados(await avisarPagoAProveedores(nominaId));
    } catch (e) {
      setResultados([{ proveedorId: "", nombre: "Aviso a los proveedores", ok: false, error: mensajeParaPersona(e, "aviso de pago") }]);
    } finally {
      setEnviando(false);
      setVuelta((v) => v + 1);
    }
  }

  if (lista && lista.length === 0 && !error) return null;

  return (
    <div className="mb-5 rounded-2xl border border-mist-deep bg-white">
      <div className="border-b border-mist px-5 py-4">
        <p className="font-semibold text-ink">Aviso de pago a los proveedores</p>
        <p className="mt-0.5 text-xs text-ink-soft">
          Cada proveedor recibe un correo con lo que se le pagó, la fecha y los últimos dígitos de su cuenta. Tú vas con copia y te responden a ti.
        </p>
      </div>
      {error && <p className="px-5 py-4 text-sm text-peligro-fuerte">{error}</p>}
      {!lista && !error && <p className="px-5 py-4 text-sm text-ink-soft">Revisando a quién avisar…</p>}
      {lista && lista.length > 0 && (
        <ul className="divide-y divide-mist">
          {lista.map((p) => (
            <li key={p.proveedorId} className="flex flex-wrap items-center gap-x-4 gap-y-1 px-5 py-3">
              <div className="min-w-0 flex-1">
                <p className="text-sm text-ink">{p.nombre}</p>
                <p className="text-xs text-ink-soft">
                  {p.avisado
                    ? `Avisado a ${p.avisado.para} el ${new Date(p.avisado.en).toLocaleString("es-CL", { timeZone: "America/Santiago", day: "numeric", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit" })}${p.avisado.por ? ` · por ${p.avisado.por}` : ""}`
                    : p.correo ?? "Su ficha no tiene correo: agrégalo en Proveedores para poder avisarle."}
                  {p.transferencias.length > 1 && ` · llega en ${p.transferencias.length} transferencias`}
                </p>
              </div>
              <span className="text-sm font-semibold tabular-nums text-ink">{formatearPesos(p.monto)}</span>
              <Chip tono={p.avisado ? "bueno" : p.correo ? "aviso" : "neutro"}>
                {p.avisado ? "Avisado" : p.correo ? "Por avisar" : "Sin correo"}
              </Chip>
            </li>
          ))}
        </ul>
      )}
      {fallidos.length > 0 && (
        <ul className="mx-5 mb-4 list-disc rounded-xl bg-peligro-suave px-8 py-3 text-sm text-peligro-fuerte">
          {fallidos.map((r, i) => <li key={i}>{r.nombre}: {r.error}</li>)}
        </ul>
      )}
      {puedeAvisar && porAvisar.length > 0 && (
        <div className="flex justify-end border-t border-mist px-5 py-3">
          <Boton onClick={() => void avisar()} cargando={enviando} trabajando="Enviando…">
            Avisar por correo ({porAvisar.length})
          </Boton>
        </div>
      )}
    </div>
  );
}

function DialogoAnular({ alCerrar, alConfirmar }: { alCerrar: () => void; alConfirmar: (motivo: string) => Promise<void> }) {
  const [motivo, setMotivo] = useState("");
  const [trabajando, setTrabajando] = useState(false);
  return (
    <Dialogo abierto alCerrar={alCerrar} ancho="max-w-md" titulo="Anular la nómina"
      descripcion="Sus pagos vuelven a quedar libres para otra nómina. Si el banco la rechazó y la vas a corregir, mejor usa «Reabrir».">
      <div className="px-6 py-5">
        <label className="flex flex-col gap-1 text-sm">
          <span className="text-xs font-semibold text-ink-soft">Motivo</span>
          <input value={motivo} onChange={(e) => setMotivo(e.target.value)} autoFocus className="rounded-xl border border-mist-deep px-3 py-2" />
        </label>
      </div>
      <div className="flex justify-end gap-2 border-t border-mist px-6 py-4">
        <Boton variante="secundario" onClick={alCerrar} disabled={trabajando}>Cancelar</Boton>
        <Boton variante="peligro" cargando={trabajando} disabled={!motivo.trim()}
          onClick={async () => { setTrabajando(true); try { await alConfirmar(motivo); } finally { setTrabajando(false); } }}>
          Anular
        </Boton>
      </div>
    </Dialogo>
  );
}

/**
 * A qué correo manda el banco el comprobante de cada abono (línea 03 del TXT).
 * En borrador: lo que dice el convenio. Generada o pagada: lo que quedó
 * escrito en el archivo, que es lo que el banco realmente recibió.
 */
function ComprobantesDelBanco({ correoConvenio, correosArchivo, esPrueba, sePuedeRegenerar }: {
  correoConvenio: string | null;
  correosArchivo: string[] | null;
  esPrueba: boolean;
  sePuedeRegenerar: boolean;
}) {
  const generado = correosArchivo !== null;
  const correos = correosArchivo ?? (correoConvenio ? [correoConvenio] : []);
  const distinto = sePuedeRegenerar && correoConvenio !== null && !correos.includes(correoConvenio);
  return (
    <div className={`mb-5 rounded-2xl border px-5 py-4 text-sm ${correos.length ? "border-mist-deep bg-white" : "border-alerta/40 bg-alerta-suave"}`}>
      <p className="font-semibold text-ink">Comprobantes del banco</p>
      {correos.length ? (
        <p className="mt-1 text-ink-soft">
          {generado ? "El archivo generado le pide al banco avisar cada abono a " : "Al generar el archivo, el banco avisará cada abono a "}
          <span className="font-semibold text-ink">{correos.join(", ")}</span>.
          {esPrueba && " Empresa de prueba: este archivo no se sube al banco."}
        </p>
      ) : (
        <p className="mt-1 text-ink">
          {generado ? "El archivo generado no lleva correo de aviso: " : "Sin correo de aviso: "}
          el banco no enviará comprobantes de estas transferencias.
        </p>
      )}
      {distinto && (
        <p className="mt-1 text-ink">
          El convenio ahora dice {correoConvenio}: reabre la nómina y genérala de nuevo si quieres que los avisos vayan ahí.
        </p>
      )}
      {!generado && (
        <p className="mt-1 text-xs text-ink-soft">Se cambia en Pagos → Cuentas bancarias → Convenio con el banco.</p>
      )}
    </div>
  );
}
