"use client";

import { mensajeParaPersona } from "@/lib/errores";

import { useCallback, useEffect, useState } from "react";
import { Chip } from "./ui/Chip";
import { Dialogo } from "./ui/Formulario";
import { agregarCuotas, cambiarCuota, cargarCuotas, quitarCuota, type Cuota, type CuentaPorPagar } from "@/lib/pagos";
import { formatearFecha, formatearPesos } from "@/lib/formato";

/**
 * Los pagos de una factura en cuotas (acuerdo de pago, 0097).
 *
 * Una factura grande se acuerda con el proveedor en partes —p. ej. 15 M + 15 M +
 * el saldo—. Acá se arma ese plan, se programa cada cuota en una semana de pago
 * y se anota cuándo se transfiere. La factura pasa sola a «pagada» cuando lo
 * pagado completa su total.
 */

const hoy = () => new Date().toISOString().slice(0, 10);
const entero = (v: string) => Math.max(0, Math.round(Number(v.replace(/\D/g, "")) || 0));
const campo = "w-full rounded-lg border border-mist-deep bg-white px-3 py-2 text-sm text-ink outline-none focus:border-cyan focus:ring-2 focus:ring-cyan/20";
const boton = "rounded-full border border-mist-deep px-3.5 py-1.5 text-xs font-semibold text-ink hover:border-ink disabled:opacity-50";
const botonPrimario = "rounded-full bg-cyan-deep px-4 py-2 text-sm font-semibold text-white hover:bg-cyan-hondo disabled:opacity-50";

