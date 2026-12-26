"use client";

import { CifraInforme as Cifra, HojaInforme, hoyIso, porcentajeDe, TituloInforme as Titulo } from "./ui/PiezasInforme";
import { causalesFiniquito, type Finiquito } from "@/lib/finiquitos";
import type { CostoPersonal } from "@/lib/egresos";
import { motivosHhExtra } from "@/lib/haberes";
import { formatearFecha, formatearNumero, formatearPesos, mesLargo } from "@/lib/formato";

/**
 * El informe de Personal, listo para imprimir o guardar como PDF.
 *
 * Responde "¿cuánto nos costó el personal de Carpas, mes a mes, y por qué?":
 * haberes y aporte patronal, la parada de planta (lo único extraordinario), en
 * qué se fueron las horas extra, los otros haberes y los finiquitos del período.
 * Sale con los filtros puestos en pantalla, como el de Compras y Servicios.
 *
 * Los finiquitos van aparte de la nómina del mes, con su propio total. En el
 * contrato suman a Recursos humanos (0170).
 */

export type RegistroInforme = CostoPersonal & { unidad: string };
export type FiniquitoInforme = Finiquito & { unidad: string };

/** Solo la parada de planta es extraordinaria; el resto de las HH extra es ordinario. */
export const costoParadaDe = (f: CostoPersonal) => Math.min(f.montosHh.monto_hh_parada_planta, f.horasExtraMonto);

export function InformePersonalImprimible({
  registros,
  finiquitos,
  unidad,
  periodo,
  filtros,
  emitidoPor,
}: {
  registros: RegistroInforme[];
  finiquitos: FiniquitoInforme[];
  unidad: string;
  periodo: string;
  filtros: string | null;
  emitidoPor: string;
}) {
  return (
    <HojaInforme titulo="PERSONAL" unidad={unidad} periodo={periodo} origen="Personal" emitidoPor={emitidoPor}>
      <p className="mt-4 text-xs text-ink-soft">
        {registros.length} {registros.length === 1 ? "registro de nómina" : "registros de nómina"} (contrato y mes)
        {filtros ? ` · ${filtros}` : ""} · Los finiquitos van aparte de la nómina · Emitido el {formatearFecha(hoyIso())} por {emitidoPor}
      </p>

      <CuerpoInformePersonal registros={registros} finiquitos={finiquitos} />
    </HojaInforme>
  );
}

/**
 * Lo de adentro de la hoja: resumen, mes a mes, HH extra, otros haberes y
 * finiquitos. Lo usa también el informe de cierre del contrato (sueldos).
 */
