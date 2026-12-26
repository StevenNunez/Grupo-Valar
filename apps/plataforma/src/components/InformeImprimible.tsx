"use client";

import { CifraInforme, HojaInforme, TituloInforme, hoyIso, porcentajeDe } from "./ui/PiezasInforme";
import { partesDelConsumo, quedaDe, resultadoDe, textoUtilidadPct, tituloUtilidad, utilidadDe, type FilaCifras, type Unidad } from "@/lib/cifras";
import { formatearFecha, formatearPesos, mesLargo } from "@/lib/formato";
import type { MesOficina } from "@/lib/oficina-resumen";

/**
 * El Dashboard en papel: las mismas cifras y las mismas secciones que la
 * pantalla, con los filtros que estaban puestos.
 */
export function InformeImprimible({
  contratos,
  anexos,
  filas,
  mes,
  tendencia,
  oficina,
  alcance,
  emitidoPor,
  conActivos,
}: {
  contratos: Unidad[];
  anexos: Unidad[];
  filas: FilaCifras[];
  mes: string | null;
  tendencia: { periodo: string; consumo: number }[];
  oficina: MesOficina | null;
  /** Qué se está mirando: "Todos los contratos en curso". */
  alcance: string;
  /** Si la utilidad suma los activos, como se está mirando. */
  conActivos: boolean;
  emitidoPor: string;
}) {
  const visibles = [...contratos, ...anexos];
  const r = resultadoDe(visibles, filas, mes);
  const total = resultadoDe(visibles, filas);
  const todoCerrado = visibles.every((u) => u.cerrado);
  const aLaFecha = mes ? "A la fecha" : undefined;
  const totalTendencia = tendencia.reduce((t, m) => t + m.consumo, 0);

  return (
    <HojaInforme titulo="CONTROL DE GESTIÓN" unidad={alcance} periodo={mes ? mesLargo(mes) : `A la fecha, ${formatearFecha(hoyIso())}`} origen="Ingresos y Egresos" emitidoPor={emitidoPor}>
      <p className="mt-4 text-xs text-ink-soft">
        Cifras netas de IVA · Emitido el {formatearFecha(hoyIso())} por {emitidoPor}
      </p>

      {visibles.length > 0 && (
        <>
          <section className="mt-6 grid grid-cols-3 gap-x-4 gap-y-5">
            <CifraInforme etiqueta="Venta vigente" valor={r.ventaVigente === null ? "—" : formatearPesos(r.ventaVigente)} nota={aLaFecha ?? (r.adicionales !== 0 ? `Incluye ${formatearPesos(r.adicionales)} de adicionales` : undefined)} />
            <CifraInforme etiqueta={mes ? "Cobrado en el mes" : "Cobrado"} valor={formatearPesos(r.cobrado)} nota={`El mandante pagó ${formatearPesos(r.pagadoMandante)}`} />
            <CifraInforme etiqueta="Por cobrar" valor={r.porCobrar === null ? "—" : formatearPesos(r.porCobrar)} nota={aLaFecha} />
            <CifraInforme etiqueta={mes ? "Consumo del mes" : "Consumo"} valor={formatearPesos(r.consumo)} nota={r.reembolsable > 0 ? `${formatearPesos(r.reembolsable)} reembolsables aparte` : undefined} />
            <CifraInforme etiqueta={mes ? "Pagado, de este mes" : "Pagado"} valor={formatearPesos(r.pagado)} />
            <CifraInforme etiqueta="Por pagar" valor={formatearPesos(r.porPagarTotal)} nota={aLaFecha} />
            {mes && <CifraInforme etiqueta="Margen del mes" valor={formatearPesos(r.margen)} nota={`Cobrado menos consumo · ${porcentajeDe(r.margen, r.cobrado)}`} />}
            <CifraInforme etiqueta={tituloUtilidad(todoCerrado)} valor={formatearPesos(quedaDe(total))} nota={[textoUtilidadPct(total, quedaDe(total), todoCerrado), todoCerrado ? "cobrado menos gastado" : "venta menos gastado hasta hoy"].filter(Boolean).join(" · ")} />
            <CifraInforme etiqueta="Activos, solo como dato" valor={formatearPesos(r.activosCapitalizados.valor)} nota={r.activosCapitalizados.sinValor > 0 ? `${r.activosCapitalizados.sinValor} activos sin valor cargado` : "A valor de compra"} />
            {conActivos && <CifraInforme etiqueta="Utilidad con activos" valor={formatearPesos(utilidadDe(total, true))} />}
          </section>

          {contratos.length > 0 && <TablaImpresa titulo="Contratos" unidades={contratos} filas={filas} mes={mes} conActivos={conActivos} />}
          {anexos.length > 0 && <TablaImpresa titulo="Anexos" unidades={anexos} filas={filas} mes={mes} conActivos={conActivos} />}

          <section className="mt-7 break-inside-avoid">
            <TituloInforme>En qué se gastó</TituloInforme>
            <table className="mt-3 w-full border-collapse text-sm">
              <tbody>
                {partesDelConsumo.map((p) => (
                  <tr key={p.id} className="border-b border-mist">
                    <td className="py-1.5">
                      {p.titulo}
                      {p.id === "recursosHumanos" && r.finiquitos > 0 && (
                        <span className="text-xs text-ink-soft"> · incluye {formatearPesos(r.finiquitos)} en finiquitos</span>
                      )}
                    </td>
                    <td className="py-1.5 text-right tabular-nums">{formatearPesos(r[p.id])}</td>
                    <td className="w-20 py-1.5 text-right font-semibold tabular-nums">{porcentajeDe(r[p.id], r.consumo)}</td>
                  </tr>
                ))}
                <tr className="border-t-2 border-ink font-semibold">
                  <td className="py-2">Consumo</td>
                  <td className="py-2 text-right tabular-nums">{formatearPesos(r.consumo)}</td>
                  <td />
                </tr>
              </tbody>
            </table>
          </section>

          {tendencia.length > 0 && (
            <section className="mt-7 break-inside-avoid">
              <TituloInforme>Consumo por mes</TituloInforme>
              <table className="mt-3 w-full border-collapse text-sm">
                <tbody>
                  {tendencia.map((m) => (
                    <tr key={m.periodo} className={`border-b border-mist ${m.periodo === mes ? "font-semibold" : ""}`}>
                      <td className="py-1.5">{mesLargo(m.periodo)}</td>
                      <td className="py-1.5 text-right tabular-nums">{formatearPesos(m.consumo)}</td>
                    </tr>
                  ))}
                  <tr className="border-t-2 border-ink font-semibold">
                    <td className="py-2">Total a la fecha</td>
                    <td className="py-2 text-right tabular-nums">{formatearPesos(totalTendencia)}</td>
                  </tr>
                </tbody>
              </table>
            </section>
          )}
        </>
      )}

      {oficina && (
        <section className="mt-7 break-inside-avoid">
          <TituloInforme>Oficina Central, aparte de los contratos</TituloInforme>
          <div className="mt-3 grid grid-cols-3 gap-4">
            <CifraInforme etiqueta="Gastos operativos" valor={formatearPesos(oficina.operativos + oficina.personal + oficina.finiquitos)} nota="Con personal y finiquitos" />
            <CifraInforme etiqueta="Compra de activos" valor={formatearPesos(oficina.activos)} />
          </div>
        </section>
      )}
    </HojaInforme>
  );
}