export function PagosDeFactura({ linea, fechas, umbral, puedeProgramar, puedeMarcar, alCerrar, alCambiar }: {
  linea: CuentaPorPagar;
  /** Desde qué total se ofrece pagar en cuotas (parámetro de la empresa). */
  umbral: number;
  /** Las próximas fechas de pago semanal, para programar cada cuota. */
  fechas: string[];
  puedeProgramar: boolean;
  puedeMarcar: boolean;
  alCerrar: () => void;
  alCambiar: () => void;
}) {
  const compraId = linea.compraId as string;
  const [cuotas, setCuotas] = useState<Cuota[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [trabajando, setTrabajando] = useState(false);
  /** La cuota en la que se está anotando el pago, con lo que se escribe. */
  const [pagando, setPagando] = useState<{ id: string; fecha: string; referencia: string } | null>(null);
  /** Un pago ya anotado que se corrige: monto, fecha o referencia mal escritos. */
  const [corrigiendo, setCorrigiendo] = useState<{ id: string; monto: string; fecha: string; referencia: string } | null>(null);
  const [quitando, setQuitando] = useState<string | null>(null);

  const recargar = useCallback(async () => {
    try {
      setCuotas(await cargarCuotas(compraId));
    } catch (e) {
      setError(mensajeParaPersona(e, "PagosDeFactura"));
    }
  }, [compraId]);
  useEffect(() => {
    let vigente = true;
    cargarCuotas(compraId)
      .then((c) => vigente && setCuotas(c))
      .catch((e) => vigente && setError(mensajeParaPersona(e, "PagosDeFactura")));
    return () => {
      vigente = false;
    };
  }, [compraId]);

  async function hacer(accion: () => Promise<void>) {
    setError(null);
    setTrabajando(true);
    try {
      await accion();
      await recargar();
      alCambiar();
    } catch (e) {
      setError(mensajeParaPersona(e, "PagosDeFactura"));
    } finally {
      setTrabajando(false);
    }
  }

  const lista = cuotas ?? [];
  const pagado = lista.filter((c) => c.fechaPago).reduce((t, c) => t + c.monto, 0);
  const sumaPlan = lista.reduce((t, c) => t + c.monto, 0);
  const saldoDelPlan = linea.total - sumaPlan;
  const faltaPagar = Math.max(linea.total - pagado, 0);
  /* Hay un plan de cuotas si alguna está por pagar; si todo son pagos ya hechos, son abonos sueltos. */
  const conPlan = lista.some((c) => !c.fechaPago);
  const siguiente = lista.length ? Math.max(...lista.map((c) => c.numero)) + 1 : 1;
  /* Un pago ya hecho por fuera (transferencia directa, sin nómina): se anota con
     su monto y su día. Si hay cuotas por pagar, el abono no se suma al plan: se
     ofrece solo mientras lo anotado no pase del total. */
  const puedeAbonar = puedeMarcar && faltaPagar > 0 && sumaPlan < linea.total;

  return (
    <Dialogo abierto alCerrar={alCerrar} ancho="max-w-3xl"
      titulo={linea.documento ? `Pagos de la factura ${linea.documento}` : `Pagos de ${linea.compraId ?? "la compra"}`}
      descripcion={`${linea.proveedor} · ${linea.contrato}`}>
      <div className="px-6 pb-6">
        <dl className="grid grid-cols-3 gap-3 text-sm">
          <Dato etiqueta="Total de la factura" valor={formatearPesos(linea.total)} />
          <Dato etiqueta="Ya pagado" valor={formatearPesos(pagado)} tono="bueno" />
          <Dato etiqueta="Falta pagar" valor={formatearPesos(Math.max(linea.total - pagado, 0))} tono={linea.total - pagado > 0 ? "aviso" : "bueno"} />
        </dl>

        {error && <p role="alert" className="mt-4 rounded-xl bg-peligro-suave px-4 py-3 text-sm text-peligro">{error}</p>}

        {cuotas !== null && lista.length === 0 && linea.estadoDocumento === "pagado" && (
          <p className="mt-4 rounded-xl bg-mist/60 px-4 py-3 text-sm text-ink-soft">
            Se dio por pagada entera{linea.fechaPago ? ` el ${formatearFecha(linea.fechaPago)}` : ""}. Si en realidad se pagó en partes,
            anota cada pago con su día: queda pagada cuando completen el total.
          </p>
        )}

        {cuotas === null ? (
          <p className="mt-6 text-sm text-ink-soft">Cargando…</p>
        ) : lista.length === 0 ? (
          puedeProgramar || puedeMarcar ? (
            <>
              {puedeAbonar && (
                <PagoHecho numero={1} sugerido={faltaPagar} maximo={faltaPagar} trabajando={trabajando}
                  alRegistrar={(c) => hacer(() => agregarCuotas(compraId, [c]))} />
              )}
              {linea.total >= umbral && (
                <PlanNuevo linea={linea} trabajando={trabajando}
                  alCrear={(c) => hacer(() => agregarCuotas(compraId, c))} />
              )}
            </>
          ) : (
            <p className="mt-6 text-sm text-ink-soft">Esta compra no tiene pagos anotados.</p>
          )
        ) : (
          <>
            <ul className="mt-6 flex flex-col gap-2">
              {lista.map((c) => (
                <li key={c.id} className="rounded-xl border border-mist-deep px-4 py-3">
                  <div className="flex flex-wrap items-center justify-between gap-3">
                    <div className="min-w-0">
                      {/* Un pago anotado por fuera no es cuota de un plan: se llama por lo que es. */}
                      <span className="text-sm font-semibold text-ink">{conPlan ? "Cuota" : "Pago"} {c.numero} · {formatearPesos(c.monto)}</span>
                      <span className="ml-2 align-middle">
                        {c.fechaPago ? <Chip tono="bueno">Pagada el {formatearFecha(c.fechaPago)}</Chip> : <Chip tono="aviso">Por pagar</Chip>}
                      </span>
                      <span className="mt-1 block text-xs text-ink-soft">
                        {c.fechaPago
                          ? c.referencia ? `Referencia ${c.referencia}` : "Sin referencia"
                          : c.fechaProgramada ? `Programada para el ${formatearFecha(c.fechaProgramada)}` : "Sin fecha programada"}
                      </span>
                    </div>
                    <div className="flex flex-wrap items-center gap-2">
                      {!c.fechaPago && puedeProgramar && (
                        <select aria-label={`Fecha de la cuota ${c.numero}`} value={c.fechaProgramada ?? ""} disabled={trabajando}
                          onChange={(e) => hacer(() => cambiarCuota(c.id, { fechaProgramada: e.target.value || null }))}
                          className="rounded-lg border border-mist-deep bg-white px-2.5 py-1.5 text-xs text-ink">
                          <option value="">Sin fecha</option>
                          {[...new Set([...(c.fechaProgramada ? [c.fechaProgramada] : []), ...fechas])].sort().map((f) => <option key={f} value={f}>{formatearFecha(f)}</option>)}
                        </select>
                      )}
                      {!c.fechaPago && puedeMarcar && (
                        <button type="button" disabled={trabajando} className={botonPrimario}
                          onClick={() => setPagando({ id: c.id, fecha: hoy(), referencia: "" })}>
                          Registrar pago
                        </button>
                      )}
                      {c.fechaPago && puedeMarcar && (
                        <button type="button" disabled={trabajando} className={boton}
                          onClick={() => setCorrigiendo({ id: c.id, monto: String(c.monto), fecha: c.fechaPago!, referencia: c.referencia })}>
                          Corregir
                        </button>
                      )}
                      {c.fechaPago && puedeMarcar && (
                        <button type="button" disabled={trabajando} className={boton}
                          onClick={() => hacer(() => cambiarCuota(c.id, { fechaPago: null }))}>
                          Deshacer pago
                        </button>
                      )}
                      {/* Un pago ya hecho se quita entero (mal anotado, duplicado); una cuota por pagar, del plan. */}
                      {(c.fechaPago ? puedeMarcar : puedeProgramar) && (
                        quitando === c.id ? (
                          <span className="inline-flex items-center gap-2 text-xs">
                            <button type="button" disabled={trabajando} className="font-semibold text-peligro hover:underline"
                              onClick={() => hacer(async () => { await quitarCuota(c.id); setQuitando(null); })}>Sí, quitar</button>
                            <button type="button" className="text-ink-soft hover:underline" onClick={() => setQuitando(null)}>No</button>
                          </span>
                        ) : (
                          <button type="button" disabled={trabajando} className="text-xs text-ink-soft hover:text-peligro hover:underline" onClick={() => setQuitando(c.id)}>Quitar</button>
                        )
                      )}
                    </div>
                  </div>
                  {pagando?.id === c.id && (
                    <div className="mt-3 grid gap-3 rounded-lg bg-mist/50 p-3 sm:grid-cols-[1fr_1fr_auto] sm:items-end">
                      <label className="text-xs font-semibold text-ink-soft">Fecha de pago
                        <input type="date" value={pagando.fecha} onChange={(e) => setPagando({ ...pagando, fecha: e.target.value })} className={`${campo} mt-1`} />
                      </label>
                      <label className="text-xs font-semibold text-ink-soft">N° de transferencia (opcional)
                        <input type="text" value={pagando.referencia} onChange={(e) => setPagando({ ...pagando, referencia: e.target.value })} className={`${campo} mt-1`} />
                      </label>
                      <div className="flex gap-2">
                        <button type="button" disabled={trabajando || !pagando.fecha} className={botonPrimario}
                          onClick={() => hacer(async () => { await cambiarCuota(c.id, { fechaPago: pagando.fecha, referencia: pagando.referencia }); setPagando(null); })}>
                          Confirmar
                        </button>
                        <button type="button" className={boton} onClick={() => setPagando(null)}>Cancelar</button>
                      </div>
                    </div>
                  )}
                  {corrigiendo?.id === c.id && (
                    <div className="mt-3 grid gap-3 rounded-lg bg-mist/50 p-3 sm:grid-cols-[1fr_1fr_1fr_auto] sm:items-end">
                      <label className="text-xs font-semibold text-ink-soft">Monto pagado
                        <input inputMode="numeric" value={entero(corrigiendo.monto).toLocaleString("es-CL")}
                          onChange={(e) => setCorrigiendo({ ...corrigiendo, monto: e.target.value })} className={`${campo} mt-1`} />
                      </label>
                      <label className="text-xs font-semibold text-ink-soft">Fecha de pago
                        <input type="date" value={corrigiendo.fecha} max={hoy()} onChange={(e) => setCorrigiendo({ ...corrigiendo, fecha: e.target.value })} className={`${campo} mt-1`} />
                      </label>
                      <label className="text-xs font-semibold text-ink-soft">N° de transferencia
                        <input type="text" value={corrigiendo.referencia} onChange={(e) => setCorrigiendo({ ...corrigiendo, referencia: e.target.value })} className={`${campo} mt-1`} />
                      </label>
                      <div className="flex gap-2">
                        <button type="button" disabled={trabajando || !corrigiendo.fecha || entero(corrigiendo.monto) <= 0} className={botonPrimario}
                          onClick={() => {
                            const monto = entero(corrigiendo.monto);
                            // Lo pagado no puede pasar del total: el resto de los pagos más este.
                            if (pagado - c.monto + monto > linea.total) {
                              setError(`Con ${formatearPesos(monto)} lo pagado pasaría del total (${formatearPesos(linea.total)}).`);
                              return;
                            }
                            void hacer(async () => {
                              await cambiarCuota(c.id, { monto, fechaPago: corrigiendo.fecha, referencia: corrigiendo.referencia });
                              setCorrigiendo(null);
                            });
                          }}>
                          Guardar
                        </button>
                        <button type="button" className={boton} onClick={() => setCorrigiendo(null)}>Cancelar</button>
                      </div>
                    </div>
                  )}
                </li>
              ))}
            </ul>

            {conPlan && (
            <p className={`mt-3 text-xs ${saldoDelPlan === 0 ? "text-ink-soft" : "text-alerta"}`}>
              {saldoDelPlan === 0
                ? "Las cuotas suman exactamente el total de la factura."
                : saldoDelPlan > 0
                  ? `Las cuotas suman ${formatearPesos(sumaPlan)}: faltan ${formatearPesos(saldoDelPlan)} por repartir en cuotas.`
                  : `Las cuotas suman ${formatearPesos(sumaPlan)}: pasan del total por ${formatearPesos(-saldoDelPlan)}.`}
            </p>
            )}

            {puedeAbonar && (
              <PagoHecho key={siguiente} numero={siguiente} sugerido={Math.min(faltaPagar, saldoDelPlan)} maximo={Math.min(faltaPagar, saldoDelPlan)}
                trabajando={trabajando} alRegistrar={(c) => hacer(() => agregarCuotas(compraId, [c]))} />
            )}

            {puedeProgramar && saldoDelPlan > 0 && (conPlan || linea.total >= umbral) && (
              <CuotaExtra numero={Math.max(...lista.map((c) => c.numero)) + 1} sugerido={saldoDelPlan} fechas={fechas} trabajando={trabajando}
                alAgregar={(c) => hacer(() => agregarCuotas(compraId, [c]))} />
            )}
          </>
        )}

        <p className="mt-5 text-xs text-ink-soft">
          La factura pasa sola a «pagada» cuando lo pagado completa su total, y mientras tanto sigue por su saldo.
          {linea.total >= umbral ? "" : ` Pagar en cuotas se ofrece desde ${formatearPesos(umbral)}.`}
        </p>
      </div>
    </Dialogo>
  );
}

function Dato({ etiqueta, valor, tono }: { etiqueta: string; valor: string; tono?: "bueno" | "aviso" }) {
  return (
    <div className="rounded-xl border border-mist-deep px-4 py-3">
      <dt className="text-xs font-semibold uppercase tracking-[0.14em] text-ink-soft">{etiqueta}</dt>
      <dd className={`mt-1 font-display text-lg font-semibold ${tono === "bueno" ? "text-exito" : tono === "aviso" ? "text-alerta" : "text-ink"}`}>{valor}</dd>
    </div>
  );
}

/* ── El plan de cuotas, de una vez ────────────────────────────────────────── */

type CuotaNueva = { numero: number; monto: number; fechaProgramada: string | null; fechaPago?: string | null; referencia?: string };

/**
 * «Cuotas de $15.000.000, en 3»: las dos primeras de ese monto y la última por
 * el saldo, que es como se acuerdan. Si alguna ya se pagó, se anota aquí mismo.
 */
function PlanNuevo({ linea, trabajando, alCrear }: {
  linea: CuentaPorPagar;
  trabajando: boolean;
  alCrear: (c: CuotaNueva[]) => void;
}) {
  const total = linea.total;
  const [monto, setMonto] = useState("");
  const [cantidad, setCantidad] = useState("3");
  const [pagadas, setPagadas] = useState("0");
  const [fechaPago, setFechaPago] = useState(hoy());
  const [referencia, setReferencia] = useState("");
  const [error, setError] = useState<string | null>(null);

  const cada = entero(monto);
  const n = Math.min(24, Math.max(2, entero(cantidad)));
  const yaPagadas = Math.min(n - 1, entero(pagadas));

  // Las primeras n−1 por el monto acordado; la última, lo que quede.
  const plan: CuotaNueva[] = [];
  if (cada > 0) {
    let resto = total;
    for (let i = 1; i <= n; i++) {
      const m = i < n ? Math.min(cada, resto) : resto;
      if (m <= 0) break;
      plan.push({ numero: i, monto: m, fechaProgramada: null, fechaPago: i <= yaPagadas ? fechaPago : null, referencia: i <= yaPagadas ? referencia : undefined });
      resto -= m;
    }
  }

  function crear() {
    if (cada <= 0) return setError("Escribe el monto de cada cuota.");
    if (cada >= total) return setError("El monto de la cuota debe ser menor que el total de la factura.");
    if (yaPagadas > 0 && !fechaPago) return setError("Indica la fecha en que se pagaron.");
    setError(null);
    alCrear(plan);
  }

  return (
    <div className="mt-6 rounded-2xl border border-mist-deep p-5">
      <h3 className="font-display text-base font-semibold text-ink">Pagar en cuotas</h3>
      <p className="mt-1 text-sm text-ink-soft">
        Para facturas grandes que se pagan con un acuerdo con el proveedor. Las cuotas son del monto que escribas y la última va por el saldo.
      </p>
      <div className="mt-4 grid gap-3 sm:grid-cols-3">
        <label className="text-xs font-semibold text-ink-soft">Monto de cada cuota
          <input inputMode="numeric" value={monto ? entero(monto).toLocaleString("es-CL") : ""} onChange={(e) => setMonto(e.target.value)} placeholder="15.000.000" className={`${campo} mt-1`} />
        </label>
        <label className="text-xs font-semibold text-ink-soft">Cantidad de cuotas
          <input inputMode="numeric" value={cantidad} onChange={(e) => setCantidad(e.target.value)} className={`${campo} mt-1`} />
        </label>
        <label className="text-xs font-semibold text-ink-soft">Ya pagadas
          <input inputMode="numeric" value={pagadas} onChange={(e) => setPagadas(e.target.value)} className={`${campo} mt-1`} />
        </label>
        {yaPagadas > 0 && (
          <>
            <label className="text-xs font-semibold text-ink-soft sm:col-span-1">Fecha en que se pagaron
              <input type="date" value={fechaPago} onChange={(e) => setFechaPago(e.target.value)} className={`${campo} mt-1`} />
            </label>
            <label className="text-xs font-semibold text-ink-soft sm:col-span-2">N° de transferencia (opcional)
              <input value={referencia} onChange={(e) => setReferencia(e.target.value)} className={`${campo} mt-1`} />
            </label>
          </>
        )}
      </div>

      {plan.length > 0 && (
        <ul className="mt-4 divide-y divide-mist rounded-xl border border-mist-deep text-sm">
          {plan.map((c) => (
            <li key={c.numero} className="flex items-center justify-between px-4 py-2">
              <span className="text-ink">Cuota {c.numero}{c.numero === plan.length && plan.length > 1 ? " · el saldo" : ""}</span>
              <span className="flex items-center gap-3">
                <span className="font-semibold text-ink">{formatearPesos(c.monto)}</span>
                {c.fechaPago ? <Chip tono="bueno">Pagada</Chip> : <Chip tono="aviso">Por pagar</Chip>}
              </span>
            </li>
          ))}
        </ul>
      )}
      {error && <p role="alert" className="mt-3 text-sm text-peligro">{error}</p>}
      <div className="mt-4 flex items-center gap-3">
        <button type="button" disabled={trabajando || plan.length === 0} onClick={crear} className={botonPrimario}>
          {trabajando ? "Guardando…" : "Crear plan de cuotas"}
        </button>
        <span className="text-xs text-ink-soft">Después programas cada cuota en su semana de pago.</span>
      </div>
    </div>
  );
}

/* ── Un pago ya hecho por fuera ───────────────────────────────────────────── */

/**
 * «Pagué el 50 % el 9 y el resto el 10»: cada transferencia directa, sin nómina,
 * se anota con su monto, su día y su comprobante. La compra sigue por su saldo y
 * pasa sola a «pagada» cuando lo anotado completa el total.
 */
function PagoHecho({ numero, sugerido, maximo, trabajando, alRegistrar }: {
  numero: number;
  sugerido: number;
  maximo: number;
  trabajando: boolean;
  alRegistrar: (c: CuotaNueva) => void;
}) {
  const [monto, setMonto] = useState(String(sugerido));
  const [fecha, setFecha] = useState(hoy());
  const [referencia, setReferencia] = useState("");
  const [error, setError] = useState<string | null>(null);
  const m = entero(monto);
  const mitad = Math.round(maximo / 2);

  function registrar() {
    if (m <= 0) return setError("Escribe el monto pagado.");
    if (m > maximo) return setError(`Falta pagar ${formatearPesos(maximo)}: el pago no puede ser mayor.`);
    if (!fecha) return setError("Indica el día en que se pagó.");
    if (fecha > hoy()) return setError("La fecha de pago no puede ser futura.");
    setError(null);
    alRegistrar({ numero, monto: m, fechaProgramada: null, fechaPago: fecha, referencia });
    setReferencia("");
  }

  return (
    <div className="mt-6 rounded-2xl border border-mist-deep p-5">
      <h3 className="font-display text-base font-semibold text-ink">Registrar un pago ya hecho</h3>
      <p className="mt-1 text-sm text-ink-soft">
        Una transferencia hecha directo al proveedor, por el total o por una parte. Anota cada una con su día: la compra queda por su saldo hasta completar el total.
      </p>
      <div className="mt-4 grid gap-3 sm:grid-cols-3">
        <label className="text-xs font-semibold text-ink-soft">Monto pagado
          <input inputMode="numeric" value={m.toLocaleString("es-CL")} onChange={(e) => setMonto(e.target.value)} className={`${campo} mt-1`} />
          <span className="mt-1 flex gap-3 font-normal">
            <button type="button" className="text-cyan-deep hover:underline" onClick={() => setMonto(String(maximo))}>Todo ({formatearPesos(maximo)})</button>
            {maximo > 1 && <button type="button" className="text-cyan-deep hover:underline" onClick={() => setMonto(String(mitad))}>La mitad</button>}
          </span>
        </label>
        <label className="text-xs font-semibold text-ink-soft">Fecha de pago
          <input type="date" value={fecha} max={hoy()} onChange={(e) => setFecha(e.target.value)} className={`${campo} mt-1`} />
        </label>
        <label className="text-xs font-semibold text-ink-soft">N° de transferencia (opcional)
          <input value={referencia} onChange={(e) => setReferencia(e.target.value)} className={`${campo} mt-1`} />
        </label>
      </div>
      {error && <p role="alert" className="mt-3 text-sm text-peligro">{error}</p>}
      <div className="mt-4">
        <button type="button" disabled={trabajando || m <= 0} onClick={registrar} className={botonPrimario}>
          {trabajando ? "Guardando…" : "Registrar pago"}
        </button>
      </div>
    </div>
  );
}

/* ── Una cuota más, a mano ────────────────────────────────────────────────── */

function CuotaExtra({ numero, sugerido, fechas, trabajando, alAgregar }: {
  numero: number;
  sugerido: number;
  fechas: string[];
  trabajando: boolean;
  alAgregar: (c: CuotaNueva) => void;
}) {
  const [monto, setMonto] = useState(String(sugerido));
  const [fecha, setFecha] = useState("");
  return (
    <div className="mt-4 flex flex-wrap items-end gap-3 rounded-xl border border-dashed border-mist-deep p-4">
      <label className="text-xs font-semibold text-ink-soft">Agregar la cuota {numero}
        <input inputMode="numeric" value={entero(monto).toLocaleString("es-CL")} onChange={(e) => setMonto(e.target.value)} className={`${campo} mt-1 w-40`} />
      </label>
      <label className="text-xs font-semibold text-ink-soft">Fecha de pago
        <select value={fecha} onChange={(e) => setFecha(e.target.value)} className={`${campo} mt-1 w-40`}>
          <option value="">Sin fecha</option>
          {fechas.map((f) => <option key={f} value={f}>{formatearFecha(f)}</option>)}
        </select>
      </label>
      <button type="button" disabled={trabajando || entero(monto) <= 0} className={botonPrimario}
        onClick={() => alAgregar({ numero, monto: entero(monto), fechaProgramada: fecha || null })}>
        Agregar
      </button>
    </div>
  );
}
