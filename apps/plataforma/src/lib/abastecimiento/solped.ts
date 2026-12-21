"use client";

import { traerTodo } from "../paginar";
import { CONTRATO_OFICINA } from "../contratos";
import { supabase } from "../supabase";

/* ── SOLPED ───────────────────────────────────────────────────────────────── */

export type EstadoSolped =
  | "borrador"
  | "en-aprobacion"
  | "aprobada"
  | "en-cotizacion"
  | "cotizada"
  | "en-compra"
  | "parcial"
  /** Llegó a Valar; falta que quien pidió confirme que se lo entregaron (0166). */
  | "por-entregar"
  | "cerrada"
  | "rechazada"
  | "anulada";

/** El camino normal de una solicitud, en orden. */
export const etapasSolped: EstadoSolped[] = [
  "borrador",
  "en-aprobacion",
  "aprobada",
  "en-cotizacion",
  "cotizada",
  "en-compra",
  "parcial",
  "por-entregar",
  "cerrada",
];

export const nombreEstadoSolped: Record<EstadoSolped, string> = {
  borrador: "Borrador",
  "en-aprobacion": "En aprobación",
  aprobada: "Aprobada",
  "en-cotizacion": "En cotización",
  cotizada: "Cotizada",
  "en-compra": "En compra",
  parcial: "Recepción parcial",
  "por-entregar": "Por entregar",
  cerrada: "Cerrada",
  rechazada: "Rechazada",
  anulada: "Anulada",
};

/* ── SOLPED y SOLCOT (0132) ─────────────────────────────────────────────────
   Las dos viven en la misma tabla y comparten el motor de cotizar:
     · SOLPED: se aprueba, se cotiza, se compra y se recibe.
     · SOLCOT: solo pide precios. Va directo a Abastecimiento (sin aprobación)
       y termina sola al llegar la tercera cotización. Si se decide comprar,
       se convierte en SOLPED. */

export type TipoSolicitud = "solped" | "solcot";

/** Con cuántas cotizaciones recibidas queda cotizada una SOLCOT (lo cierra la base, 0132). */
export const COTIZACIONES_SOLCOT = 3;

/** La SOLCOT usa los mismos estados, pero no todos dicen lo mismo. */
export const nombreEstadoSolcot: Partial<Record<EstadoSolped, string>> = {
  borrador: "Borrador",
  aprobada: "Por cotizar",
  "en-cotizacion": "En cotización",
  cotizada: "Cotizada",
  anulada: "Anulada",
};

export const nombreEstado = (s: { tipo: TipoSolicitud; estado: EstadoSolped }) =>
  (s.tipo === "solcot" ? nombreEstadoSolcot[s.estado] : undefined) ?? nombreEstadoSolped[s.estado];

/** El prefijo del número y del código de cada tipo. */
export const prefijoSolicitud: Record<TipoSolicitud, { numero: string; id: string }> = {
  solped: { numero: "SOLPED", id: "SP" },
  solcot: { numero: "SOLCOT", id: "SCT" },
};

/** "SOLPED-MISC-003" en el contrato C-MISC → "SP-MISC-003". */
export function idDeSolicitud(tipo: TipoSolicitud, contratoId: string, numero: string) {
  const n = /(\d+)\s*$/.exec(numero)?.[1] ?? numero.replace(/\D/g, "");
  return `${prefijoSolicitud[tipo].id}-${contratoId.replace(/^C-/, "")}-${n}`;
}

/**
 * Antes de aplicar la 0132 la columna `tipo` no existe: la lista de SOLPED se
 * sigue viendo sin filtrar (todas eran SOLPED), en vez de caerse.
 */
const faltaTipo = (e: { message: string } | null) => !!e && /tipo/.test(e.message) && /exist|column/i.test(e.message);

export type Prioridad = "normal" | "alta" | "urgente";

export const prioridades: { id: Prioridad; titulo: string }[] = [
  { id: "normal", titulo: "Normal" },
  { id: "alta", titulo: "Alta" },
  { id: "urgente", titulo: "Urgente" },
];

export const tiposGasto = [
  { id: "ordinario" as const, titulo: "No reembolsable" },
  { id: "reembolsable" as const, titulo: "Reembolsable" },
];

