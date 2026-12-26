"use client";

import {
  createContext,
  useContext,
  useEffect,
  useState,
  useSyncExternalStore,
} from "react";
import { olvidarConsultas } from "./consulta";
import { reportarError } from "./errores";
import { supabase } from "./supabase";

/**
 * Sesión de la Plataforma Valar, sobre Supabase Auth.
 *
 * El guard visual (`Guardia.tsx`) es comodidad —evita mostrar un panel vacío a
 * quien no entró—, pero no es lo que protege los datos: el muro son las
 * políticas RLS. Aunque alguien se salte la pantalla, Postgres no le devuelve
 * una sola fila sin sesión válida.
 */

/**
 * Qué puede hacer la persona: desde la 0042 sale del ACCESO, no del cargo.
 *
 *   general   "administrador" = todo en todos los módulos; "soporte" = lo
 *             mismo y además cruza empresas. Nulo = lo de sus accesos.
 *   accesos   por módulo, su nivel (administrador, usuario, visualizador,
 *             personalizado)
 *   permisos  lo que le contesta `mis_permisos()`, ya resuelto
 *
 * Todo esto sirve para ESCONDER lo que no corresponde. Quien decide de verdad
 * es el RLS: si la pantalla se equivoca, la base dice que no igual.
 */
export type Nivel = "administrador" | "usuario" | "visualizador" | "personalizado";

export type Usuario = {
  id: string;
  correo: string;
  nombre: string;
  cargo: string;
  /** El cargo del catálogo (`roles`). Es un título: no da permisos. */
  rol: string;
  general: "administrador" | "soporte" | null;
  accesos: Record<string, Nivel>;
  permisos: Set<string>;
  /**
   * La empresa a la que pertenece. Es la que se le pone a todo lo que cree.
   *
   * Hace falta tenerla a mano porque el rol `soporte` VE varias empresas: una
   * consulta sin filtro que antes devolvía una fila ahora puede devolver una
   * por empresa, y las que esperan exactamente una se caen. Ver la 0030.
   */
  empresa: string | null;
  /** Iniciales para el avatar del encabezado. */
  iniciales: string;
};

export type EstadoSesion =
  | { estado: "cargando" }
  | { estado: "sin-sesion" }
  | { estado: "con-sesion"; usuario: Usuario }
  /** Hay sesión, pero no se pudo confirmar con el servidor (red caída o colgada). */
  | { estado: "error"; mensaje: string; reintentar: () => void };

/** "Francisco Valdés" → "FV"; "demo" → "DE". */
function iniciales(nombre: string, correo: string) {
  const partes = nombre.trim().split(/\s+/).filter(Boolean);
  if (partes.length >= 2) return (partes[0][0] + partes[1][0]).toUpperCase();
  const base = partes[0] ?? correo;
  return base.slice(0, 2).toUpperCase();
}

/** Un corte o una espera agotada: se arregla volviendo a pedir, no es un "no tienes acceso". */
const ES_DE_RED = /failed to fetch|network|load failed|fetch failed|tiempo agotado|timed out|timeout|aborted|\b(502|503|504|520|522|524)\b/i;
const INTENTOS_PERFIL = 3;
/* Cada intento de leer el perfil espera a lo más esto. Responde en ~300 ms; el
   plazo general de lecturas (20 s, en supabase.ts) es para informes pesados, y
   con él una sola lectura colgada pasaba los 15 s del aviso de entrada antes de
   reintentarse. */
const PLAZO_PERFIL_MS = 6_000;
const esperar = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

/* En qué paso va la entrada, para que el aviso de "más de 15 s" diga dónde se
   quedó (05-12: se repetía con una persona y el registro no decía en qué). */
let etapaDeEntrada = "esperando la sesión de Supabase";
const inicioDeEntrada = Date.now();
export function comoVaLaEntrada() {
  return `${etapaDeEntrada} · ${Math.round((Date.now() - inicioDeEntrada) / 1000)} s desde que abrió`;
}

