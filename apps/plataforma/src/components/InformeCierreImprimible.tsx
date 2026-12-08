"use client";

import { CifraInforme as Cifra, HojaInforme, hoyIso, porcentajeDe, TituloInforme as Titulo } from "./ui/PiezasInforme";
import { CuerpoInformeEgresos } from "./InformeEgresosImprimible";
import { costoParadaDe, CuerpoInformePersonal } from "./InformePersonalImprimible";
import { nombreEtapa } from "./CicloDeIngreso";
import { partesInforme, type DatosCierre, type DetalleCierre, type ParteInforme } from "@/lib/cierre-contrato";
import type { Contrato } from "@/lib/control-de-gestion";
import { causalesFiniquito } from "@/lib/finiquitos";
import { nombreEdp, type Ciclo } from "@/lib/ingresos";
import { descargarCsv, nombreDeArchivo } from "@/lib/csv";
import { formatearFecha, formatearPesos, mesLargo } from "@/lib/formato";
import { estadosActivo, propiedades, sumaAlPatrimonio, type ActivoFila } from "@/lib/activos";

/**
 * El informe de cierre de un contrato, listo para imprimir o guardar como PDF.
 *
 * Siempre abre con lo general —el resultado del contrato, mes a mes, y las
 * observaciones del cierre— y suma las partes que se elijan: los estados de
 * pago (lo que se vendió y si se cobró), los gastos con terceros y los sueldos.
 * Cada parte empieza en una hoja nueva, y cada una trae sus totales y después
 * cada documento, para poder revisar una diferencia con el mandante.
 *
 * Los finiquitos no son costo mensual (0082), pero en el cierre sí restan: van
 * en lo general y, con su detalle, en la parte de sueldos.
 */

/** Lo que se vendió: los estados de pago que no fueron rechazados. */
const vigentes = (ciclos: Ciclo[]) => ciclos.filter((c) => c.estado !== "rechazado");

export function InformeCierreImprimible({
  contrato,
  cierre,
  detalle,
  partes,
  observaciones,
  emitidoPor,
}: {
  contrato: Contrato;
  cierre: DatosCierre;
  detalle: DetalleCierre;
  partes: ParteInforme[];
  observaciones: string;
  emitidoPor: string;
}) {
  const incluidas = partesInforme.filter((p) => partes.includes(p.id));
  const periodo = textoPeriodo(cierre);
  let numero = 1;

  return (
    <HojaInforme
      titulo="CIERRE DE CONTRATO"
      unidad={`${contrato.id} · ${contrato.nombreCorto || contrato.nombre}`}
      periodo={periodo}
      origen="Cierre de contrato"
      emitidoPor={emitidoPor}
    >
      <p className="mt-4 text-xs text-ink-soft">
        {contrato.cliente}
        {contrato.cerradoEn ? ` · Cerrado el ${formatearFecha(contrato.cerradoEn)}` : " · Contrato aún no cerrado"} · Partes: General
        {incluidas.map((p) => `, ${p.titulo}`).join("")} · Montos netos salvo que se indique · Emitido el {formatearFecha(hoyIso())} por {emitidoPor}
      </p>

      <Parte numero={numero++} titulo="General" primera>
        <General
          cierre={cierre}
          observaciones={observaciones}
          composicion={partes.includes("gastos") && partes.includes("sueldos") ? detalle : null}
        />
      </Parte>

      {partes.includes("edp") && (
        <Parte numero={numero++} titulo="Estados de pago">
          <EstadosDePago ciclos={detalle.ciclos} />
        </Parte>
      )}

      {partes.includes("gastos") && (
        <Parte numero={numero++} titulo="Pago Proveedores">
          <p className="mt-2 text-xs text-ink-soft">
            Compras, órdenes de compra y servicios del contrato, todos los meses. Una orden de compra cuenta desde que se emite
            {detalle.gastosAnulados > 0 ? ` · ${detalle.gastosAnulados} ${detalle.gastosAnulados === 1 ? "anulado no incluido" : "anulados no incluidos"}` : ""}.
          </p>
          {detalle.gastos.length === 0 ? <SinDatos /> : <CuerpoInformeEgresos filas={detalle.gastos} />}
        </Parte>
      )}

      {partes.includes("sueldos") && (
        <Parte numero={numero++} titulo="Sueldos">
          <p className="mt-2 text-xs text-ink-soft">
            Costo de personal del contrato, todos los meses. Los finiquitos no forman parte del costo mensual: en el cierre restan del resultado.
          </p>
          {detalle.personal.length === 0 && detalle.finiquitos.length === 0 ? (
            <SinDatos />
          ) : (
            <CuerpoInformePersonal
              registros={detalle.personal}
              finiquitos={detalle.finiquitos}
              tituloFiniquitos="Finiquitos del contrato (restan en el resultado final)"
            />
          )}
        </Parte>
      )}

      {partes.includes("activos") && (
        <Parte numero={numero++} titulo="Activos">
          <ParteActivos contratoId={contrato.id} activos={detalle.activos} />
        </Parte>
      )}
    </HojaInforme>
  );
}

