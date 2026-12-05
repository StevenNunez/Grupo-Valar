"use client";

import { useEffect, useMemo, useState } from "react";
import { Boton } from "../ui/Boton";
import { Chip } from "../ui/Chip";
import { mensajeParaPersona } from "@/lib/errores";
import { formatearPesos } from "@/lib/formato";
import { cargarDestinatarios, type Destinatario } from "@/lib/ordenes";
import { avisarPagoAProveedores, cargarAvisosDeNomina, type AvisoDeProveedor, type ResultadoAviso } from "@/lib/nominas";

/**
 * Aviso de pago por correo (0139; desde la 0145 también a personas).
 *
 * Cada destinatario —un proveedor o una persona: la caja chica, un reembolso—
 * recibe lo que se le pagó, la fecha y los últimos dígitos de su cuenta. Antes
 * de enviar se puede corregir o escribir su correo (si no tenía, queda guardado
 * para la próxima), elegir a quiénes avisar y sumar con copia a personas de la
 * empresa, como al enviar una OC. Quien envía va siempre con copia.
 */
export function AvisosDePago({ nominaId, puedeAvisar, version, resultadosPrevios }: {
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
  /* Lo que se va a enviar: el correo de cada uno (editable) y si va o no. */
  const [para, setPara] = useState<Record<string, string>>({});
  const [fuera, setFuera] = useState<Set<string>>(new Set());
  const [cc, setCc] = useState<string[]>([]);
  const [personas, setPersonas] = useState<Destinatario[] | null>(null);
  const [errorPersonas, setErrorPersonas] = useState<string | null>(null);
  const [buscar, setBuscar] = useState("");
  const [eligiendoCc, setEligiendoCc] = useState(false);

  useEffect(() => {
    let vigente = true;
    cargarAvisosDeNomina(nominaId)
      .then((l) => {
        if (!vigente) return;
        setLista(l);
        setError(null);
        setPara((previo) => Object.fromEntries(l.map((p) => [p.clave, previo[p.clave] ?? p.correo ?? ""])));
      })
      .catch((e) => { if (vigente) setError(mensajeParaPersona(e, "avisos de pago")); });
    return () => { vigente = false; };
  }, [nominaId, version, vuelta]);

  useEffect(() => {
    if (!puedeAvisar || !eligiendoCc || personas) return;
    let vigente = true;
    cargarDestinatarios("pagos").then((r) => {
      if (!vigente) return;
      if (r.ok) setPersonas(r.datos);
      else setErrorPersonas(r.error);
    });
    return () => { vigente = false; };
  }, [puedeAvisar, eligiendoCc, personas]);

  const correoOk = (t: string) => {
    const c = t.split(/[,;\s]+/).filter(Boolean);
    return c.length > 0 && c.every((x) => /^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(x));
  };
  const pendientes = (lista ?? []).filter((p) => !p.avisado);
  const elegidos = pendientes.filter((p) => !fuera.has(p.clave) && correoOk(para[p.clave] ?? ""));
  const fallidos = (resultados ?? resultadosPrevios ?? []).filter((r) => !r.ok);

  const elegibles = useMemo(() => {
    const q = buscar.trim().toLowerCase();
    return (personas ?? []).filter((p) => !q || `${p.nombre} ${p.correo} ${p.cargo}`.toLowerCase().includes(q));
  }, [personas, buscar]);

  async function avisar() {
    setEnviando(true);
    try {
      setResultados(await avisarPagoAProveedores(nominaId, {
        destinatarios: elegidos.map((p) => ({ clave: p.clave, para: para[p.clave] })),
        cc,
      }));
    } catch (e) {
      setResultados([{ proveedorId: "", nombre: "Aviso de pago", ok: false, error: mensajeParaPersona(e, "aviso de pago") }]);
    } finally {
      setEnviando(false);
      setVuelta((v) => v + 1);
    }
  }

  if (lista && lista.length === 0 && !error) return null;
  const hora = (iso: string) =>
    new Date(iso).toLocaleString("es-CL", { timeZone: "America/Santiago", day: "numeric", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit" });

  return (
    <div className="mb-5 rounded-2xl border border-mist-deep bg-white">
      <div className="border-b border-mist px-5 py-4">
        <p className="font-semibold text-ink">Aviso de pago por correo</p>
        <p className="mt-0.5 text-xs text-ink-soft">
          Cada proveedor o persona recibe lo que se le pagó, la fecha y los últimos dígitos de su cuenta. Tú vas con copia y te responden a ti.
          Si a alguien le falta el correo, escríbelo: queda guardado para la próxima.
        </p>
      </div>
      {error && <p className="px-5 py-4 text-sm text-peligro-fuerte">{error}</p>}
      {!lista && !error && <p className="px-5 py-4 text-sm text-ink-soft">Revisando a quién avisar…</p>}
      {lista && lista.length > 0 && (
        <ul className="divide-y divide-mist">
          {lista.map((p) => {
            const persona = !p.proveedorId;
            const valor = para[p.clave] ?? "";
            const va = !fuera.has(p.clave);
            return (
              <li key={p.clave} className="flex flex-wrap items-center gap-x-4 gap-y-2 px-5 py-3">
                {puedeAvisar && !p.avisado && (
                  <input type="checkbox" checked={va} aria-label={`Avisar a ${p.nombre}`}
                    onChange={(e) => setFuera((s) => { const n = new Set(s); if (e.target.checked) n.delete(p.clave); else n.add(p.clave); return n; })}
                    className="h-4 w-4 accent-cyan" />
                )}
                <div className="min-w-0 flex-1">
                  <p className="text-sm text-ink">
                    {p.nombre}
                    {persona && <span className="ml-2 text-xs text-ink-soft">persona</span>}
                  </p>
                  <p className="text-xs text-ink-soft">
                    {p.documentos.map((d) => d.texto).join(" · ")}
                    {p.transferencias.length > 1 && ` · ${p.transferencias.length} transferencias`}
                  </p>
                  {p.avisado ? (
                    <p className="text-xs text-ink-soft">
                      Avisado a {p.avisado.para}{p.avisado.cc.length ? ` (copia: ${p.avisado.cc.join(", ")})` : ""} el {hora(p.avisado.en)}{p.avisado.por ? ` · por ${p.avisado.por}` : ""}
                    </p>
                  ) : puedeAvisar ? (
                    <input type="text" inputMode="email" value={valor} disabled={!va}
                      onChange={(e) => setPara((x) => ({ ...x, [p.clave]: e.target.value }))}
                      placeholder={persona ? "correo de la persona" : "correo del proveedor"}
                      aria-label={`Correo de ${p.nombre}`}
                      className={`mt-1 w-full max-w-md rounded-lg border px-2 py-1 text-xs ${valor && !correoOk(valor) ? "border-peligro" : "border-mist-deep"} disabled:opacity-50`} />
                  ) : (
                    <p className="text-xs text-ink-soft">{p.correo ?? "Sin correo"}</p>
                  )}
                </div>
                <span className="text-sm font-semibold tabular-nums text-ink">{formatearPesos(p.monto)}</span>
                <Chip tono={p.avisado ? "bueno" : correoOk(valor) ? "aviso" : "neutro"}>
                  {p.avisado ? "Avisado" : correoOk(valor) ? "Por avisar" : "Falta correo"}
                </Chip>
              </li>
            );
          })}
        </ul>
      )}

      {puedeAvisar && pendientes.length > 0 && (
        <div className="border-t border-mist px-5 py-3">
          <p className="text-sm font-semibold text-ink">Con copia</p>
          <div className="mt-2 flex flex-wrap items-center gap-1.5">
            <span className="rounded-full bg-ink px-3 py-1 text-xs font-semibold text-white" title="Quien envía va siempre con copia">Tú · siempre</span>
            {cc.map((c) => (
              <button key={c} type="button" onClick={() => setCc((x) => x.filter((y) => y !== c))} aria-label={`Quitar ${c}`}
                className="rounded-full border border-cyan px-3 py-1 text-xs font-semibold text-cyan-deep hover:bg-cyan/5">
                {personas?.find((p) => p.correo === c)?.nombre ?? c} ✕
              </button>
            ))}
            <button type="button" onClick={() => setEligiendoCc((v) => !v)} className="text-xs font-semibold text-cyan-deep hover:underline">
              {eligiendoCc ? "Listo" : "+ Agregar personas"}
            </button>
          </div>
          {eligiendoCc && (
            <div className="mt-3 rounded-xl border border-mist-deep">
              <input value={buscar} onChange={(e) => setBuscar(e.target.value)} placeholder="Buscar en la empresa…" aria-label="Buscar personas de la empresa"
                className="w-full rounded-t-xl border-b border-mist px-3 py-2 text-sm outline-none" />
              <ul className="max-h-48 overflow-y-auto py-1 text-sm">
                {personas === null && !errorPersonas && <li className="px-3 py-2 text-ink-soft">Cargando personas…</li>}
                {errorPersonas && <li className="px-3 py-2 text-peligro">{errorPersonas}</li>}
                {personas && elegibles.length === 0 && <li className="px-3 py-2 text-ink-soft">Nadie calza con la búsqueda.</li>}
                {elegibles.map((p) => (
                  <li key={p.correo}>
                    <label className="flex cursor-pointer items-center gap-2.5 px-3 py-1.5 hover:bg-mist/40">
                      <input type="checkbox" checked={cc.includes(p.correo)} className="h-4 w-4 accent-cyan"
                        onChange={(e) => setCc((x) => (e.target.checked ? [...x, p.correo] : x.filter((y) => y !== p.correo)))} />
                      <span className="min-w-0">
                        <span className="font-semibold text-ink">{p.nombre}</span>
                        <span className="ml-2 text-xs text-ink-soft">{p.cargo ? `${p.cargo} · ` : ""}{p.correo}</span>
                      </span>
                    </label>
                  </li>
                ))}
              </ul>
            </div>
          )}
        </div>
      )}

      {fallidos.length > 0 && (
        <ul className="mx-5 mb-4 list-disc rounded-xl bg-peligro-suave px-8 py-3 text-sm text-peligro-fuerte">
          {fallidos.map((r, i) => <li key={i}>{r.nombre}: {r.error}</li>)}
        </ul>
      )}
      {puedeAvisar && pendientes.length > 0 && (
        <div className="flex items-center justify-end gap-3 border-t border-mist px-5 py-3">
          {elegidos.length < pendientes.length && (
            <span className="text-xs text-ink-soft">{pendientes.length - elegidos.length} sin avisar (desmarcados o sin correo)</span>
          )}
          <Boton onClick={() => void avisar()} cargando={enviando} trabajando="Enviando…" disabled={elegidos.length === 0}>
            Avisar por correo ({elegidos.length})
          </Boton>
        </div>
      )}
    </div>
  );
}
