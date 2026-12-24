"use client";

import { useCallback, useEffect, useState } from "react";
import { Chip } from "./ui/Chip";
import { supabase } from "@/lib/supabase";
import { mensajeParaPersona } from "@/lib/errores";

/**
 * Datos de la empresa → Alertas por correo (0154): qué se avisó, a quién,
 * cuántas veces y si ya se resolvió. Solo lo ve un administrador general.
 * «Revisar ahora» corre lo mismo que el cron diario.
 */

type Fila = {
  clave: string;
  tipo: "caja_chica" | "oc_estimada" | "arriendo" | "oc_vencida" | "pago_revisar";
  referencia: string;
  titulo: string;
  detalle: string;
  para: string[];
  abierta_en: string;
  ultimo_envio: string | null;
  envios: number;
  ultimo_error: string | null;
  resuelta_en: string | null;
};

const tipos = { caja_chica: "Caja chica", oc_estimada: "OC por liquidar", arriendo: "Arriendo", oc_vencida: "OC vencidas sin factura", pago_revisar: "Pagos por revisar" } as const;
const cuando = (iso: string) =>
  new Date(iso).toLocaleString("es-CL", { day: "2-digit", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit", timeZone: "America/Santiago" });

export function AlertasPorCorreo() {
  const [filas, setFilas] = useState<Fila[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [revisando, setRevisando] = useState(false);
  const [resultado, setResultado] = useState<string | null>(null);
  const [verResueltas, setVerResueltas] = useState(false);

  const cargar = useCallback(async () => {
    const { data, error } = await supabase
      .from("alertas_correo")
      .select("clave, tipo, referencia, titulo, detalle, para, abierta_en, ultimo_envio, envios, ultimo_error, resuelta_en")
      .order("abierta_en", { ascending: false })
      .limit(100);
    if (error) {
      setError(/alertas_correo/.test(error.message) ? "Falta aplicar la migración 0154." : mensajeParaPersona(error, "alertas por correo"));
      setFilas([]);
      return;
    }
    setFilas((data ?? []) as Fila[]);
  }, []);

  useEffect(() => {
    let vigente = true;
    void (async () => { if (vigente) await cargar(); })();
    return () => { vigente = false; };
  }, [cargar]);

  async function revisarAhora() {
    setRevisando(true);
    setError(null);
    setResultado(null);
    try {
      const { data } = await supabase.auth.getSession();
      const r = await fetch("/api/alertas/revisar/", { method: "POST", headers: { Authorization: `Bearer ${data.session?.access_token ?? ""}` } });
      const j = await r.json();
      if (!r.ok) throw new Error(j.error ?? "No se pudo revisar.");
      setResultado(j.simulado
        ? `Revisado sin enviar (este entorno no manda correos): ${j.detalle.length} ${j.detalle.length === 1 ? "alerta saldría" : "alertas saldrían"}.`
        : `Revisado: ${j.enviadas} ${j.enviadas === 1 ? "alerta nueva" : "alertas nuevas"}, ${j.recordatorios} ${j.recordatorios === 1 ? "recordatorio" : "recordatorios"} y ${j.resueltas} ${j.resueltas === 1 ? "resuelta" : "resueltas"}.`);
      await cargar();
    } catch (e) {
      setError(mensajeParaPersona(e, "revisar alertas"));
    } finally {
      setRevisando(false);
    }
  }

  const visibles = (filas ?? []).filter((f) => verResueltas || !f.resuelta_en);

  return (
    <section className="mt-6 rounded-2xl border border-mist-deep bg-white">
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-mist px-6 py-4">
        <h2 className="text-xs font-semibold uppercase tracking-[0.16em] text-ink-soft">Alertas por correo</h2>
        <button type="button" onClick={() => void revisarAhora()} disabled={revisando}
          className="rounded-full border border-mist-deep px-4 py-1.5 text-xs font-semibold text-ink-soft hover:border-ink hover:text-ink disabled:opacity-60">
          {revisando ? "Revisando…" : "Revisar ahora"}
        </button>
      </div>
      <div className="px-6 py-5">
        <p className="text-sm leading-relaxed text-ink-soft">
          Caja chica por agotarse, OC de valor estimado que terminaron su período sin liquidarse con el estado de pago, arriendos sin OC al día, OC vencidas sin factura y pagos por revisar (de más o sin factura). Estos dos últimos llegan en un solo resumen cada uno. Cada caso manda su correo al
          responsable (con copia a los administradores) y, si sigue igual, un recordatorio cada 3 días. Al resolverse, deja de escribir.
          Se revisa sola una vez al día.
        </p>
        {resultado && <p role="status" className="mt-3 rounded-xl bg-exito-suave px-4 py-2.5 text-sm text-exito">{resultado}</p>}
        {error && <p role="alert" className="mt-3 rounded-xl bg-peligro-suave px-4 py-2.5 text-sm text-peligro">{error}</p>}
        {filas && filas.length > 0 && (
          <label className="mt-4 flex items-center gap-2 text-xs text-ink-soft">
            <input type="checkbox" checked={verResueltas} onChange={(e) => setVerResueltas(e.target.checked)} />
            Ver también las resueltas
          </label>
        )}
        {filas === null ? (
          <p className="mt-4 text-sm text-ink-soft">Cargando…</p>
        ) : visibles.length === 0 ? (
          <p className="mt-4 text-sm text-ink-soft">{filas.length === 0 ? "Todavía no se ha mandado ninguna alerta." : "No hay alertas abiertas."}</p>
        ) : (
          <ul className="mt-4 divide-y divide-mist rounded-xl border border-mist-deep">
            {visibles.map((f) => (
              <li key={f.clave} className="px-4 py-3 text-sm">
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <span className="min-w-0">
                    <span className="block font-semibold text-ink">{f.titulo}</span>
                    <span className="block text-xs text-ink-soft">{tipos[f.tipo]} · {f.referencia} · a {f.para.join(", ") || "nadie"}</span>
                  </span>
                  {f.resuelta_en
                    ? <Chip tono="bueno">Resuelta</Chip>
                    : <Chip tono={f.envios > 1 ? "critico" : "aviso"}>{f.envios === 0 ? "Sin enviar" : f.envios === 1 ? "Avisada" : `Avisada ${f.envios} veces`}</Chip>}
                </div>
                <p className="mt-1 text-xs text-ink-soft">
                  Abierta el {cuando(f.abierta_en)}
                  {f.ultimo_envio ? ` · último correo el ${cuando(f.ultimo_envio)}` : ""}
                  {f.resuelta_en ? ` · resuelta el ${cuando(f.resuelta_en)}` : ""}
                </p>
                {f.ultimo_error && !f.resuelta_en && <p className="mt-1 text-xs text-peligro">No se pudo enviar: {f.ultimo_error}</p>}
              </li>
            ))}
          </ul>
        )}
      </div>
    </section>
  );
}