/** Trae el perfil del usuario. Si aún no existe, arma uno mínimo con el correo. */
async function cargarUsuario(id: string, correo: string): Promise<Usuario> {
  let perfil, accesos, permisos;
  for (let intento = 1; ; intento++) {
    const pendientes = new Set(["perfil", "accesos", "permisos"]);
    const anotar = () => {
      etapaDeEntrada = `leyendo el acceso (intento ${intento} de ${INTENTOS_PERFIL}); falta: ${[...pendientes].join(", ") || "nada"}`;
    };
    const listo = <T,>(nombre: string) => (r: T) => {
      pendientes.delete(nombre);
      anotar();
      return r;
    };
    anotar();
    const control = new AbortController();
    const reloj = setTimeout(
      () => control.abort(new TypeError(`Failed to fetch: el acceso no respondió en ${PLAZO_PERFIL_MS / 1000} s (tiempo agotado)`)),
      PLAZO_PERFIL_MS,
    );
    [perfil, accesos, permisos] = await Promise.all([
      supabase
        .from("perfiles")
        .select("nombre, cargo, rol, empresa_id, acceso_general")
        .eq("id", id)
        .abortSignal(control.signal)
        .maybeSingle()
        .then(listo("perfil")),
      supabase.from("accesos").select("modulo_id, nivel").eq("usuario_id", id).abortSignal(control.signal).then(listo("accesos")),
      supabase.rpc("mis_permisos").abortSignal(control.signal).then(listo("permisos")),
    ]);
    clearTimeout(reloj);
    const fallo = [perfil, accesos, permisos].find((r) => r.error)?.error;
    if (fallo) etapaDeEntrada = `reintentando el acceso tras: ${fallo.message.slice(0, 120)}`;
    if (!fallo) break;
    if (intento < INTENTOS_PERFIL) {
      await esperar(1000 * intento);
      continue;
    }
    // Un corte de red NO puede terminar en "entra sin accesos": la persona vería
    // la plataforma vacía y ese perfil vacío quedaría guardado. Se avisa y se
    // ofrece reintentar.
    if (ES_DE_RED.test(fallo.message)) throw new Error(fallo.message);
    break;
  }

  // Un fallo que no es de red no debe dejar a nadie fuera: el trigger que crea
  // el perfil puede ir un instante atrasado respecto del primer login. Sin
  // accesos, la persona ve la plataforma vacía, que es lo seguro.
  for (const r of [perfil, accesos, permisos]) {
    if (r.error) console.warn("No se pudo leer el acceso:", r.error.message);
  }

  const data = perfil.data as {
    nombre?: string;
    cargo?: string;
    rol?: string;
    empresa_id?: string | null;
    acceso_general?: Usuario["general"];
  } | null;
  const nombre = data?.nombre?.trim() || correo.split("@")[0];

  return {
    id,
    correo,
    nombre,
    cargo: data?.cargo?.trim() || "Sin cargo asignado",
    rol: data?.rol ?? "lectura",
    general: data?.acceso_general ?? null,
    accesos: Object.fromEntries(
      ((accesos.data ?? []) as { modulo_id: string; nivel: Nivel }[]).map((a) => [a.modulo_id, a.nivel]),
    ),
    permisos: new Set(((permisos.data ?? []) as { permiso_id: string }[]).map((p) => p.permiso_id)),
    empresa: data?.empresa_id ?? null,
    iniciales: iniciales(nombre, correo),
  };
}

/* ── Qué puede, para la pantalla ──────────────────────────────────────────── */

/** Tiene ese permiso (en el módulo que sea). */
export function puede(usuario: Usuario, permiso: string) {
  return usuario.general !== null || usuario.permisos.has(permiso);
}

/** Entra a ese módulo, con el nivel que sea. */
export function entraA(usuario: Usuario, modulo: string) {
  return usuario.general !== null || modulo in usuario.accesos;
}

/** Administra la gente de ese módulo (o de todos). */
export function administra(usuario: Usuario, modulo: string) {
  return usuario.general !== null || usuario.accesos[modulo] === "administrador";
}

/** Administra gente de algún módulo: ve la pantalla de usuarios. */
export function administraAlgo(usuario: Usuario) {
  return usuario.general !== null || Object.values(usuario.accesos).includes("administrador");
}

/**
 * La empresa de quien está mirando, preguntándosela a la base.
 *
 * Es la misma `empresa_actual()` que usa el RLS, así que no hay forma de que
 * la aplicación y las políticas discrepen. Se usa donde una consulta espera
 * UNA fila y el rol `soporte` haría que llegaran varias.
 */
export async function empresaActual(): Promise<string | null> {
  const { data, error } = await supabase.rpc("empresa_actual");
  if (error) {
    console.warn("No se pudo resolver la empresa:", error.message);
    return null;
  }
  return (data as string | null) ?? null;
}

/** Lo que decide qué ve: si no cambió, no hay por qué volver a pintar. */
function huella(u: Usuario) {
  return JSON.stringify([u.nombre, u.cargo, u.rol, u.general, u.empresa, u.accesos, [...u.permisos].sort()]);
}

/* ── El perfil de la última vez ────────────────────────────────────────────────
   Antes, cada vez que se abría la plataforma había que esperar al perfil, los
   accesos y los permisos antes de dibujar nada. Ahora se guarda lo último que se
   leyó (sessionStorage: se borra al cerrar la pestaña) y la pantalla abre con
   eso mientras se confirma por detrás. Es solo para dibujar: quien decide qué
   datos llegan sigue siendo el RLS, así que un perfil viejo no abre nada. */

const CLAVE_USUARIO = "sesion:usuario";