export type Solped = {
  /** El anexo al que se carga (0059); nulo = contrato base. */
  anexoId: string | null;
  id: string;
  numero: string;
  contratoId: string;
  contrato: string;
  solicitanteNombre: string;
  solicitanteCargo: string | null;
  area: string | null;
  fechaEmision: string;
  fechaRequerida: string | null;
  tipoGasto: "ordinario" | "reembolsable";
  prioridad: Prioridad;
  estado: EstadoSolped;
  items: number;
  cantidadPedida: number;
  cantidadComprada: number;
  cantidadRecibida: number;
  compradoNeto: number;
  diasAbierta: number;
  /* 0132 */
  tipo: TipoSolicitud;
  /** En una SOLPED: la SOLCOT de la que salió. */
  origenSolcotId: string | null;
  origenSolcotNumero: string | null;
  /** En una SOLCOT: la SOLPED en que se convirtió. */
  solpedGeneradaId: string | null;
  solpedGeneradaNumero: string | null;
  cotizacionesRecibidas: number;
  motivoCierre: string | null;
  /** Quien la pidió (0166): para decirle «Por recibir tú». Nulo antes de la 0166 o sin cuenta. */
  solicitanteId: string | null;
};

type FilaSolped = {
  tipo?: TipoSolicitud | null;
  origen_solcot_id?: string | null;
  origen_solcot_numero?: string | null;
  solped_generada_id?: string | null;
  solped_generada_numero?: string | null;
  cotizaciones_recibidas?: number | null;
  motivo_cierre?: string | null;
  solicitante_id?: string | null;
  anexo_id?: string | null;
  id: string;
  numero: string;
  contrato_id: string;
  contrato: string;
  solicitante_nombre: string;
  solicitante_cargo: string | null;
  area: string | null;
  fecha_emision: string;
  fecha_requerida: string | null;
  tipo_gasto: "ordinario" | "reembolsable";
  prioridad: Prioridad;
  estado: EstadoSolped;
  items: number;
  cantidad_pedida: number;
  cantidad_comprada: number;
  cantidad_recibida: number;
  comprado_neto: number;
  dias_abierta: number;
};

export async function cargarSolped(): Promise<Solped[]> {
  // Todas, no solo las primeras 1000 que devuelve la API por defecto.
  const data = await traerTodo<FilaSolped>(
    (desde, hasta) =>
      supabase
        .from("solped_resumen")
        .select("*")
        .order("fecha_emision", { ascending: false })
        .order("id")
        .range(desde, hasta) as unknown as PromiseLike<{ data: FilaSolped[] | null; error: { message: string } | null }>,
  );

  return data.map(mapearSolped);
}

/* ── La lista de Solicitudes, por partes ───────────────────────────────────────
   Abre con las más recientes; el resto se busca. Filtros, buscador y orden se
   resuelven en la base. */

export type OrdenDeListaSolped = "numero-desc" | "numero-asc" | "fecha-desc" | "fecha-asc" | "requerida" | "antiguedad" | "solicitante";

export type FiltrosSolped = {
  /** SOLPED o SOLCOT: cada una tiene su pantalla. */
  tipo: TipoSolicitud;
  /** Nulo = todos. Es lo que la base puede decidir del filtro de estado. */
  estados: EstadoSolped[] | null;
  /** Para «abiertas»: todo menos estos. */
  excluir: EstadoSolped[] | null;
  /** «Faltan ítems por comprar»: al menos algo ya comprado. */
  conCompra: boolean;
  /** «Solo las mías»: el id de quien mira. Nulo = de todos. */
  solicitante: string | null;
  /** Id del contrato, o vacío para todos. */
  contrato: string;
  /** Un anexo elegido: sus ids (el anexo y sus adendas). Nulo = todo el contrato. */
  anexos: string[] | null;
  mes: string;
  texto: string;
  orden: OrdenDeListaSolped;
};

