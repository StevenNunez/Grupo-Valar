"use client";

import { mensajeParaPersona } from "@/lib/errores";

import { useState } from "react";
import { PanelFiniquitos } from "./Finiquitos";
import { Dialogo } from "./ui/Formulario";
import { Contenido } from "./ui/Vista";
import { BotonExcel, BotonImprimir, Impresion } from "./ui/Impresion";
import { descargarExcelCierre, InformeCierreImprimible } from "./InformeCierreImprimible";
import { useConsulta } from "@/lib/consulta";
import {
  cargarCierre,
  cargarDetalleCierre,
  cerrar,
  partesInforme,
  type DetalleCierre,
  type ParteInforme,
  guardarObservacionesCierre,
  reabrir,
  type DatosCierre,
  type TitularCierre,
} from "@/lib/cierre-contrato";
import { formatearFecha, formatearMonto, mesLargo } from "@/lib/formato";
import { usePuede, useUsuario } from "@/lib/sesion";

/**
 * Ficha de cierre económico de un contrato, o de un anexo (que se cierra aparte).
 *
 * Es otra pantalla que la ficha operativa: acá no se mide el mes, se cierra la
 * cuenta. Lo cobrado menos el consumo (finiquitos incluidos) da el resultado, y
 * con los activos que quedaron, la utilidad final. Cerrar solo cambia la vista del
 * contrato: no borra ni mueve ningún registro, y su venta histórica sigue en
 * los informes.
 */

const hoy = () => new Date().toISOString().slice(0, 10);

const claseBoton =
  "rounded-full px-5 py-2.5 text-sm font-semibold transition-colors disabled:cursor-wait disabled:opacity-60";