function guardarUsuario(u: Usuario) {
  // También en memoria: la pantalla de ingreso lo lee y, al pasar a los módulos en
  // la misma visita, el panel abre con él de inmediato. Si es el mismo, se deja el
  // objeto que ya está en pantalla.
  const enMemoria = leidoUnaVez?.valor;
  if (!enMemoria || enMemoria.id !== u.id || huella(enMemoria) !== huella(u)) leidoUnaVez = { valor: u };
  try {
    sessionStorage.setItem(CLAVE_USUARIO, JSON.stringify({ ...u, permisos: [...u.permisos] }));
  } catch {
    // Sin almacenamiento: la próxima vez espera, como antes.
  }
}

function olvidarUsuario() {
  leidoUnaVez = { valor: null };
  try {
    sessionStorage.removeItem(CLAVE_USUARIO);
  } catch {
    // Nada que borrar.
  }
}

/** El id de la sesión que Supabase dejó guardada, sin pedir nada a la red. */
function idDeSesionGuardada(): string | null {
  try {
    for (const k of Object.keys(localStorage)) {
      if (!/^sb-.+-auth-token$/.test(k)) continue;
      const id = (JSON.parse(localStorage.getItem(k) ?? "null") as { user?: { id?: string } } | null)?.user?.id;
      if (typeof id === "string") return id;
    }
  } catch {
    // Almacenamiento bloqueado o con otro formato: se espera a Supabase.
  }
  return null;
}

/** El perfil de la última vez, si es de la misma persona que tiene la sesión guardada. */
function usuarioGuardado(): Usuario | null {
  try {
    const texto = sessionStorage.getItem(CLAVE_USUARIO);
    if (!texto) return null;
    const u = JSON.parse(texto) as Omit<Usuario, "permisos"> & { permisos: string[] };
    if (!u?.id || u.id !== idDeSesionGuardada()) return null;
    return { ...u, permisos: new Set(u.permisos) };
  } catch {
    return null;
  }
}

/**
 * Estado de sesión, sincronizado con Supabase.
 *
 * `onAuthStateChange` dispara de inmediato con la sesión guardada, así que no
 * hace falta un `getSession()` aparte: el primer render dice "cargando" y el
 * siguiente ya trae la respuesta.
 */