function TablaImpresa({ titulo, unidades, filas, mes, conActivos }: { titulo: string; unidades: Unidad[]; filas: FilaCifras[]; mes: string | null; conActivos: boolean }) {
  const cifras = (us: Unidad[]) => {
    const r = resultadoDe(us, filas, mes);
    return [r.ventaVigente, r.cobrado, r.porCobrar, r.consumo, r.pagado, r.porPagarTotal, mes ? r.margen : utilidadDe(r, conActivos)].map((n, i) => (
      <td key={i} className="py-1.5 pl-2 text-right tabular-nums">{n === null ? "—" : formatearPesos(n)}</td>
    ));
  };
  return (
    <section className="mt-7">
      <TituloInforme>{titulo}</TituloInforme>
      {mes && <p className="mt-1 text-[10px] text-ink-soft">Cobrado, consumo, pagado y margen son del mes; venta vigente, por cobrar y por pagar, a la fecha.</p>}
      <table className="mt-3 w-full border-collapse text-[10px]">
        <thead>
          <tr className="border-b-2 border-ink text-right font-semibold">
            <th className="py-2 text-left">Nombre</th>
            {["Venta vigente", "Cobrado", "Por cobrar", "Consumo", "Pagado", "Por pagar", mes ? "Margen" : conActivos ? "Utilidad con activos" : "Utilidad"].map((t) => (
              <th key={t} className="py-2 pl-2">{t}</th>
            ))}
          </tr>
        </thead>
        <tbody>
          {unidades.map((u) => (
            <tr key={u.id} className="break-inside-avoid border-b border-mist">
              <td className="py-1.5">
                <span className="block font-semibold">{u.nombre}</span>
                <span className="text-ink-soft">{u.anexoId ? `Anexo de ${u.contrato}` : u.contratoId}</span>
              </td>
              {cifras([u])}
            </tr>
          ))}
          {unidades.length > 1 && (
            <tr className="border-t-2 border-ink font-semibold">
              <td className="py-2">Total</td>
              {cifras(unidades)}
            </tr>
          )}
        </tbody>
      </table>
    </section>
  );
}
