import { createClient } from "@supabase/supabase-js";

/**
 * Cliente de Supabase para el navegador.
 *
 * La clave que va acá es la *publishable* (anon), y es pública a propósito:
 * viaja dentro del bundle porque los datos los pide el navegador. Lo que impide
 * que alguien lea datos con ella son las políticas RLS de Postgres
 * (ver `supabase/migraciones/`), no el secreto de la clave.
 *
 * La clave `service_role` NO va nunca acá: se salta RLS y solo se usa desde
 * scripts locales (ver `scripts/sembrar-demo.mjs`).
 */

const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
const anonKey = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;

// Estos valores se incrustan en el build (NEXT_PUBLIC_). Si faltan, el
// error tiene que salir acá y no como un "fetch failed" incomprensible después.
if (!url || !anonKey) {
  throw new Error(
    "Faltan NEXT_PUBLIC_SUPABASE_URL o NEXT_PUBLIC_SUPABASE_ANON_KEY. " +
      "Van en apps/plataforma/.env.local (no en la raíz del repo: Next solo " +
      "lee el .env.local de la carpeta de cada app).",
  );
}

// Supabase consume el fragmento del enlace al iniciar el cliente. Guardamos
// únicamente el tipo de enlace antes de que desaparezca, nunca sus tokens.
export const CLAVE_ENLACE_ACCESO = "valar:enlace-acceso";
if (typeof window !== "undefined") {
  const enlace = new URLSearchParams(window.location.hash.slice(1));
  const tipo = enlace.get("type");
  const token = enlace.get("access_token");
  if ((tipo === "recovery" || tipo === "invite") && token) {
    try {
      const sujeto = JSON.parse(atob(token.split(".")[1].replace(/-/g, "+").replace(/_/g, "/"))).sub;
      if (typeof sujeto === "string") {
        window.sessionStorage.setItem(CLAVE_ENLACE_ACCESO, JSON.stringify({ tipo, sujeto }));
      }
    } catch {
      window.sessionStorage.removeItem(CLAVE_ENLACE_ACCESO);
    }
  }
}

/* ── Ninguna llamada espera para siempre ───────────────────────────────────────
   El navegador no le pone plazo a un fetch: si la conexión queda a medias (Wi-Fi
   de faena, el celular que vuelve de la suspensión, un proxy que se traga la
   respuesta), la promesa no se resuelve nunca. Al abrir la plataforma eso
   dejaba el esqueleto pegado hasta que la persona recargaba, y recargando
   entraba al tiro: no era lentitud (la base responde en ~200 ms), era una
   espera sin fin.

   Con plazo, la llamada colgada falla como un corte de red —`TypeError`, no
   `AbortError`— y entonces sí la reintentan quienes saben hacerlo: Supabase Auth
   vuelve a pedir la renovación del token, PostgREST repite las lecturas y
   `useConsulta` repite las demás. Archivos (storage) y funciones quedan sin
   plazo: una subida grande puede tardar de verdad. */
const PLAZO_MS: [RegExp, number][] = [
  [/\/auth\/v1\//, 15_000],
  // Por sobre el statement_timeout de la base (8 s): un informe pesado alcanza a
  // contestar "tardó de más" antes de que lo corte este plazo.
  [/\/rest\/v1\//, 20_000],
];

function fetchConPlazo(entrada: RequestInfo | URL, init?: RequestInit): Promise<Response> {
  const ruta = typeof entrada === "string" ? entrada : entrada instanceof URL ? entrada.href : entrada.url;
  const plazo = PLAZO_MS.find(([patron]) => patron.test(ruta))?.[1];
  if (!plazo) return fetch(entrada, init);

  const control = new AbortController();
  const externo = init?.signal;
  if (externo) {
    if (externo.aborted) control.abort(externo.reason);
    else externo.addEventListener("abort", () => control.abort(externo.reason), { once: true });
  }
  // El reloj sigue corriendo mientras llega el cuerpo, que también puede quedar a
  // medias. Si la respuesta ya terminó, abortar después no hace nada.
  setTimeout(
    () => control.abort(new TypeError(`Failed to fetch: sin respuesta en ${plazo / 1000} s (tiempo agotado)`)),
    plazo,
  );
  return fetch(entrada, { ...init, signal: control.signal });
}

export const supabase = createClient(url, anonKey, {
  global: { fetch: fetchConPlazo },
  auth: {
    // La sesión vive en localStorage y se renueva sola. No hay servidor que
    // pueda guardarla en una cookie: la app es estática.
    persistSession: true,
    autoRefreshToken: true,
    detectSessionInUrl: true,
  },
});
