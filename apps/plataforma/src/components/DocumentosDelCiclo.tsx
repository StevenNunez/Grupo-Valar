"use client";
import { ivaDe } from "@/lib/iva";

import { LogoMark } from "./Logo";
import { camposDe, mostrarValor, type CampoContrato } from "@/lib/campos";
import { useEmpresa } from "@/lib/empresa-cliente";
import { formatearFecha, formatearPesos, formatearUf, mesLargo } from "@/lib/formato";
import { type Ciclo } from "@/lib/ingresos";
import { camposEdp, clavesEdp, comportamientoEdp } from "@/lib/plantillas-edp";

/**
 * El estado de pago, listo para imprimir o guardar en PDF. Lo emite Valar y se
 * presenta al mandante: esta hoja es el documento.
 *
 * El PDF lo hace el navegador desde la vista previa, igual que el informe del
 * Dashboard y la orden de compra a proveedores.
 */

/* ── El estado de pago ────────────────────────────────────────────────────── */

export function EstadoPagoImprimible({ ciclo, campos }: { ciclo: Ciclo; campos: CampoContrato[] }) {
  const datos = useEmpresa();
  const plantilla = ciclo.plantillaEdp;
  const particulares = camposEdp(plantilla, ciclo.tipoEdp, ciclo.camposEdp, ciclo.datos);
  const clavesParticulares = clavesEdp(plantilla, ciclo.camposEdp);
  const comportamiento = comportamientoEdp(plantilla, ciclo.camposEdp);
  const propios = camposDe(campos, ciclo.contratoId, "estado_pago")
    .filter((campo) => !clavesParticulares.includes(campo.clave));
  const aCobrar = ciclo.montoNeto - ciclo.retenciones;

  /* La tercera casilla de la cabecera depende del contrato: solo Carpas mide
     avance y solo la plantilla general guarda `avance_periodo`. Para Torres y
     Misceláneos esa casilla salía "0,0%" en todas las hojas, porque el
     formulario de esos contratos ni siquiera pide el dato. */
  const destacados = [
    { etiqueta: "Período", valor: mesLargo(ciclo.periodo) },
    { etiqueta: "Tipo", valor: ciclo.tipoEdp === "extraordinario" ? "Extraordinario" : "Ordinario" },
  ];
  if (comportamiento.destacaAvance && ciclo.datos.avance_real !== undefined) {
    destacados.push({
      etiqueta: "Avance real",
      valor: `${Number(ciclo.datos.avance_real).toLocaleString("es-CL")}%`,
    });
  } else if (comportamiento.usaUf && ciclo.montoUf !== null) {
    destacados.push({ etiqueta: "Monto del período", valor: `${formatearUf(ciclo.montoUf)} UF` });
  } else if (plantilla === "general") {
    destacados.push({
      etiqueta: "Avance del período",
      valor: `${ciclo.avancePeriodo.toLocaleString("es-CL", { minimumFractionDigits: 1, maximumFractionDigits: 1 })}%`,
    });
  }
  destacados.push({ etiqueta: "Presentado", valor: formatearFecha(ciclo.fechaPresentacion) });

  return (
    <Hoja titulo="ESTADO DE PAGO" folio={`N° ${ciclo.numero}`}>
      <div className="mt-6 grid gap-8 sm:grid-cols-2">
        <Bloque titulo="Presenta">
          <Dato etiqueta="Razón social" valor={datos.razonSocial} />
          <Dato etiqueta="Rut" valor={datos.rut} />
          <Dato etiqueta="Dirección" valor={datos.direccion} />
          <Dato etiqueta="Ciudad" valor={`${datos.ciudad}, ${datos.region}`} />
          <Dato etiqueta="Correo" valor={datos.email} />
        </Bloque>

        <Bloque titulo="Mandante">
          <Dato etiqueta="Cliente" valor={ciclo.cliente} />
          <Dato etiqueta="Contrato" valor={ciclo.contrato} />
          {ciclo.anexoNombre && <Dato etiqueta="Anexo" valor={ciclo.anexoNombre} />}
          <Dato etiqueta="Código" valor={ciclo.contratoId} />
        </Bloque>
      </div>

      <div
        className={`mt-6 grid grid-cols-2 gap-4 border-y border-mist-deep py-4 ${
          destacados.length === 4 ? "sm:grid-cols-4" : "sm:grid-cols-3"
        }`}
      >
        {destacados.map((d) => (
          <Dato key={d.etiqueta} etiqueta={d.etiqueta} valor={d.valor} destacado />
        ))}
      </div>

      {/* La planilla del contrato: es lo que este contrato presenta y otro no. */}
      {(particulares.length > 0 || propios.length > 0) && (
        <section className="mt-6">
          <h2 className="mb-2 border-b-2 border-ink pb-1 text-xs font-semibold uppercase tracking-[0.12em]">
            Detalle del período
          </h2>
          <table className="w-full border-collapse text-sm">
            <tbody>
              {comportamiento.usaUf && typeof ciclo.datos.valor_uf_periodo === "number" && (
                <Fila etiqueta="UF aplicada al período" valor={`$${ciclo.datos.valor_uf_periodo.toLocaleString("es-CL", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`} />
              )}
              {particulares.filter((campo) => {
                // El avance real ya va en la cabecera: repetirlo acá deja la
                // misma cifra dos veces en la misma hoja.
                if (campo.clave === "avance_real" && destacados.some((d) => d.etiqueta === "Avance real")) return false;
                const valor = ciclo.datos[campo.clave];
                return valor !== null && valor !== undefined && valor !== "";
              }).map((campo) => (
                <Fila
                  key={campo.clave}
                  etiqueta={campo.etiqueta}
                  valor={campo.tipo === "moneda"
                    ? formatearPesos(Number(ciclo.datos[campo.clave]) || 0)
                    : campo.tipo === "numero"
                      ? `${Number(ciclo.datos[campo.clave]).toLocaleString("es-CL")}${campo.unidad ? ` ${campo.unidad}` : ""}${
                          campo.unidad === "UF" && comportamiento.usaUf && typeof ciclo.datos.valor_uf_periodo === "number"
                            ? ` = ${formatearPesos(Math.round(Number(ciclo.datos[campo.clave]) * ciclo.datos.valor_uf_periodo))}`
                            : ""
                        }`
                      : String(ciclo.datos[campo.clave])}
                />
              ))}
              {propios.map((c) => (
                <tr key={c.id} className="border-b border-mist">
                  <th scope="row" className="py-2 pr-4 text-left font-normal text-ink-soft">
                    {c.etiqueta}
                  </th>
                  <td className="py-2 text-right font-semibold tabular-nums">
                    {mostrarValor(c, ciclo.datos[c.clave])}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </section>
      )}

      <div className="mt-6 flex flex-col gap-6 sm:flex-row sm:justify-between">
        <div className="text-sm">
          <Dato etiqueta="Código EP" valor={ciclo.id} />
          {ciclo.montoUf !== null && <Dato etiqueta="Equivalente" valor={`${formatearUf(ciclo.montoUf)} UF`} />}
        </div>

        <dl className="w-full max-w-xs text-sm">
          <Linea etiqueta="Monto neto del período" valor={formatearPesos(ciclo.montoNeto)} />
          {plantilla !== "general" && <>
            <Linea etiqueta="IVA referencial (19%)" valor={formatearPesos(ivaDe(ciclo.montoNeto))} />
            <Linea etiqueta="Total con IVA" valor={formatearPesos(ciclo.montoNeto + ivaDe(ciclo.montoNeto))} />
          </>}
          <Linea
            etiqueta="Retención de garantía"
            valor={`− ${formatearPesos(ciclo.retenciones)}`}
          />
          <div className="mt-2 flex justify-between border-t-2 border-ink pt-2">
            <dt className="font-display font-semibold">A COBRAR</dt>
            <dd className="font-display text-lg font-semibold tabular-nums">
              {formatearPesos(aCobrar)}
            </dd>
          </div>
        </dl>
      </div>

      <Firmas
        firmas={[
          ["Presenta", datos.representante],
          ["Recibe conforme", ciclo.cliente],
        ]}
      />
    </Hoja>
  );
}

/* ── Las piezas de la hoja ────────────────────────────────────────────────── */

function Hoja({
  titulo,
  folio,
  children,
}: {
  titulo: string;
  folio: string;
  children: React.ReactNode;
}) {
  const datos = useEmpresa();
  return (
    <article className="hoja mx-auto w-full max-w-[210mm] bg-white p-8 text-ink lg:p-12">
      <header className="flex items-start justify-between gap-8 border-b-2 border-ink pb-5">
        <div className="flex items-center gap-3">
          <LogoMark className="h-9 w-auto text-ink" />
          <div>
            <p className="font-display text-xl font-semibold leading-tight tracking-[0.14em]">
              {datos.nombreEnOrdenes}
            </p>
            <p className="text-xs text-ink-soft">RUT {datos.rut}</p>
          </div>
        </div>
        <div className="text-right">
          <h1 className="font-display text-2xl font-semibold">{titulo}</h1>
          <p className="mt-1 font-mono text-lg font-semibold">{folio}</p>
        </div>
      </header>

      {children}
    </article>
  );
}

function Bloque({ titulo, children }: { titulo: string; children: React.ReactNode }) {
  return (
    <section>
      <h2 className="mb-2 border-b border-mist-deep pb-1 text-xs font-semibold uppercase tracking-[0.12em] text-ink-soft">
        {titulo}
      </h2>
      <dl className="flex flex-col gap-1">{children}</dl>
    </section>
  );
}

function Dato({
  etiqueta,
  valor,
  destacado = false,
}: {
  etiqueta: string;
  valor?: string | null;
  destacado?: boolean;
}) {
  return (
    <div className={destacado ? "" : "flex gap-2 text-sm"}>
      <dt
        className={
          destacado
            ? "text-xs font-semibold uppercase tracking-[0.12em] text-ink-soft"
            : "w-24 shrink-0 text-ink-soft"
        }
      >
        {etiqueta}
      </dt>
      <dd className={destacado ? "mt-0.5 text-sm font-semibold" : "min-w-0 flex-1"}>
        {valor || "—"}
      </dd>
    </div>
  );
}

function Fila({ etiqueta, valor }: { etiqueta: string; valor: string }) {
  return (
    <tr className="border-b border-mist">
      <th scope="row" className="py-2 pr-4 text-left font-normal text-ink-soft">
        {etiqueta}
      </th>
      <td className="py-2 text-right font-semibold tabular-nums">{valor}</td>
    </tr>
  );
}

function Linea({ etiqueta, valor }: { etiqueta: string; valor: string }) {
  return (
    <div className="flex justify-between py-1">
      <dt className="text-ink-soft">{etiqueta}</dt>
      <dd className="tabular-nums">{valor}</dd>
    </div>
  );
}

function Firmas({ firmas }: { firmas: [string, string][] }) {
  return (
    <div className="mt-12 grid grid-cols-2 gap-10 text-center text-xs">
      {firmas.map(([etiqueta, nombre]) => (
        <div key={etiqueta}>
          <div className="mx-auto h-12" />
          <p className="border-t border-ink pt-2 font-semibold">{nombre || "—"}</p>
          <p className="mt-0.5 text-ink-soft">{etiqueta}</p>
        </div>
      ))}
    </div>
  );
}