export function useSesion(): EstadoSesion {
  const [estado, setEstado] = useState<EstadoSesion>({ estado: "cargando" });

  /* Si hay un perfil guardado de esta misma sesión, la pantalla abre con él
     mientras Supabase confirma. Se lee con useSyncExternalStore porque el
     servidor no tiene sessionStorage: el primer dibujo coincide con el suyo
     (null) y React pasa al guardado antes de pintar. */
  const guardado = useSyncExternalStore(sinSuscripcion, usuarioGuardadoEstable, () => null);

  useEffect(() => {
    let vigente = true;
    let actual: { id: string; correo: string; huella: string } | null = null;
    /* Lo que de verdad se está mostrando. Tiene que salir de la misma lectura que
       `guardado`: antes se releía sessionStorage, y al venir del ingreso ahí ya
       estaba el perfil aunque la pantalla no lo tuviera. Se daba por mostrado, no
       se pintaba nunca y la persona quedaba en el esqueleto hasta recargar. */
    const previo = usuarioGuardadoEstable();

    /* Volver a abrir desde cero, como cuando la persona recargaba a mano. */
    const recargarPagina = () => window.location.reload();

    let cargandoId: string | null = null;
    function cargar(id: string, correo: string) {
      if (cargandoId === id) return;
      cargandoId = id;
      cargarUsuario(id, correo)
        .then((usuario) => {
          if (!vigente) return;
          const h = huella(usuario);
          actual = { id, correo, huella: h };
          guardarUsuario(usuario);
          // Si es lo mismo que ya se mostró desde el guardado, no se vuelve a pintar.
          if (previo?.id === id && huella(previo) === h) return;
          setEstado({ estado: "con-sesion", usuario });
        })
        .catch((e: unknown) => {
          if (!vigente) return;
          // Con el perfil de la última vez en pantalla, se sigue trabajando con él
          // y se vuelve a confirmar cuando la persona regrese a la pestaña.
          if (previo?.id === id) {
            console.warn("No se pudo confirmar el acceso:", e);
            actual = { id, correo, huella: huella(previo) };
            return;
          }
          reportarError("entrada: leer el perfil", e);
          setEstado({
            estado: "error",
            mensaje: "No pudimos confirmar tu acceso: la conexión no respondió.",
            reintentar: () => {
              setEstado({ estado: "cargando" });
              cargar(id, correo);
            },
          });
        })
        .finally(() => {
          if (cargandoId === id) cargandoId = null;
        });
    }

    const { data } = supabase.auth.onAuthStateChange((evento, sesion) => {
      if (!sesion?.user) {
        /* Al abrir, Supabase entrega "sin sesión" también cuando no alcanzó a
           renovar el token por un corte de red: la sesión sigue guardada y es
           válida. Mandar a esa persona a la pantalla de ingreso la confunde;
           mejor decirle qué pasó y dejarla reintentar. Si el token de verdad
           venció, Supabase lo borra y acá no queda nada guardado. */
        if (evento === "INITIAL_SESSION" && idDeSesionGuardada()) {
          reportarError("entrada: renovar la sesión", new Error("Supabase no pudo renovar la sesión guardada al abrir"));
          if (vigente) {
            setEstado({
              estado: "error",
              mensaje: "No pudimos renovar tu sesión: la conexión no respondió.",
              reintentar: recargarPagina,
            });
          }
          return;
        }
        actual = null;
        // Lo que vio esta sesión no puede abrirle la pantalla a la siguiente.
        olvidarConsultas();
        olvidarUsuario();
        if (vigente) setEstado({ estado: "sin-sesion" });
        return;
      }

      const { id, email } = sesion.user;
      if (!actual) etapaDeEntrada = `sesión recibida (${evento}), por leer el acceso`;
      // Supabase avisa varias veces (sesión inicial, token renovado): con el mismo
      // usuario ya cargado no hace falta volver a pedir el perfil.
      if (actual?.id === id) return;
      cargar(id, email ?? "");
    });

    /* Los accesos se leían una sola vez, al entrar: si un administrador le
       daba un permiso a alguien que ya estaba adentro, no lo veía hasta
       recargar, y parecía que el cambio no se había guardado. Ahora se releen
       cada vez que vuelve a la pestaña, y solo se cambia el estado si algo
       cambió de verdad, para no hacer que toda la pantalla se vuelva a pintar. */
    function alVolver() {
      if (document.visibilityState !== "visible" || !actual) return;
      const { id, correo, huella: antes } = actual;
      cargarUsuario(id, correo).then((usuario) => {
        if (!vigente || actual?.id !== id) return;
        const ahora = huella(usuario);
        if (ahora === antes) return;
        actual = { id, correo, huella: ahora };
        guardarUsuario(usuario);
        setEstado({ estado: "con-sesion", usuario });
      }).catch((e: unknown) => console.warn("No se pudo releer el acceso:", e));
    }
    document.addEventListener("visibilitychange", alVolver);

    return () => {
      vigente = false;
      data.subscription.unsubscribe();
      document.removeEventListener("visibilitychange", alVolver);
    };
  }, []);

  if (estado.estado === "cargando" && guardado) return { estado: "con-sesion", usuario: guardado };
  return estado;
}

/* El guardado no cambia por fuera mientras la pantalla vive: no hay a qué suscribirse. */
const sinSuscripcion = () => () => {};

/* useSyncExternalStore exige el mismo objeto mientras no cambie: se lee una vez. */
let leidoUnaVez: { valor: Usuario | null } | null = null;
function usuarioGuardadoEstable() {
  if (!leidoUnaVez) leidoUnaVez = { valor: usuarioGuardado() };
  return leidoUnaVez.valor;
}

/** Traduce los errores de Supabase Auth a algo que se pueda leer en pantalla. */
export function mensajeDeError(mensaje: string) {
  if (/invalid login credentials/i.test(mensaje)) {
    return "Correo o contraseña incorrectos.";
  }
  if (/email not confirmed/i.test(mensaje)) {
    return "La cuenta todavía no está confirmada. Escríbenos y la activamos.";
  }
  if (/too many requests|rate limit/i.test(mensaje)) {
    return "Demasiados intentos seguidos. Espera un minuto y vuelve a probar.";
  }
  if (/failed to fetch|network/i.test(mensaje)) {
    return "No se pudo conectar. Revisa tu conexión y vuelve a intentar.";
  }
  return "No se pudo iniciar sesión. Intenta de nuevo en un momento.";
}

/* ── Usuario disponible en todo el panel ──────────────────────────────────────
   El guard (`Guardia.tsx`) resuelve la sesión una sola vez y la reparte por
   contexto. Así los marcos —el simple de /modulos/ y el del módulo con barra
   lateral— no repiten la consulta del perfil. */

const ContextoUsuario = createContext<Usuario | null>(null);

export const ProveedorUsuario = ContextoUsuario.Provider;

/** Solo se puede llamar dentro del guard, que garantiza que hay sesión. */
export function useUsuario(): Usuario {
  const usuario = useContext(ContextoUsuario);
  if (!usuario) {
    throw new Error("useUsuario() se usó fuera de <Guardia>, que es quien lo provee.");
  }
  return usuario;
}

/** Atajo para los botones: `usePuede("gestion.editar")`. */
export function usePuede(permiso: string): boolean {
  return puede(useUsuario(), permiso);
}