const limpiarBusqueda = (t: string) => t.replace(/[,()*%\\"]/g, " ").replace(/\s+/g, " ").trim();

export async function cargarPaginaSolped(f: FiltrosSolped, desde: number, cuantos: number): Promise<Solped[]> {
  try {
    return await paginaSolped(f, desde, cuantos, true);
  } catch (e) {
    // Sin la 0132 no hay SOLCOT: la lista de SOLPED se ve completa.
    if (f.tipo === "solped" && faltaTipo(e as Error)) return paginaSolped(f, desde, cuantos, false);
    if (f.tipo === "solcot" && faltaTipo(e as Error)) return [];
    throw e;
  }
}

async function paginaSolped(f: FiltrosSolped, desde: number, cuantos: number, porTipo: boolean): Promise<Solped[]> {
  let q = supabase.from("solped_resumen").select("*");

  if (porTipo) q = q.eq("tipo", f.tipo);
  if (f.estados) q = q.in("estado", f.estados);
  if (f.excluir) q = q.not("estado", "in", `(${f.excluir.join(",")})`);
  if (f.conCompra) q = q.gt("cantidad_comprada", 0);
  if (f.solicitante) q = q.eq("solicitante_id", f.solicitante);
  if (f.contrato) q = q.eq("contrato_id", f.contrato);
  if (f.anexos) q = q.in("anexo_id", f.anexos);
  if (f.mes) {
    const [a, m] = f.mes.split("-").map(Number);
    const siguiente = m === 12 ? `${a + 1}-01-01` : `${a}-${String(m + 1).padStart(2, "0")}-01`;
    q = q.gte("fecha_emision", `${f.mes}-01`).lt("fecha_emision", siguiente);
  }

  const texto = limpiarBusqueda(f.texto);
  if (texto) {
    q = q.or(
      ["numero", "solicitante_nombre", "solicitante_cargo", "area", "contrato_id", "contrato"]
        .map((c) => `${c}.ilike.*${texto}*`)
        .join(","),
    );
  }

  switch (f.orden) {
    case "numero-desc": q = q.order("numero", { ascending: false }); break;
    case "numero-asc": q = q.order("numero", { ascending: true }); break;
    case "fecha-asc": q = q.order("fecha_emision", { ascending: true }); break;
    case "requerida": q = q.order("fecha_requerida", { ascending: true, nullsFirst: false }); break;
    case "antiguedad": q = q.order("dias_abierta", { ascending: false }); break;
    case "solicitante": q = q.order("solicitante_nombre", { ascending: true }); break;
    default: q = q.order("fecha_emision", { ascending: false });
  }
  // Desempate fijo: sin él, las páginas siguientes pueden repetir o saltarse filas.
  const { data, error } = await q.order("id").range(desde, desde + cuantos - 1);
  if (error) throw new Error(error.message);
  return ((data ?? []) as FilaSolped[]).map(mapearSolped);
}

export type ResumenSolped = {
  cantidad: number;
  porAprobar: number;
  abiertas: number;
  /** Abiertas con más de 7 días. */
  trabadas: number;
  urgentes: number;
  meses: string[];
  /** Lo justo de cada solicitud para contar cuántas caen en cada filtro, sin otra consulta. */
  filas: FilaParaContar[];
};

export type FilaParaContar = {
  id: string;
  estado: EstadoSolped;
  solicitanteId: string | null;
  contratoId: string;
  anexoId: string | null;
  mes: string;
  cantidadComprada: number;
};

/** Las cifras de arriba de la pantalla, sobre TODAS las solicitudes de ese tipo. */
export async function cargarResumenSolped(tipo: TipoSolicitud = "solped"): Promise<ResumenSolped> {
  type Fila = {
    id: string;
    estado: EstadoSolped;
    prioridad: Prioridad;
    dias_abierta: number;
    fecha_emision: string;
    solicitante_id: string | null;
    contrato_id: string;
    anexo_id: string | null;
    cantidad_comprada: number | null;
  };
  const traer = (porTipo: boolean) =>
    traerTodo<Fila>((desde, hasta) => {
      let q = supabase.from("solped_resumen").select("id, estado, prioridad, dias_abierta, fecha_emision, solicitante_id, contrato_id, anexo_id, cantidad_comprada");
      if (porTipo) q = q.eq("tipo", tipo);
      return q.order("id").range(desde, hasta) as unknown as PromiseLike<{ data: Fila[] | null; error: { message: string } | null }>;
    });
  let filas: Fila[];
  try {
    filas = await traer(true);
  } catch (e) {
    if (!faltaTipo(e as Error)) throw e;
    filas = tipo === "solped" ? await traer(false) : [];
  }
  /* En una SOLCOT, «cotizada» es el final: ya no espera a nadie. */
  const cerrada = (e: EstadoSolped) =>
    e === "cerrada" || e === "rechazada" || e === "anulada" || (tipo === "solcot" && e === "cotizada");
  const abiertas = filas.filter((s) => !cerrada(s.estado));
  return {
    cantidad: filas.length,
    porAprobar: filas.filter((s) => s.estado === (tipo === "solcot" ? "aprobada" : "en-aprobacion")).length,
    abiertas: abiertas.length,
    trabadas: abiertas.filter((s) => Number(s.dias_abierta) > 7).length,
    urgentes: abiertas.filter((s) => s.prioridad === "urgente").length,
    meses: [...new Set(filas.map((s) => s.fecha_emision.slice(0, 7)))].sort().reverse(),
    filas: filas.map((s) => ({
      id: s.id,
      estado: s.estado,
      solicitanteId: s.solicitante_id ?? null,
      contratoId: s.contrato_id,
      anexoId: s.anexo_id ?? null,
      mes: s.fecha_emision.slice(0, 7),
      cantidadComprada: Number(s.cantidad_comprada ?? 0),
    })),
  };
}

/** Solo los números y contratos, para proponer el siguiente N° al crear una solicitud. */
export type NumeroDeSolped = Pick<Solped, "numero" | "contratoId">;

export async function cargarNumerosSolped(): Promise<NumeroDeSolped[]> {
  type Fila = { numero: string; contrato_id: string };
  const filas = await traerTodo<Fila>(
    (desde, hasta) =>
      supabase
        .from("solped_resumen")
        .select("numero, contrato_id")
        .order("id")
        .range(desde, hasta) as unknown as PromiseLike<{ data: Fila[] | null; error: { message: string } | null }>,
  );
  return filas.map((f) => ({ numero: f.numero, contratoId: f.contrato_id }));
}

/** Una solicitud por su código, esté o no en la página de la lista que se ve (para abrirla desde un aviso). */
export async function cargarSolpedPorId(id: string): Promise<Solped | null> {
  const { data, error } = await supabase.from("solped_resumen").select("*").eq("id", id).maybeSingle();
  if (error) throw new Error(error.message);
  return data ? mapearSolped(data as FilaSolped) : null;
}

/**
 * Da por terminada una solicitud a mano, con su motivo.
 *
 * Es para lo que la plataforma no puede deducir sola: se compró por fuera (una
 * orden hecha directo, sin pasar por la cotización), ya no se necesita, o lo
 * que falta no se va a comprar. Con todo comprado y recibido por sus órdenes, se
 * cierra sola (0123) y esto no hace falta. El motivo queda en la solicitud: es
 * lo que distingue un cierre a mano de uno automático.
 */
export async function darPorTerminadaSolped(id: string, motivo: string) {
  const texto = motivo.trim();
  if (!texto) throw new Error("Escribe por qué se da por terminada.");
  const { error } = await supabase.from("solped").update({ estado: "cerrada", motivo_cierre: texto }).eq("id", id);
  if (error) throw new Error(error.message);
}

/**
 * Termina una SOLCOT sin llegar a las tres cotizaciones (solo hay dos
 * proveedores, ya no se necesita el precio…). Con algún precio queda
 * «Cotizada»; sin ninguno, «Anulada». El motivo queda en la SOLCOT y la base ya
 * no la mueve sola (0132).
 */
export async function darPorTerminadaSolcot(id: string, motivo: string, recibidas: number) {
  const texto = motivo.trim();
  if (!texto) throw new Error("Escribe por qué se da por terminada.");
  const { error } = await supabase
    .from("solped")
    .update({ estado: recibidas > 0 ? "cotizada" : "anulada", motivo_cierre: texto })
    .eq("id", id)
    .eq("tipo", "solcot");
  if (error) throw new Error(error.message);
}

/** Manda la SOLCOT a Abastecimiento. No pasa por aprobación: no compromete plata. */
export async function enviarSolcot(id: string) {
  const { error } = await supabase
    .from("solped")
    .update({ estado: "aprobada" })
    .eq("id", id)
    .eq("tipo", "solcot")
    .eq("estado", "borrador");
  if (error) throw new Error(error.message);
}

/**
 * Convierte una SOLCOT en SOLPED (0132): la SOLPED nace en aprobación, con los
 * mismos ítems y con las cotizaciones que ya respondieron. El número sigue la
 * serie de SOLPED del contrato, igual que una creada a mano.
 */
export async function convertirSolcotEnSolped(
  solcot: Pick<Solped, "id" | "contratoId">,
  numeros: NumeroDeSolped[],
  contrato: { id: string; nombreCorto?: string } | undefined,
): Promise<{ id: string; numero: string }> {
  const numero = siguienteNumeroSolped(numeros, contrato ?? { id: solcot.contratoId });
  const id = idDeSolicitud("solped", solcot.contratoId, numero);
  const { data, error } = await supabase.rpc("convertir_solcot_en_solped", {
    p_solcot: solcot.id,
    p_id: id,
    p_numero: numero,
  });
  if (error) throw new Error(error.message);
  return { id: (data as string) ?? id, numero };
}

function mapearSolped(f: FilaSolped): Solped {
  return {
    tipo: f.tipo ?? "solped",
    origenSolcotId: f.origen_solcot_id ?? null,
    origenSolcotNumero: f.origen_solcot_numero ?? null,
    solpedGeneradaId: f.solped_generada_id ?? null,
    solpedGeneradaNumero: f.solped_generada_numero ?? null,
    cotizacionesRecibidas: Number(f.cotizaciones_recibidas ?? 0),
    motivoCierre: f.motivo_cierre ?? null,
    solicitanteId: f.solicitante_id ?? null,
    anexoId: (f.anexo_id as string | null | undefined) ?? null,
    id: f.id,
    numero: f.numero,
    contratoId: f.contrato_id,
    contrato: f.contrato,
    solicitanteNombre: f.solicitante_nombre,
    solicitanteCargo: f.solicitante_cargo,
    area: f.area,
    fechaEmision: f.fecha_emision,
    fechaRequerida: f.fecha_requerida,
    tipoGasto: f.tipo_gasto,
    prioridad: f.prioridad,
    estado: f.estado,
    items: Number(f.items),
    cantidadPedida: Number(f.cantidad_pedida),
    cantidadComprada: Number(f.cantidad_comprada),
    cantidadRecibida: Number(f.cantidad_recibida),
    compradoNeto: Number(f.comprado_neto),
    diasAbierta: Number(f.dias_abierta),
  };
}

export type ItemSolped = {
  id: string;
  solpedId: string;
  linea: number;
  /** Como lo escribió faena. */
  descripcion: string;
  unidad: string;
  cantidad: number;
  categoriaId: string | null;
  /** Solo en solicitudes de Oficina Central (0122): su categoría de oficina. */
  categoriaOficina: string | null;
  observacion: string | null;
  /** Del maestro, cuando el ítem quedó enlazado. */
  articuloId: string | null;
  /** El material en Pagnol, si se eligió de ahí. Solo la referencia. */
  pagnolMaterialId: string | null;
  /** Con el que hay que pedirlo: el técnico si se conoce, si no el de faena. */
  nombreParaPedir: string;
  /** El nombre técnico que ya tiene el artículo del catálogo; nulo si aún no lo tiene. */
  nombreTecnico: string | null;
  especificacion: string | null;
};

export async function cargarItemsDeSolped(solpedId: string): Promise<ItemSolped[]> {
  /* Se trae el artículo enlazado para saber con qué nombre pedirlo: faena pide
     "lentes oscuros" y al proveedor hay que decirle "LENTE MAX FENIX IN OUT".
     Ver `lib/articulos.ts` para por qué son dos nombres y no uno. */
  const { data, error } = await supabase
    .from("solped_items")
    .select("*, articulos(nombre, nombre_tecnico, especificacion)")
    .eq("solped_id", solpedId)
    .order("linea");

  if (error) throw new Error(error.message);

  return (data ?? []).map((f: Record<string, unknown>) => {
    const articulo = [f.articulos].flat()[0] as
      | { nombre: string; nombre_tecnico: string | null; especificacion: string | null }
      | undefined;
    const descripcion = f.descripcion as string;

    return {
      id: f.id as string,
      solpedId: f.solped_id as string,
      linea: Number(f.linea),
      descripcion,
      unidad: f.unidad as string,
      cantidad: Number(f.cantidad),
      categoriaId: (f.categoria_id as string | null) ?? null,
      categoriaOficina: (f.categoria_oficina as string | null) ?? null,
      observacion: (f.observacion as string | null) ?? null,
      articuloId: (f.articulo_id as string | null) ?? null,
      pagnolMaterialId: (f.pagnol_material_id as string | null) ?? null,
      nombreParaPedir: articulo?.nombre_tecnico?.trim() || descripcion,
      nombreTecnico: articulo?.nombre_tecnico?.trim() || null,
      especificacion: articulo?.especificacion ?? null,
    };
  });
}

/**
 * El centro de costo de una solicitud de Oficina Central (0122). Va aparte
 * porque `solped_resumen` no lo trae; sin dato, «general».
 */
export async function cargarCentroDeSolped(solpedId: string): Promise<string> {
  const { data } = await supabase.from("solped").select("centro_costo").eq("id", solpedId).maybeSingle();
  return ((data as { centro_costo?: string | null } | null)?.centro_costo) ?? "general";
}

/** Una cotización suelta, para lo que la vista del comparativo no expone. */
export async function cargarCotizacion(id: string) {
  const { data, error } = await supabase
    .from("cotizaciones")
    .select("observaciones, validez_hasta")
    .eq("id", id)
    .maybeSingle();

  if (error) throw new Error(error.message);
  return {
    observaciones: (data?.observaciones as string | null) ?? null,
    validezHasta: (data?.validez_hasta as string | null) ?? null,
  };
}

/**
 * El número que le toca a la próxima solicitud.
 *
 * Se calcula en la app y no con una función SQL por la misma razón que el
 * correlativo de la orden de compra: PostgREST sirve desde una caché de esquema
 * y una función recién creada puede no existir todavía para el cliente.
 *
 * Compara la parte numérica, no el texto: "SOLPED-9" no le gana a "SOLPED-097".
 */
export function siguienteNumeroSolped(
  todas: NumeroDeSolped[],
  contrato?: { id: string; nombreCorto?: string },
  tipo: TipoSolicitud = "solped",
) {
  /* SOLPED y SOLCOT llevan series separadas (0132): la SOLCOT-MISC-005 no le
     corre el número a la siguiente SOLPED-MISC. Se separan por el prefijo y no
     por la columna `tipo`, así esto no depende de la migración. */
  const esSolcot = (s: NumeroDeSolped) => /^SOLCOT/i.test(s.numero.trim());
  const solped = todas.filter((s) => (tipo === "solcot" ? esSolcot(s) : !esSolcot(s)));
  const prefijo = prefijoSolicitud[tipo].numero;

  const ultimo = (lista: NumeroDeSolped[]) =>
    Math.max(0, ...lista.map((s) => Number(/(\d+)\s*$/.exec(s.numero)?.[1] ?? 0)));
  if (!contrato) return `${prefijo}-${String(ultimo(solped) + 1).padStart(3, "0")}`;

  /* Cada contrato lleva su propia serie: el código del contrato va en el número
     (así dos contratos pueden tener su "001" sin chocar) y el correlativo sigue
     solo lo que ese contrato ya emitió. */
  const codigo = codigoDeContrato(contrato);
  let n = ultimo(solped.filter((s) => s.contratoId === contrato.id)) + 1;
  const tomado = (c: string) => todas.some((s) => s.numero === c);
  let candidato = `${prefijo}-${codigo}-${String(n).padStart(3, "0")}`;
  while (tomado(candidato)) candidato = `${prefijo}-${codigo}-${String(++n).padStart(3, "0")}`;
  return candidato;
}

/** "Misceláneos" → "MISC"; sin alias, el id del contrato sin el "C-". */
export function codigoDeContrato(contrato: { id: string; nombreCorto?: string }) {
  if (contrato.id === CONTRATO_OFICINA) return CONTRATO_OFICINA;
  const base = (contrato.nombreCorto?.trim() || contrato.id.replace(/^C-/, ""))
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .toUpperCase()
    .replace(/[^A-Z0-9]+/g, "");
  return base.slice(0, 8) || "GEN";
}