export function FichaCierre({
  titular,
  alCerrar,
  alCambiar,
}: {
  titular: TitularCierre;
  alCerrar: () => void;
  /** Recarga la lista de contratos cuando el estado cambió. */
  alCambiar: () => void;
}) {
  const { estado, recargar } = useConsulta<DatosCierre>(() => cargarCierre(titular));
  const yaCerrado = titular.cerrado;
  const puedeEditar = usePuede("contratos.editar");
  const [observaciones, setObservaciones] = useState(titular.observaciones);
  const [fecha, setFecha] = useState(titular.cerradoEn ?? hoy());
  const [confirmando, setConfirmando] = useState(false);
  const [trabajando, setTrabajando] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const ejecutar = async (accion: () => Promise<void>, cerrarDespues: boolean) => {
    setTrabajando(true);
    setError(null);
    try {
      await accion();
      alCambiar();
      if (cerrarDespues) alCerrar();
    } catch (e) {
      setError(mensajeParaPersona(e, "FichaCierre"));
    } finally {
      setTrabajando(false);
      setConfirmando(false);
    }
  };

  return (
    <Dialogo
      abierto
      alCerrar={alCerrar}
      ancho="max-w-5xl"
      titulo={yaCerrado ? `Cierre · ${titular.nombre}` : `Cerrar ${titular.que} · ${titular.nombre}`}
      descripcion={`${titular.codigo} · ${titular.cliente}${titular.cerradoEn ? ` · cerrado el ${formatearFecha(titular.cerradoEn)}` : ""}`}
    >
      <div className="px-6 py-6">
        <Contenido consulta={estado}>
          {(d) => (
            <>
              <Cifras d={d} cerrado={yaCerrado} />

              <section className="mt-6" aria-labelledby="cierre-meses">
                <h3 id="cierre-meses" className="text-xs font-semibold uppercase tracking-[0.14em] text-ink-soft">
                  Mes a mes
                </h3>
                {d.meses.length === 0 ? (
                  <p className="mt-2 text-sm text-ink-soft">Este {titular.que} no tiene cobros ni consumo cargados.</p>
                ) : (
                  <div className="mt-2 overflow-x-auto rounded-xl border border-mist-deep">
                    <table className="w-full text-sm">
                      <thead className="bg-mist/50 text-left text-xs text-ink-soft">
                        <tr>
                          <th className="px-4 py-2 font-semibold">Mes</th>
                          <th className="px-4 py-2 text-right font-semibold">Cobrado</th>
                          <th className="px-4 py-2 text-right font-semibold">Consumo</th>
                          <th className="px-4 py-2 text-right font-semibold">Resultado</th>
                        </tr>
                      </thead>
                      <tbody>
                        {d.meses.map((m) => (
                          <tr key={m.periodo} className="border-t border-mist">
                            <td className="px-4 py-2 text-ink">{mesLargo(m.periodo)}</td>
                            <td className="px-4 py-2 text-right tabular-nums text-ink-soft">{formatearMonto(m.venta)}</td>
                            <td className="px-4 py-2 text-right tabular-nums text-ink-soft">{formatearMonto(m.costo)}</td>
                            <td className="px-4 py-2 text-right font-semibold tabular-nums text-ink">
                              {formatearMonto(m.venta - m.costo)}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
              </section>

              <section className="mt-6" aria-labelledby="cierre-finiquitos">
                <h3 id="cierre-finiquitos" className="mb-1 text-xs font-semibold uppercase tracking-[0.14em] text-ink-soft">
                  Finiquitos del {titular.que}
                </h3>
                <p className="mb-3 text-sm text-ink-soft">
                  Ya están dentro del consumo, en Recursos humanos. Si falta uno por pagar, agrégalo como
                  proyectado para que el resultado lo considere antes de cerrar.
                </p>
                <PanelFiniquitos
                  de="contratos"
                  filas={d.listaFiniquitos}
                  contratos={d.contratos}
                  categorias={d.categorias}
                  alCambiar={recargar}
                />
              </section>

              <InformeDelCierre titular={titular} cierre={d} observaciones={observaciones} />

              <section className="mt-6">
                <label htmlFor="cierre-obs" className="text-xs font-semibold uppercase tracking-[0.14em] text-ink-soft">
                  Observaciones del cierre
                </label>
                <textarea
                  id="cierre-obs"
                  rows={3}
                  value={observaciones}
                  disabled={!puedeEditar}
                  onChange={(e) => setObservaciones(e.target.value)}
                  placeholder="Diferencias, antecedentes, acuerdos con el mandante…"
                  className="mt-2 w-full rounded-xl border border-mist-deep bg-white px-4 py-3 text-ink outline-none transition-colors placeholder:text-ink-soft/45 focus:border-cyan focus:ring-2 focus:ring-cyan/20 disabled:bg-mist/50"
                />
              </section>
            </>
          )}
        </Contenido>
      </div>

      <div className="border-t border-mist px-6 py-5">
        {error && (
          <p role="alert" className="mb-4 rounded-xl bg-peligro-suave px-4 py-3 text-sm font-medium text-peligro">
            {error}
          </p>
        )}
        <div className="flex flex-wrap items-center justify-end gap-3">
          {puedeEditar && titular.reabrible && (
            <button
              type="button"
              disabled={trabajando}
              onClick={() => ejecutar(() => reabrir(titular), true)}
              className={`${claseBoton} mr-auto text-peligro hover:bg-peligro-suave`}
            >
              Reabrir {titular.que}
            </button>
          )}
          {puedeEditar && !yaCerrado && (
            <label className="mr-auto flex items-center gap-2 text-sm text-ink-soft">
              Fecha de cierre
              <input
                type="date"
                value={fecha}
                onChange={(e) => setFecha(e.target.value)}
                className="rounded-xl border border-mist-deep bg-white px-3 py-2 text-ink outline-none focus:border-cyan"
              />
            </label>
          )}
          <button
            type="button"
            onClick={alCerrar}
            className={`${claseBoton} border border-mist-deep text-ink-soft hover:border-ink hover:text-ink`}
          >
            Cerrar ventana
          </button>
          {puedeEditar && yaCerrado && (
            <button
              type="button"
              disabled={trabajando}
              onClick={() => ejecutar(() => guardarObservacionesCierre(titular, observaciones), false)}
              className={`${claseBoton} bg-cyan-deep text-white hover:bg-cyan-hondo`}
            >
              {trabajando ? "Guardando…" : "Guardar observaciones"}
            </button>
          )}
          {puedeEditar && !yaCerrado && !confirmando && (
            <button
              type="button"
              onClick={() => setConfirmando(true)}
              className={`${claseBoton} bg-cyan-deep text-white hover:bg-cyan-hondo`}
            >
              Cerrar {titular.que}
            </button>
          )}
          {puedeEditar && !yaCerrado && confirmando && (
            <button
              type="button"
              disabled={trabajando || !fecha}
              onClick={() => ejecutar(() => cerrar(titular, fecha, observaciones), true)}
              className={`${claseBoton} bg-peligro text-white hover:bg-peligro`}
            >
              {trabajando ? "Cerrando…" : "Confirmar: pasa a Cerrados"}
            </button>
          )}
        </div>
        {!yaCerrado && confirmando && (
          <p className="mt-3 text-right text-xs text-ink-soft">
            Sale de los vigentes y del Dashboard operativo, y sus activos pasan a Oficina Central.{" "}
            {titular.anexoId ? "El contrato del que cuelga sigue igual." : "Sus anexos se cierran aparte."} No se borra nada: lo puedes reabrir.
          </p>
        )}
      </div>
    </Dialogo>
  );
}

function Cifras({ d, cerrado }: { d: DatosCierre; cerrado: boolean }) {
  const c = d.cifras;
  const pct = d.rentabilidadPct;
  const activos = c.activosCapitalizados;
  const items: { etiqueta: string; valor: string; nota?: string; clase?: string }[] = [
    { etiqueta: "Venta vigente", valor: c.ventaVigente === null ? "—" : formatearMonto(c.ventaVigente), nota: c.porCobrar === null ? "Sin monto total" : `Por cobrar ${formatearMonto(c.porCobrar)}` },
    { etiqueta: "Cobrado", valor: formatearMonto(c.cobrado), nota: `El mandante pagó ${formatearMonto(c.pagadoMandante)}` },
    {
      etiqueta: "Consumo",
      valor: formatearMonto(c.consumo),
      nota: [
        `Por pagar ${formatearMonto(c.porPagar)}`,
        c.finiquitos > 0 && `incluye ${formatearMonto(c.finiquitos)} en finiquitos`,
        c.reembolsable > 0 && `${formatearMonto(c.reembolsable)} reembolsables aparte`,
      ].filter(Boolean).join(" · "),
    },
    {
      etiqueta: cerrado ? "Utilidad final" : "Utilidad si cierras hoy",
      valor: formatearMonto(d.resultado),
      nota: `Cobrado menos consumo${pct === null ? "" : ` · ${pct.toLocaleString("es-CL")}% de lo cobrado`}${!cerrado && c.porLlegar > 0 ? ` · faltan ${formatearMonto(c.porLlegar)} por cobrar, sin contar` : ""}`,
      clase: d.resultado < 0 ? "text-peligro" : "text-ink",
    },
    {
      etiqueta: "Activos capitalizados",
      valor: formatearMonto(activos.valor),
      nota: activos.sinValor > 0 ? `${activos.sinValor} de ${activos.cantidad} sin valor cargado: no suman` : "A valor de compra",
      clase: activos.sinValor > 0 ? "text-alerta" : "text-ink",
    },
    {
      etiqueta: "Sumando los activos",
      valor: formatearMonto(d.conActivos),
      nota: "Solo como dato: al venderlos pueden dar menos",
      clase: d.conActivos < 0 ? "text-peligro" : "text-ink",
    },
  ];
  return (
    <dl className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
      {items.map((i) => (
        <div key={i.etiqueta} className="rounded-2xl border border-mist-deep bg-white p-4">
          <dt className="text-xs font-semibold uppercase tracking-[0.14em] text-ink-soft">{i.etiqueta}</dt>
          <dd className={`mt-2 font-display text-xl font-semibold tabular-nums ${i.clase ?? "text-ink"}`}>{i.valor}</dd>
          {i.nota && <dd className="mt-1 text-xs text-ink-soft">{i.nota}</dd>}
        </div>
      ))}
    </dl>
  );
}

/**
 * El informe del cierre: lo general va siempre y se suman las partes que se
 * elijan. Se eligen con botones y no con casillas: una casilla cuenta como
 * «cambio sin guardar» para la ventana y la haría preguntar al cerrar.
 */
function InformeDelCierre({ titular, cierre, observaciones }: { titular: TitularCierre; cierre: DatosCierre; observaciones: string }) {
  const usuario = useUsuario();
  const [partes, setPartes] = useState<ParteInforme[]>(partesInforme.map((p) => p.id));
  const [preparando, setPreparando] = useState<"pdf" | "excel" | null>(null);
  const [vista, setVista] = useState<DetalleCierre | null>(null);
  const [error, setError] = useState<string | null>(null);

  const alternar = (p: ParteInforme) =>
    setPartes((ps) => (ps.includes(p) ? ps.filter((x) => x !== p) : partesInforme.map((x) => x.id).filter((x) => x === p || ps.includes(x))));

  const preparar = async (como: "pdf" | "excel") => {
    setPreparando(como);
    setError(null);
    try {
      const detalle = await cargarDetalleCierre(titular, partes, cierre.listaFiniquitos);
      if (como === "pdf") setVista(detalle);
      else descargarExcelCierre({ titular, cierre, detalle, partes, observaciones });
    } catch (e) {
      setError(mensajeParaPersona(e, "InformeDelCierre"));
    } finally {
      setPreparando(null);
    }
  };

  return (
    <section className="mt-6 rounded-2xl border border-mist-deep bg-mist/30 p-5" aria-labelledby="cierre-informe">
      <h3 id="cierre-informe" className="text-xs font-semibold uppercase tracking-[0.14em] text-ink-soft">
        Informe del cierre
      </h3>
      <p className="mt-1 text-sm text-ink-soft">
        Lo general (resultado, mes a mes y observaciones) va siempre. Suma las partes que necesites; cada una trae sus totales y cada documento.
      </p>
      <div className="mt-3 flex flex-wrap gap-2" role="group" aria-label="Partes del informe">
        {partesInforme.map((p) => {
          const elegida = partes.includes(p.id);
          return (
            <button
              key={p.id}
              type="button"
              aria-pressed={elegida}
              title={p.descripcion}
              onClick={() => alternar(p.id)}
              className={`rounded-full border px-4 py-2 text-sm font-semibold transition-colors ${
                elegida ? "border-cyan-deep bg-cyan-deep text-white" : "border-mist-deep bg-white text-ink-soft hover:border-ink hover:text-ink"
              }`}
            >
              {elegida ? "✓ " : ""}
              {p.titulo}
            </button>
          );
        })}
      </div>
      <div className="mt-4 flex flex-wrap items-center gap-2">
        <BotonImprimir onClick={() => void preparar("pdf")}>{preparando === "pdf" ? "Preparando…" : "Informe PDF"}</BotonImprimir>
        <BotonExcel onClick={() => void preparar("excel")} disabled={preparando !== null} />
      </div>
      {error && (
        <p role="alert" className="mt-3 rounded-xl bg-peligro-suave px-4 py-3 text-sm font-medium text-peligro">
          {error}
        </p>
      )}

      {vista && (
        <Impresion titulo={`Vista previa del informe de cierre · ${titular.nombre}`} alCerrar={() => setVista(null)}>
          <InformeCierreImprimible
            titular={titular}
            cierre={cierre}
            detalle={vista}
            partes={partes}
            observaciones={observaciones}
            emitidoPor={usuario.nombre}
          />
        </Impresion>
      )}
    </section>
  );
}
