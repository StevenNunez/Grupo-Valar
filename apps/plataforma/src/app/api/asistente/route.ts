import Anthropic from "@anthropic-ai/sdk";
import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { DEFINICIONES, ejecutarHerramienta } from "@/lib/asistente/herramientas";
import { anotarError } from "@/lib/errores-servidor";

/**
 * El asistente de la plataforma. Recibe la conversación, deja que Claude
 * consulte las herramientas de lectura (con el token de la persona, así que
 * pasa por RLS) y devuelve la conversación completa con la respuesta.
 *
 * Solo lo usa quien está en `asistente_acceso` (0133): al principio, Soporte.
 * Cada pregunta queda anotada en `asistente_uso` con los tokens que gastó.
 *
 * La conversación vive en el navegador y viaja entera en cada pregunta: las
 * respuestas de Claude se devuelven tal cual (con sus bloques de razonamiento),
 * como pide la API.
 */

export const maxDuration = 300;

const MODELO = "claude-opus-5-5";
/** Dólares por millón de tokens de Claude Opus 5.5. */
const TARIFA = { entrada: 4, salida: 20, cacheLectura: 0.2, cacheEscritura: 5 };
const MAX_VUELTAS = 8;
const MAX_MENSAJES = 80;
const POR_HORA = 60;

const SISTEMA = `Eres el asistente de la Plataforma Valar, el sistema interno de gestión de Grupo Valar (Chile): contratos con mandantes, abastecimiento (solicitudes, cotizaciones, órdenes de compra a proveedores, recepciones), facturas y pagos a proveedores, y control de gestión.

Respondes preguntas sobre los datos usando las herramientas. Solo lees: no puedes crear, cambiar ni borrar nada; si te piden hacerlo, explica dónde se hace en la plataforma.

Cómo trabajar:
- Usa las herramientas para cada cifra. Nunca inventes montos, fechas ni proveedores.
- Si la pregunta es ambigua en algo que cambia el resultado (qué período, si incluir lo atrasado), elige la lectura más razonable, dila en una línea y responde; no detengas la respuesta por preguntar.
- Montos en pesos chilenos, formato $12.345.678. Fechas DD-MM-AAAA.
- Explica de dónde sale el número: qué se sumó y qué quedó fuera. Separa lo seguro (facturas con vencimiento, cuotas programadas) de lo estimado (OC sin factura, cuya fecha se estima como emisión + días de crédito).
- Menciona aparte lo atrasado (vencía antes y sigue sin pagar): también sale de caja, pero no "vence" en el período.
- Sé breve: primero la respuesta en una o dos líneas, luego el desglose. Usa tablas Markdown simples (| col | col |) cuando ayuden, viñetas con "- " y **negrita** solo para la cifra principal. Sin títulos grandes.
- Responde en español de Chile.

Reglas del negocio útiles:
- Una OC emitida ya es gasto de su mes. Se paga solo con factura; el plazo de pago corre desde la factura (días de crédito del proveedor o el plazo general de Pagos, 30 días).
- Una factura que cobra algo no recibido queda retenida hasta que llegue o venga la nota de crédito.
- Una factura grande puede pagarse en cuotas con fechas programadas.
- Borradores y OC anuladas no cuentan.
- Valar paga a proveedores los jueves: agrupa por jueves de pago cuando hables de semanas.
- Hay pagos mensuales fijos (arriendos, internet, correo) que no vienen de una OC: la proyección los trae como tipo 'mensual', con fecha estimada. Se administran en Pagos → «Pagos mensuales».
- Reporta por centro de costo: Carpas es un anexo de Misceláneos y se muestra aparte.`;

const usos = new Map<string, number[]>();
function demasiadas(usuario: string) {
  const ahora = Date.now();
  const lista = (usos.get(usuario) ?? []).filter((t) => ahora - t < 3_600_000);
  lista.push(ahora);
  usos.set(usuario, lista);
  return lista.length > POR_HORA;
}

async function sesion(pedido: Request): Promise<{ sb: SupabaseClient; usuario: string } | null> {
  const token = pedido.headers.get("authorization")?.replace(/^Bearer\s+/i, "");
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const anon = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
  if (!token || !url || !anon) return null;
  const sb = createClient(url, anon, {
    global: { headers: { Authorization: `Bearer ${token}` } },
    auth: { persistSession: false, autoRefreshToken: false },
  });
  const { data, error } = await sb.auth.getUser(token);
  if (error || !data.user) return null;
  const { data: puede } = await sb.rpc("puede_usar_asistente");
  return puede === true ? { sb, usuario: data.user.id } : null;
}

const json = (cuerpo: unknown, status = 200) => Response.json(cuerpo, { status });

/** Lo mínimo para no mandarle a la API algo que no es una conversación. */
function conversacionValida(m: unknown): m is Anthropic.Beta.BetaMessageParam[] {
  if (!Array.isArray(m) || m.length === 0 || m.length > MAX_MENSAJES) return false;
  if (!m.every((x) => x && (x.role === "user" || x.role === "assistant") && (typeof x.content === "string" || Array.isArray(x.content)))) return false;
  const ultimo = m[m.length - 1];
  return ultimo.role === "user" && typeof ultimo.content === "string" && ultimo.content.trim().length > 0 && ultimo.content.length <= 4000;
}

function hoyEnChile() {
  return new Intl.DateTimeFormat("es-CL", { timeZone: "America/Santiago", weekday: "long", day: "2-digit", month: "long", year: "numeric" }).format(new Date())
    + " (" + new Intl.DateTimeFormat("en-CA", { timeZone: "America/Santiago" }).format(new Date()) + ")";
}