const dondeEsta = (a: ActivoFila, contratoId: string) =>
  a.ubicacion === null ? "Por identificar" : a.ubicacion === "oficina_central" ? "Oficina Central" : a.contratoUbicacion === contratoId ? "En este contrato" : a.contratoUbicacion ?? "Otro contrato";

function ParteActivos({ contratoId, activos }: { contratoId: string; activos: ActivoFila[] }) {
  if (activos.length === 0) return <SinDatos />;
  const propios = activos.filter((a) => a.origen === contratoId && sumaAlPatrimonio(a));
  const invertido = propios.reduce((t, a) => t + (a.valor ?? 0), 0);
  const hoy = propios.reduce((t, a) => t + (a.valorActual ?? 0), 0);
  const quedan = activos.filter((a) => a.ubicacion === "contrato" && a.contratoUbicacion === contratoId);
  return (
    <>
      <p className="mt-2 text-xs text-ink-soft">
        Comprados para el contrato o que están hoy en él. Un activo también fue gasto del contrato en su mes; acá se ve cuánto vale
        hoy con la depreciación interna. Los que siguen en el contrato hay que trasladarlos al cerrarlo.
      </p>
      <div className="mt-3 grid grid-cols-4 gap-3">
        <Cifra etiqueta="Activos propios comprados" valor={String(propios.length)} />
        <Cifra etiqueta="Invertido (neto)" valor={formatearPesos(invertido)} />
        <Cifra etiqueta="Valen hoy" valor={formatearPesos(hoy)} />
        <Cifra etiqueta="Siguen en el contrato" valor={String(quedan.length)} />
      </div>
      <table className="mt-4 w-full text-[11px]">
        <thead>
          <tr className="border-b border-ink text-left">
            <th className="py-1 pr-2">Activo</th><th className="py-1 pr-2">Propiedad</th><th className="py-1 pr-2">Compra</th>
            <th className="py-1 pr-2">Dónde está</th><th className="py-1 pr-2">Estado</th>
            <th className="py-1 pr-2 text-right">Valor de compra</th><th className="py-1 text-right">Vale hoy</th>
          </tr>
        </thead>
        <tbody>
          {activos.map((a) => (
            <tr key={a.clave} className="border-b border-mist">
              <td className="py-1 pr-2">{a.codigo} · {a.nombre}</td>
              <td className="py-1 pr-2">{propiedades.find((p) => p.id === a.propiedad)?.titulo}</td>
              <td className="py-1 pr-2">{a.fecha ? formatearFecha(a.fecha) : "—"}</td>
              <td className="py-1 pr-2">{dondeEsta(a, contratoId)}{a.ubicacionPagnol ? ` · ${a.ubicacionPagnol}` : ""}</td>
              <td className="py-1 pr-2">{estadosActivo[a.estado] ?? a.estado}</td>
              <td className="py-1 pr-2 text-right">{a.valor ? formatearPesos(a.valor) : "—"}</td>
              <td className="py-1 text-right">{a.valorActual != null ? formatearPesos(a.valorActual) : "—"}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </>
  );
}

function textoPeriodo(cierre: DatosCierre) {
  const ms = cierre.meses.map((m) => m.periodo);
  if (ms.length === 0) return "Sin movimientos";
  return ms.length === 1 ? mesLargo(ms[0]) : `${mesLargo(ms[0])} — ${mesLargo(ms[ms.length - 1])}`;
}

/** Cada parte empieza en una hoja nueva, con su número y su título. */
function Parte({ numero, titulo, primera = false, children }: { numero: number; titulo: string; primera?: boolean; children: React.ReactNode }) {
  return (
    <div className={primera ? "mt-6" : "mt-10 break-before-page"}>
      <h2 className="flex items-baseline gap-3 border-b-2 border-ink pb-2 font-display text-lg font-semibold">
        <span className="tabular-nums text-ink-soft">{numero}</span>
        {titulo}
      </h2>
      {children}
    </div>
  );
}

function SinDatos() {
  return <p className="mt-4 text-sm text-ink-soft">Este contrato no tiene registros de esta parte.</p>;
}

function General({ cierre, observaciones, composicion }: { cierre: DatosCierre; observaciones: string; composicion: DetalleCierre | null }) {
  const info = cierre.informativos;
  return (
    <>
      <section className="mt-5">
        <Titulo>Resultado</Titulo>
        <div className="mt-3 grid grid-cols-5 gap-4 border-y border-mist-deep py-4">
          <Cifra etiqueta="Ingresos" valor={formatearPesos(cierre.ingresos)} nota="Estados de pago" />
          <Cifra
            etiqueta="Costos"
            valor={formatearPesos(cierre.costos)}
            nota={cierre.reembolsable > 0 ? `${formatearPesos(cierre.reembolsable)} reembolsables aparte` : "Compras, servicios y personal"}
          />
          <Cifra etiqueta="Finiquitos" valor={formatearPesos(cierre.finiquitos)} nota={`${cierre.listaFiniquitos.length} en el contrato`} />
          <Cifra etiqueta="Resultado" valor={formatearPesos(cierre.resultado)} nota="Ingresos − costos − finiquitos" />
          <Cifra
            etiqueta="Rentabilidad"
            valor={cierre.rentabilidadPct === null ? "—" : `${cierre.rentabilidadPct.toLocaleString("es-CL")}%`}
            nota={cierre.rentabilidadPct === null ? "Sin ventas" : "Sobre los ingresos"}
          />
        </div>
        {info && (info.porCobrar > 0 || info.porPagar > 0 || info.activos > 0) && (
          <p className="mt-3 text-xs text-ink-soft">
            Informativo, no entra al resultado: por cobrar al mandante {formatearPesos(info.porCobrar)} · por pagar a proveedores{" "}
            {formatearPesos(info.porPagar)} (con IVA) · activos {formatearPesos(info.activos)}.
          </p>
        )}
      </section>

      {cierre.meses.length > 0 && (
        <div className="mt-7">
          <Titulo>Mes a mes</Titulo>
          <table className="mt-3 w-full border-collapse text-sm">
            <thead>
              <tr className="border-b-2 border-ink text-left text-[10px] font-semibold uppercase tracking-[0.1em]">
                <th className="py-2">Mes</th>
                <th className="py-2 text-right">Ingresos</th>
                <th className="py-2 text-right">Costos</th>
                <th className="py-2 text-right">Resultado</th>
                <th className="py-2 text-right">Margen</th>
              </tr>
            </thead>
            <tbody>
              {cierre.meses.map((m) => (
                <tr key={m.periodo} className="border-b border-mist">
                  <td className="py-1.5 pr-3">{mesLargo(m.periodo)}</td>
                  <td className="py-1.5 text-right tabular-nums">{formatearPesos(m.venta)}</td>
                  <td className="py-1.5 text-right tabular-nums">{formatearPesos(m.costo)}</td>
                  <td className="py-1.5 text-right font-semibold tabular-nums">{formatearPesos(m.venta - m.costo)}</td>
                  <td className="py-1.5 text-right tabular-nums text-ink-soft">{porcentajeDe(m.venta - m.costo, m.venta)}</td>
                </tr>
              ))}
              <tr className="border-t-2 border-ink font-semibold">
                <td className="py-2">Total</td>
                <td className="py-2 text-right tabular-nums">{formatearPesos(cierre.ingresos)}</td>
                <td className="py-2 text-right tabular-nums">{formatearPesos(cierre.costos)}</td>
                <td className="py-2 text-right tabular-nums">{formatearPesos(cierre.ingresos - cierre.costos)}</td>
                <td className="py-2 text-right tabular-nums">{porcentajeDe(cierre.ingresos - cierre.costos, cierre.ingresos)}</td>
              </tr>
            </tbody>
          </table>
          {cierre.finiquitos > 0 && (
            <p className="mt-2 text-xs text-ink-soft">
              Menos finiquitos {formatearPesos(cierre.finiquitos)}: resultado final {formatearPesos(cierre.resultado)}.
            </p>
          )}
        </div>
      )}

      {composicion && <Composicion cierre={cierre} detalle={composicion} />}

      <section className="mt-7">
        <Titulo>Observaciones del cierre</Titulo>
        <p className="mt-3 whitespace-pre-line text-sm">{observaciones.trim() || "Sin observaciones."}</p>
      </section>
    </>
  );
}

/**
 * De qué se compone el costo del cierre: los gastos con terceros (sin lo
 * reembolsable, que se le cobra al mandante) más el personal. Si no cuadra con
 * el costo acumulado, se dice la diferencia en vez de esconderla.
 */
function Composicion({ cierre, detalle }: { cierre: DatosCierre; detalle: DetalleCierre }) {
  const terceros = detalle.gastos.reduce((t, f) => t + f.neto, 0) - cierre.reembolsable;
  const personal = detalle.personal.reduce((t, f) => t + f.costoTotal, 0);
  const diferencia = cierre.costos - terceros - personal;
  const filas: [string, number, string][] = [
    ["Pago a proveedores", terceros, cierre.reembolsable > 0 ? `Sin ${formatearPesos(cierre.reembolsable)} reembolsables` : "Compras, órdenes y servicios"],
    ["Personal", personal, "Remuneraciones y leyes sociales"],
  ];
  // Normalmente es cero y no se ve. Si aparece, hay un documento que suma en una lista y no en la otra.
  if (Math.abs(diferencia) >= 1) filas.push(["Diferencia por revisar", diferencia, "Un documento que no cuadra entre el costo y el detalle"]);
  return (
    <section className="mt-7">
      <Titulo>De qué se compone el costo</Titulo>
      <table className="mt-3 w-full border-collapse text-sm">
        <tbody>
          {filas.map(([nombre, monto, nota]) => (
            <tr key={nombre} className="border-b border-mist">
              <td className="py-1.5 pr-3">{nombre}</td>
              <td className="py-1.5 pr-3 text-xs text-ink-soft">{nota}</td>
              <td className="py-1.5 text-right tabular-nums">{formatearPesos(monto)}</td>
              <td className="py-1.5 text-right font-semibold tabular-nums">{porcentajeDe(monto, cierre.costos)}</td>
            </tr>
          ))}
          <tr className="border-t-2 border-ink font-semibold">
            <td className="py-2" colSpan={2}>Costos del contrato</td>
            <td className="py-2 text-right tabular-nums">{formatearPesos(cierre.costos)}</td>
            <td />
          </tr>
        </tbody>
      </table>
    </section>
  );
}

function EstadosDePago({ ciclos }: { ciclos: Ciclo[] }) {
  if (ciclos.length === 0) return <SinDatos />;
  const vivos = vigentes(ciclos);
  const rechazados = ciclos.length - vivos.length;
  /* Por el estado del EDP, que es lo que siempre está cargado: muchos EDP
     antiguos se marcaron pagados sin su factura enlazada. */
  const sumaDe = (ls: Ciclo[]) => ls.reduce((t, c) => t + c.montoNeto, 0);
  const neto = sumaDe(vivos);
  const porAprobar = vivos.filter((c) => c.estado === "presentado");
  const porCobrar = vivos.filter((c) => c.estado === "aprobado" || c.estado === "facturado");
  const pagados = vivos.filter((c) => c.estado === "pagado");

  const unidades = [...new Set(ciclos.map((c) => c.unidadNombre))];
  const variasUnidades = unidades.length > 1;
  const porUnidad = unidades.map((u) => {
    const ls = vivos.filter((c) => c.unidadNombre === u);
    return { nombre: u, cantidad: ls.length, neto: ls.reduce((t, c) => t + c.montoNeto, 0) };
  });

  return (
    <>
      <section className="mt-5">
        <Titulo>Resumen</Titulo>
        <div className="mt-3 grid grid-cols-3 gap-4 border-y border-mist-deep py-4">
          <Cifra
            etiqueta="Presentados"
            valor={formatearPesos(neto)}
            nota={`${vivos.length} EDP · pagados ${formatearPesos(sumaDe(pagados))}${rechazados ? ` · ${rechazados} rechazados aparte` : ""}`}
          />
          <Cifra etiqueta="Pendiente de aprobación" valor={formatearPesos(sumaDe(porAprobar))} nota={`${porAprobar.length} EDP ${porAprobar.length === 1 ? "presentado" : "presentados"} al mandante`} />
          <Cifra etiqueta="Por cobrar" valor={formatearPesos(sumaDe(porCobrar))} nota={`${porCobrar.length} EDP ${porCobrar.length === 1 ? "aprobado o facturado" : "aprobados o facturados"}, sin pagar`} />
        </div>
      </section>

      {variasUnidades && (
        <section className="mt-7">
          <Titulo>Por contrato y anexo</Titulo>
          <table className="mt-3 w-full border-collapse text-sm">
            <thead>
              <tr className="border-b-2 border-ink text-left text-[10px] font-semibold uppercase tracking-[0.1em]">
                <th className="py-2">Unidad</th>
                <th className="py-2 text-right">EDP</th>
                <th className="py-2 text-right">Neto</th>
                <th className="py-2 text-right">% del total</th>
              </tr>
            </thead>
            <tbody>
              {porUnidad.map((u) => (
                <tr key={u.nombre} className="border-b border-mist">
                  <td className="py-1.5 pr-3">{u.nombre}</td>
                  <td className="py-1.5 text-right tabular-nums text-ink-soft">{u.cantidad}</td>
                  <td className="py-1.5 text-right tabular-nums">{formatearPesos(u.neto)}</td>
                  <td className="py-1.5 text-right font-semibold tabular-nums">{porcentajeDe(u.neto, neto)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </section>
      )}

      {/* Un div: al imprimir, una section no se parte entre hojas. */}
      <div className="mt-7">
        <Titulo>Detalle</Titulo>
        <table className="mt-3 w-full border-collapse text-[11px]">
          <thead>
            <tr className="border-b-2 border-ink text-left text-[9px] font-semibold uppercase tracking-[0.1em]">
              <th className="py-1.5 pr-2">Mes</th>
              <th className="py-1.5 pr-2">Estado de pago</th>
              <th className="py-1.5 pr-2">OC del mandante</th>
              <th className="py-1.5 pr-2">Factura</th>
              <th className="py-1.5 pr-2">Estado</th>
              <th className="py-1.5 pl-3 text-right">Neto</th>
            </tr>
          </thead>
          <tbody>
            {ciclos.map((c) => (
              <tr key={c.id} className={`border-b border-mist align-top ${c.estado === "rechazado" ? "text-ink-soft line-through" : ""}`}>
                <td className="whitespace-nowrap py-1.5 pr-2">{mesLargo(c.periodo)}</td>
                <td className="py-1.5 pr-2">
                  <span className="block font-semibold">{nombreEdp(c.numero, c.tipoEdp)}</span>
                  {variasUnidades && <span className="block text-ink-soft">{c.unidadNombre}</span>}
                </td>
                <td className="py-1.5 pr-2">{c.ordenNumero ?? "—"}</td>
                <td className="py-1.5 pr-2">
                  {c.facturaId ? (
                    <>
                      <span className="block">N° {c.facturaId}</span>
                      {c.facturaFecha && <span className="block text-ink-soft">{formatearFecha(c.facturaFecha)}</span>}
                    </>
                  ) : (
                    "—"
                  )}
                </td>
                <td className="py-1.5 pr-2 text-ink-soft">{c.estado === "rechazado" ? "Rechazado" : nombreEtapa[c.etapa]}</td>
                <td className="whitespace-nowrap py-1.5 pl-3 text-right tabular-nums">{formatearPesos(c.montoNeto)}</td>
              </tr>
            ))}
            <tr className="border-t-2 border-ink font-semibold">
              <td className="py-2" colSpan={5}>Total (sin rechazados)</td>
              <td className="whitespace-nowrap py-2 pl-3 text-right tabular-nums">{formatearPesos(neto)}</td>
            </tr>
          </tbody>
        </table>
      </div>
    </>
  );
}

/* ── El mismo informe en Excel: un CSV con una sección por parte ──────────── */

export function descargarExcelCierre({
  contrato,
  cierre,
  detalle,
  partes,
  observaciones,
}: {
  contrato: Contrato;
  cierre: DatosCierre;
  detalle: DetalleCierre;
  partes: ParteInforme[];
  observaciones: string;
}) {
  type Fila = (string | number | null | undefined)[];
  const filas: Fila[] = [];
  const seccion = (titulo: string, encabezados: string[], cuerpo: Fila[]) => {
    if (filas.length > 0) filas.push([]);
    filas.push([titulo], encabezados, ...cuerpo);
  };

  seccion("RESUMEN", ["Concepto", "Monto"], [
    ["Ingresos (estados de pago netos)", cierre.ingresos],
    ["Costos acumulados", cierre.costos],
    ["Finiquitos", cierre.finiquitos],
    ["Resultado final", cierre.resultado],
    ["Rentabilidad (%)", cierre.rentabilidadPct === null ? "" : cierre.rentabilidadPct.toLocaleString("es-CL")],
    ["Reembolsable (aparte)", cierre.reembolsable],
    ["Observaciones", observaciones.trim()],
  ]);
  seccion("MES A MES", ["Mes", "Ingresos", "Costos", "Resultado"], cierre.meses.map((m) => [m.periodo.slice(0, 7), m.venta, m.costo, m.venta - m.costo]));

  if (partes.includes("edp")) {
    seccion(
      "ESTADOS DE PAGO",
      ["Mes", "Estado de pago", "Contrato / anexo", "Neto", "Retenciones", "OC del mandante", "Factura", "Fecha factura", "Neto factura", "Total factura", "Estado"],
      detalle.ciclos.map((c) => [
        c.periodo.slice(0, 7), nombreEdp(c.numero, c.tipoEdp), c.unidadNombre, c.montoNeto, c.retenciones, c.ordenNumero, c.facturaId,
        c.facturaFecha, c.facturaNeto, c.facturaTotal, c.estado === "rechazado" ? "Rechazado" : nombreEtapa[c.etapa],
      ]),
    );
  }

  if (partes.includes("gastos")) {
    seccion(
      "PAGO PROVEEDORES",
      ["Período", "Fecha", "N°", "Documento", "Tipo", "Proveedor", "Contrato / anexo", "Categoría", "Detalle", "Estado", "Neto", "IVA", "Total", "Pagado", "Por pagar"],
      [...detalle.gastos]
        .sort((a, b) => a.periodo.localeCompare(b.periodo) || a.fecha.localeCompare(b.fecha))
        .map((f) => [f.periodo.slice(0, 7), f.fecha, f.id, f.documento, f.origen, f.proveedor, f.unidad, f.categoria, f.detalle, f.estado, f.neto, f.iva, f.total, f.pagado, f.porPagar]),
    );
  }

  if (partes.includes("sueldos")) {
    seccion(
      "SUELDOS",
      ["Período", "Contrato / anexo", "Faena", "Dotación", "Horas hombre", "Imponible", "HH extra (horas)", "HH extra (costo)", "De ello parada de planta", "No imponible", "Otros haberes", "Total haberes", "Aporte patronal", "Costo total"],
      [...detalle.personal]
        .sort((a, b) => a.periodo.localeCompare(b.periodo))
        .map((f) => [
          f.periodo.slice(0, 7), f.unidad, f.faena, f.dotacion, f.horasHombre, f.sueldoBruto, f.horasExtraCantidad, f.horasExtraMonto,
          costoParadaDe(f), f.totalNoImponible, f.otrosHaberes, f.remuneraciones, f.aportePatronal, f.costoTotal,
        ]),
    );
    seccion(
      "FINIQUITOS (restan en el resultado final)",
      ["Período", "Contrato / anexo", "Trabajador", "RUT", "Cargo", "Causal", "Fecha de pago", "Años de servicio", "Aviso previo", "Feriado proporcional", "Otros", "Total", "Con reserva"],
      detalle.finiquitos.map((f) => [
        f.periodo.slice(0, 7), f.unidad, f.trabajador, f.rut, f.cargo, causalesFiniquito.find((c) => c.id === f.causal)?.titulo ?? "",
        f.fechaPago, f.indemnizacionAnios, f.indemnizacionAviso, f.feriadoProporcional, f.otrosMontos, f.total, f.conReserva ? "Sí" : "No",
      ]),
    );
  }

  if (partes.includes("activos")) {
    seccion(
      "ACTIVOS",
      ["Código", "Activo", "Propiedad", "Cómo llegó", "Comprado para", "Fecha de compra", "Dónde está", "Ubicación en Pagnol", "Estado", "Valor de compra (neto)", "% depreciado", "Vale hoy"],
      detalle.activos.map((a) => [
        a.codigo, a.nombre, propiedades.find((p) => p.id === a.propiedad)?.titulo ?? a.propiedad, a.origenRegistro, a.origen ?? "",
        a.fecha ?? "", dondeEsta(a, contrato.id), a.ubicacionPagnol ?? "", estadosActivo[a.estado] ?? a.estado,
        a.valor ?? "", a.porcentajeDepreciado ?? "", a.valorActual ?? "",
      ]),
    );
  }

  const [encabezado, ...resto] = filas as string[][];
  descargarCsv(`cierre-${nombreDeArchivo(`${contrato.id} ${contrato.nombreCorto || contrato.nombre}`)}`, encabezado, resto);
}
