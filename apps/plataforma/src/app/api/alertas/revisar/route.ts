import { createClient } from "@supabase/supabase-js";
import { revisarAlertas } from "@/lib/alertas-correo";
import { supabaseDeServicio } from "@/lib/supabase-servidor";
import { anotarError } from "@/lib/errores-servidor";

/**
 * Alertas por correo (0154).
 *
 * GET  → el cron de Vercel, una vez al día, con `Authorization: Bearer CRON_SECRET`
 *        (Vercel lo pone solo si la variable existe). Revisa todas las empresas.
 * POST → «Revisar ahora» de un administrador general, con su token de Supabase.
 *        Revisa solo su empresa. `?probar=1` en la empresa demo manda de verdad
 *        aunque no sea producción (todo va a ALERTAS_DEMO_A / ADMIN_EMAIL).
 */

export const maxDuration = 60;

const URL_PRODUCCION = "https://plataforma.grupovalar.cl";
const urlBase = (pedido: Request) =>
  process.env.PLATAFORMA_URL?.trim() || (process.env.VERCEL_ENV === "production" ? URL_PRODUCCION : new URL(pedido.url).origin);

export async function GET(pedido: Request) {
  const secreto = process.env.CRON_SECRET?.trim();
  if (!secreto || pedido.headers.get("authorization") !== `Bearer ${secreto}`) {
    return Response.json({ error: "Sin acceso." }, { status: 401 });
  }
  const sb = supabaseDeServicio();
  if (!sb) return Response.json({ error: "Falta la clave de servicio." }, { status: 500 });
  try {
    const r = await revisarAlertas(sb, { urlBase: urlBase(pedido) });
    return Response.json({ enviadas: r.enviadas, recordatorios: r.recordatorios, resueltas: r.resueltas, simulado: r.simulado });
  } catch (e) {
    await anotarError({ origen: "servidor", donde: "alertas: cron", error: e });
    return Response.json({ error: e instanceof Error ? e.message : String(e) }, { status: 500 });
  }
}

export async function POST(pedido: Request) {
  const token = pedido.headers.get("authorization")?.replace(/^Bearer\s+/i, "");
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const anon = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
  if (!token || !url || !anon) return Response.json({ error: "Sin sesión." }, { status: 401 });
  const usuario = createClient(url, anon, {
    global: { headers: { Authorization: `Bearer ${token}` } },
    auth: { persistSession: false, autoRefreshToken: false },
  });
  const { data: quien, error } = await usuario.auth.getUser(token);
  if (error || !quien.user) return Response.json({ error: "Sin sesión." }, { status: 401 });
  const [{ data: admin }, { data: empresa }] = await Promise.all([
    usuario.rpc("es_admin_general"),
    usuario.rpc("empresa_actual"),
  ]);
  if (admin !== true || typeof empresa !== "string") {
    return Response.json({ error: "Solo un administrador general puede revisar las alertas." }, { status: 403 });
  }

  const sb = supabaseDeServicio();
  if (!sb) return Response.json({ error: "Falta la clave de servicio." }, { status: 500 });
  try {
    const probarDemo = new URL(pedido.url).searchParams.get("probar") === "1";
    const r = await revisarAlertas(sb, { empresa, urlBase: urlBase(pedido), probarDemo });
    return Response.json(r);
  } catch (e) {
    await anotarError({ origen: "servidor", donde: "alertas: revisar ahora", error: e, usuarioId: quien.user.id, empresaId: empresa });
    return Response.json({ error: e instanceof Error ? e.message : String(e) }, { status: 500 });
  }
}