export async function POST(pedido: Request) {
  const s = await sesion(pedido);
  if (!s) return json({ ok: false, error: "Tu cuenta no tiene acceso al asistente." }, 403);
  if (!process.env.ANTHROPIC_API_KEY) return json({ ok: false, error: "Falta ANTHROPIC_API_KEY en el servidor." }, 500);
  if (demasiadas(s.usuario)) return json({ ok: false, error: "Demasiadas preguntas en la última hora. Espera un poco." }, 429);

  let mensajes: Anthropic.Beta.BetaMessageParam[];
  try {
    const cuerpo = (await pedido.json()) as { mensajes?: unknown };
    if (!conversacionValida(cuerpo.mensajes)) return json({ ok: false, error: "La conversación no es válida." }, 400);
    mensajes = cuerpo.mensajes;
  } catch {
    return json({ ok: false, error: "La conversación no es válida." }, 400);
  }
  const pregunta = String(mensajes[mensajes.length - 1].content).slice(0, 500);

  const { data: empresaId } = await s.sb.rpc("empresa_actual");
  const { data: empresa } = await s.sb.from("empresas").select("nombre").eq("id", String(empresaId ?? "")).maybeSingle();
  const contexto = `Hoy es ${hoyEnChile()}. Empresa: ${empresa?.nombre ?? "—"}.`;

  const cliente = new Anthropic();
  const gasto: Gasto = { entrada: 0, salida: 0, cacheLectura: 0, cacheEscritura: 0, herramientas: 0 };

  try {
    for (let vuelta = 0; vuelta < MAX_VUELTAS; vuelta++) {
      const r = await cliente.beta.messages.create({
        model: MODELO,
        max_tokens: 16000,
        betas: ["server-side-fallback-2026-07-01"],
        fallbacks: "default",
        thinking: { type: "adaptive" },
        output_config: { effort: "medium" },
        cache_control: { type: "ephemeral" },
        // Lo fijo primero (se cachea); la fecha de hoy va aparte, al final.
        system: [
          { type: "text", text: SISTEMA },
          { type: "text", text: contexto },
        ],
        tools: DEFINICIONES,
        messages: mensajes,
      });

      gasto.entrada += r.usage.input_tokens;
      gasto.salida += r.usage.output_tokens;
      gasto.cacheLectura += r.usage.cache_read_input_tokens ?? 0;
      gasto.cacheEscritura += r.usage.cache_creation_input_tokens ?? 0;
      mensajes = [...mensajes, { role: "assistant", content: r.content }];

      if (r.stop_reason === "refusal") {
        await anotar(s, pregunta, gasto);
        return json({ ok: true, mensajes, texto: "No puedo responder esa pregunta." });
      }
      if (r.stop_reason !== "tool_use") {
        await anotar(s, pregunta, gasto);
        const texto = r.content.filter((b) => b.type === "text").map((b) => b.text).join("\n\n").trim();
        return json({ ok: true, mensajes, texto: texto || "No tengo una respuesta para eso.", costoUsd: costo(gasto) });
      }

      const llamadas = r.content.filter((b): b is Anthropic.Beta.BetaToolUseBlock => b.type === "tool_use");
      gasto.herramientas += llamadas.length;
      const resultados = await Promise.all(
        llamadas.map(async (b): Promise<Anthropic.Beta.BetaToolResultBlockParam> => {
          const salida = await ejecutarHerramienta(s.sb, b.name, b.input);
          const conError = !!salida && typeof salida === "object" && "error" in salida;
          return { type: "tool_result", tool_use_id: b.id, content: JSON.stringify(salida), is_error: conError };
        }),
      );
      mensajes = [...mensajes, { role: "user", content: resultados }];
    }
    await anotar(s, pregunta, gasto);
    return json({ ok: false, error: "La pregunta necesitó demasiadas consultas. Prueba acotarla (un período, un contrato)." }, 422);
  } catch (e) {
    await anotar(s, pregunta, gasto);
    if (e instanceof Anthropic.RateLimitError) return json({ ok: false, error: "El asistente está saturado. Intenta en un minuto." }, 429);
    if (e instanceof Anthropic.AuthenticationError) return json({ ok: false, error: "La llave de Anthropic no es válida." }, 500);
    await anotarError({ origen: "servidor", donde: "api/asistente", error: e });
    return json({ ok: false, error: "El asistente no pudo responder. Intenta de nuevo." }, 502);
  }
}

type Gasto = { entrada: number; salida: number; cacheLectura: number; cacheEscritura: number; herramientas: number };

function costo(g: Gasto) {
  return (g.entrada * TARIFA.entrada + g.salida * TARIFA.salida + g.cacheLectura * TARIFA.cacheLectura + g.cacheEscritura * TARIFA.cacheEscritura) / 1e6;
}

/** Nunca lanza: anotar el gasto no puede romper la respuesta. */
async function anotar(s: { sb: SupabaseClient }, pregunta: string, g: Gasto) {
  try {
    await s.sb.from("asistente_uso").insert({
      pregunta,
      modelo: MODELO,
      tokens_entrada: g.entrada,
      tokens_salida: g.salida,
      tokens_cache_lectura: g.cacheLectura,
      tokens_cache_escritura: g.cacheEscritura,
      herramientas: g.herramientas,
      costo_usd: Number(costo(g).toFixed(5)),
    });
  } catch {
    /* sin registro, pero con respuesta */
  }
}