export function CuerpoInformePersonal({
  registros,
  finiquitos,
  tituloFiniquitos = "Finiquitos, aparte de la nómina",
}: {
  registros: RegistroInforme[];
  finiquitos: FiniquitoInforme[];
  tituloFiniquitos?: string;
}) {
  const suma = (ls: CostoPersonal[], v: (f: CostoPersonal) => number) => ls.reduce((t, f) => t + v(f), 0);
  const costo = suma(registros, (f) => f.costoTotal);
  const parada = suma(registros, costoParadaDe);
  const horas = suma(registros, (f) => f.horasHombre);
  const totalFiniquitos = finiquitos.reduce((t, f) => t + f.total, 0);
  const ultimoMes = registros.reduce<string | null>((u, f) => (u === null || f.periodo > u ? f.periodo : u), null);
  const dotacion = suma(registros.filter((f) => f.periodo === ultimoMes), (f) => f.dotacion);

  const meses = [...new Set(registros.map((f) => f.periodo.slice(0, 7)))].sort();
  const porMes = meses.map((m) => ({ nombre: mesLargo(`${m}-01`), ls: registros.filter((f) => f.periodo.startsWith(m)) }));
  const unidades = [...new Set(registros.map((f) => f.unidad))].sort((a, b) => a.localeCompare(b, "es"));
  const variasUnidades = new Set([...registros, ...finiquitos].map((f) => f.unidad)).size > 1;
  const porUnidad = unidades.map((u) => ({ nombre: u, ls: registros.filter((f) => f.unidad === u) }));

  const horasDe: Record<string, (f: CostoPersonal) => number> = {
    hh_reemplazo: (f) => f.hhReemplazo,
    hh_parada_planta: (f) => f.hhParadaPlanta,
    hh_feriado_compensado: (f) => f.hhFeriadoCompensado,
    hh_apoyo_oficina: (f) => f.hhApoyoOficina,
    hh_otras: (f) => f.hhOtras,
  };
  const motivos = motivosHhExtra
    .map((m) => ({ titulo: m.titulo, horas: suma(registros, horasDe[m.horas]), costo: suma(registros, (f) => f.montosHh[m.monto]) }))
    .filter((m) => m.horas > 0 || m.costo > 0);
  const costoHhExtra = suma(registros, (f) => f.horasExtraMonto);
  const horasExtra = suma(registros, (f) => f.horasExtraCantidad);

  const otros = new Map<string, number>();
  for (const f of registros) for (const o of f.otrosHaberesDetalle) otros.set(o.concepto || "Sin detalle", (otros.get(o.concepto || "Sin detalle") ?? 0) + o.monto);
  const sinDetalle = suma(registros, (f) => f.otrosHaberes) - [...otros.values()].reduce((t, v) => t + v, 0);
  if (sinDetalle > 0) otros.set("Sin detalle", (otros.get("Sin detalle") ?? 0) + sinDetalle);
  const otrosHaberes = [...otros.entries()].sort((a, b) => b[1] - a[1]);

  return (
    <>
      <section className="mt-6">
        <Titulo>Resumen</Titulo>
        <div className="mt-3 grid grid-cols-4 gap-4 border-y border-mist-deep py-4">
          <Cifra etiqueta="Costo de personal" valor={formatearPesos(costo)} nota={`Haberes ${formatearPesos(suma(registros, (f) => f.remuneraciones))} · aporte ${formatearPesos(suma(registros, (f) => f.aportePatronal))}`} />
          <Cifra etiqueta="Parada de planta" valor={formatearPesos(parada)} nota={`Extraordinario · ordinario ${formatearPesos(costo - parada)}`} />
          <Cifra etiqueta="Horas hombre" valor={formatearNumero(horas)} nota={horas > 0 ? `${formatearPesos(Math.round(costo / horas))} por hora` : undefined} />
          <Cifra etiqueta="Dotación" valor={formatearNumero(dotacion)} nota={ultimoMes ? `En ${mesLargo(ultimoMes)}` : "Sin registros"} />
        </div>
        {finiquitos.length > 0 && (
          <p className="mt-3 text-xs text-ink-soft">
            Finiquitos del período: {formatearPesos(totalFiniquitos)} ({finiquitos.length}), aparte de la nómina. Con ellos, el gasto en recursos humanos es {formatearPesos(costo + totalFiniquitos)}.
          </p>
        )}
      </section>

      {registros.length > 0 && (
        <section className="mt-7">
          <Titulo>Mes a mes</Titulo>
          <TablaNomina grupos={porMes} etiqueta="Mes" />
        </section>
      )}

      {porUnidad.length > 1 && (
        <section className="mt-7">
          <Titulo>Por contrato</Titulo>
          <TablaNomina grupos={porUnidad} etiqueta="Contrato" />
        </section>
      )}

      {motivos.length > 0 && (
        <section className="mt-7">
          <Titulo>Horas extra por motivo</Titulo>
          <table className="mt-3 w-full border-collapse text-sm">
            <thead>
              <tr className="border-b-2 border-ink text-left text-[10px] font-semibold uppercase tracking-[0.1em]">
                <th className="py-2">Motivo</th>
                <th className="py-2 text-right">Horas</th>
                <th className="py-2 text-right">Costo</th>
                <th className="py-2 text-right">% del costo HH extra</th>
              </tr>
            </thead>
            <tbody>
              {motivos.map((m) => (
                <tr key={m.titulo} className="border-b border-mist">
                  <td className="py-1.5 pr-3">{m.titulo}</td>
                  <td className="py-1.5 text-right tabular-nums">{formatearNumero(m.horas)}</td>
                  <td className="py-1.5 text-right tabular-nums">{formatearPesos(m.costo)}</td>
                  <td className="py-1.5 text-right font-semibold tabular-nums">{porcentajeDe(m.costo, costoHhExtra)}</td>
                </tr>
              ))}
              <tr className="border-t-2 border-ink font-semibold">
                <td className="py-2">Total</td>
                <td className="py-2 text-right tabular-nums">{formatearNumero(horasExtra)}</td>
                <td className="py-2 text-right tabular-nums">{formatearPesos(costoHhExtra)}</td>
                <td />
              </tr>
            </tbody>
          </table>
        </section>
      )}

      {otrosHaberes.length > 0 && (
        <section className="mt-7">
          <Titulo>Otros haberes</Titulo>
          <table className="mt-3 w-full border-collapse text-sm">
            <tbody>
              {otrosHaberes.map(([concepto, monto]) => (
                <tr key={concepto} className="border-b border-mist">
                  <td className="py-1.5 pr-3">{concepto}</td>
                  <td className="py-1.5 text-right tabular-nums">{formatearPesos(monto)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </section>
      )}

      {finiquitos.length > 0 && (
        /* Un div: al imprimir, una section no se parte entre hojas. */
        <div className="mt-7">
          <Titulo>{tituloFiniquitos}</Titulo>
          <table className="mt-3 w-full border-collapse text-[11px]">
            <thead>
              <tr className="border-b-2 border-ink text-left text-[9px] font-semibold uppercase tracking-[0.1em]">
                <th className="py-1.5 pr-2">Trabajador</th>
                <th className="py-1.5 pr-2">Causal</th>
                <th className="py-1.5 pr-2">Pago</th>
                <th className="py-1.5 pl-2 text-right">Años de servicio</th>
                <th className="py-1.5 pl-2 text-right">Aviso</th>
                <th className="py-1.5 pl-2 text-right">Feriado</th>
                <th className="py-1.5 pl-2 text-right">Otros</th>
                <th className="py-1.5 pl-2 text-right">Total</th>
              </tr>
            </thead>
            <tbody>
              {[...finiquitos].sort((a, b) => a.periodo.localeCompare(b.periodo)).map((f) => (
                <tr key={f.id} className="border-b border-mist align-top">
                  <td className="py-1.5 pr-2">
                    <span className="block font-semibold">{f.trabajador}</span>
                    <span className="block text-ink-soft">
                      {[f.rut, f.cargo, variasUnidades ? f.unidad : null].filter(Boolean).join(" · ")}
                    </span>
                    {f.conReserva && <span className="block font-semibold text-peligro">Con reserva de derechos{f.reservaDetalle ? `: ${f.reservaDetalle}` : ""}</span>}
                  </td>
                  <td className="py-1.5 pr-2 text-ink-soft">{causalesFiniquito.find((c) => c.id === f.causal)?.titulo ?? "—"}</td>
                  <td className="whitespace-nowrap py-1.5 pr-2 text-ink-soft">{f.estado === "proyectado" ? `Proyectado, ${mesLargo(f.periodo)}` : f.fechaPago ? formatearFecha(f.fechaPago) : mesLargo(f.periodo)}</td>
                  <td className="whitespace-nowrap py-1.5 pl-2 text-right tabular-nums">{formatearPesos(f.indemnizacionAnios)}</td>
                  <td className="whitespace-nowrap py-1.5 pl-2 text-right tabular-nums">{formatearPesos(f.indemnizacionAviso)}</td>
                  <td className="whitespace-nowrap py-1.5 pl-2 text-right tabular-nums">{formatearPesos(f.feriadoProporcional)}</td>
                  <td className="whitespace-nowrap py-1.5 pl-2 text-right tabular-nums">{formatearPesos(f.otrosMontos)}</td>
                  <td className="whitespace-nowrap py-1.5 pl-2 text-right font-semibold tabular-nums">{formatearPesos(f.total)}</td>
                </tr>
              ))}
              <tr className="border-t-2 border-ink font-semibold">
                <td className="py-2" colSpan={7}>Total finiquitos</td>
                <td className="whitespace-nowrap py-2 pl-2 text-right tabular-nums">{formatearPesos(totalFiniquitos)}</td>
              </tr>
            </tbody>
          </table>
        </div>
      )}
    </>
  );
}

/** La nómina sumada por mes o por contrato: de qué se compone el costo. */
function TablaNomina({ grupos, etiqueta }: { grupos: { nombre: string; ls: CostoPersonal[] }[]; etiqueta: string }) {
  const s = (ls: CostoPersonal[], v: (f: CostoPersonal) => number) => ls.reduce((t, f) => t + v(f), 0);
  const columnas: { titulo: string; valor: (ls: CostoPersonal[]) => string; fuerte?: boolean }[] = [
    // La dotación no se suma entre meses: es la del último mes del grupo.
    {
      titulo: "Dot.",
      valor: (ls) => {
        const u = ls.reduce((m, f) => (f.periodo > m ? f.periodo : m), "");
        return formatearNumero(s(ls.filter((f) => f.periodo === u), (f) => f.dotacion));
      },
    },
    { titulo: "HH", valor: (ls) => formatearNumero(s(ls, (f) => f.horasHombre)) },
    { titulo: "Imponible", valor: (ls) => formatearPesos(s(ls, (f) => f.sueldoBruto)) },
    { titulo: "HH extra", valor: (ls) => formatearPesos(s(ls, (f) => f.horasExtraMonto)) },
    { titulo: "No imp.", valor: (ls) => formatearPesos(s(ls, (f) => f.totalNoImponible)) },
    { titulo: "Otros", valor: (ls) => formatearPesos(s(ls, (f) => f.otrosHaberes)) },
    { titulo: "Haberes", valor: (ls) => formatearPesos(s(ls, (f) => f.remuneraciones)) },
    { titulo: "Aporte", valor: (ls) => formatearPesos(s(ls, (f) => f.aportePatronal)) },
    { titulo: "Costo total", valor: (ls) => formatearPesos(s(ls, (f) => f.costoTotal)), fuerte: true },
  ];
  const todos = grupos.flatMap((g) => g.ls);
  return (
    <table className="mt-3 w-full border-collapse text-[11px]">
      <thead>
        <tr className="border-b-2 border-ink text-left text-[9px] font-semibold uppercase tracking-[0.1em]">
          <th className="py-1.5 pr-2">{etiqueta}</th>
          {columnas.map((c) => (
            <th key={c.titulo} className="py-1.5 pl-2 text-right">{c.titulo}</th>
          ))}
        </tr>
      </thead>
      <tbody>
        {grupos.map((g) => (
          <tr key={g.nombre} className="border-b border-mist">
            <td className="py-1.5 pr-2">{g.nombre}</td>
            {columnas.map((c) => (
              <td key={c.titulo} className={`whitespace-nowrap py-1.5 pl-2 text-right tabular-nums ${c.fuerte ? "font-semibold" : ""}`}>{c.valor(g.ls)}</td>
            ))}
          </tr>
        ))}
        {grupos.length > 1 && (
          <tr className="border-t-2 border-ink font-semibold">
            <td className="py-2 pr-2">Total</td>
            {columnas.map((c) => (
              <td key={c.titulo} className="whitespace-nowrap py-2 pl-2 text-right tabular-nums">{c.titulo === "Dot." ? "" : c.valor(todos)}</td>
            ))}
          </tr>
        )}
      </tbody>
    </table>
  );
}
