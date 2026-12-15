/**
 * Navegación interna de cada módulo.
 *
 * Dos niveles en la misma barra lateral: las secciones grandes arriba y, cuando
 * una tiene varias vistas, sus subsecciones colgando debajo. Antes esas vistas
 * eran pestañas sobre el contenido; se pasaron al menú para que se vea toda la
 * estructura del módulo de una sola mirada, sin entrar a cada sección.
 *
 * Cada módulo trae su propia lista y `MarcoModulo` recibe la que corresponde.
 * Antes la lista era una sola y estaba escrita dentro del marco: con dos
 * módulos, eso significaba que Abastecimiento mostraba el menú de Control de
 * Gestión.
 *
 * Para agregar una vista: se suma a la lista de su módulo y se crea su carpeta
 * con un `page.tsx` bajo la ruta del módulo.
 */

export const RAIZ_GESTION = "/control-de-gestion";
export const RAIZ_ABASTECIMIENTO = "/abastecimiento";

export type Subseccion = {
  titulo: string;
  href: string;
  /** El permiso "Ver…" que la abre. */
  permiso?: string;
  /** Un tercer nivel, cuando la subsección se parte en vistas. Su enlace
      lleva a la primera hija que se ve; el permiso de la subsección se exige
      además del de cada hija. */
  hijas?: Subseccion[];
};

export type Seccion = {
  id: string;
  titulo: string;
  icono:
    | "dashboard"
    | "contratos"
    | "ingresos"
    | "egresos"
    | "solicitudes"
    | "ordenes"
    | "pagos"
    | "articulos"
    | "activos"
    | "arriendos"
    | "postulaciones"
    | "proveedores";
  /** Adónde lleva el enlace de la sección (su primera subsección, si tiene). */
  href: string;
  /** Prefijo con el que se decide si la sección está activa. */
  base: string;
  /** Coincidencia exacta en vez de por prefijo (solo los paneles). */
  exacta?: boolean;
  /** El permiso "Ver…" que la abre. Sin esto la ve cualquiera que entre al
      módulo (los paneles). Las que tienen subsecciones miran las de ellas. */
  permiso?: string;
  subsecciones?: Subseccion[];
};

/* ── Control de Gestión ───────────────────────────────────────────────────── */

export const seccionesGestion: Seccion[] = [
  {
    id: "dashboard",
    titulo: "Dashboard",
    icono: "dashboard",
    href: `${RAIZ_GESTION}/`,
    base: `${RAIZ_GESTION}`,
    exacta: true,
  },
  {
    id: "contratos",
    titulo: "Contratos",
    icono: "contratos",
    href: `${RAIZ_GESTION}/contratos/vigentes/`,
    base: `${RAIZ_GESTION}/contratos`,
    subsecciones: [
      { titulo: "Vigentes", href: `${RAIZ_GESTION}/contratos/vigentes/`, permiso: "contratos.ver" },
      { titulo: "Terminados · por cerrar", href: `${RAIZ_GESTION}/contratos/por-cerrar/`, permiso: "contratos.ver" },
      { titulo: "Cerrados", href: `${RAIZ_GESTION}/contratos/cerrados/`, permiso: "contratos.ver" },
    ],
  },
  {
    id: "ingresos",
    titulo: "Ingresos",
    icono: "ingresos",
    href: `${RAIZ_GESTION}/ingresos/estado-de-pago/`,
    base: `${RAIZ_GESTION}/ingresos`,
    subsecciones: [
      { titulo: "Estado de Pago", href: `${RAIZ_GESTION}/ingresos/estado-de-pago/`, permiso: "ingresos.ver" },
      { titulo: "Órdenes de Compra", href: `${RAIZ_GESTION}/ingresos/oc/`, permiso: "ingresos.ver" },
      { titulo: "Facturas", href: `${RAIZ_GESTION}/ingresos/facturas/`, permiso: "ingresos.ver" },
    ],
  },
  {
    id: "egresos",
    titulo: "Egresos",
    icono: "egresos",
    href: `${RAIZ_GESTION}/egresos/terceros/`,
    base: `${RAIZ_GESTION}/egresos`,
    subsecciones: [
      /* Compras y servicios se miran juntos: son la misma pregunta —qué se
         gastó con terceros— y en dos pantallas había que sumar de cabeza. */
      { titulo: "Compras y Servicios", href: `${RAIZ_GESTION}/egresos/terceros/`, permiso: "egresos.ver" },
      { titulo: "Personal", href: `${RAIZ_GESTION}/egresos/personal/`, permiso: "personal.ver" },
      /* Los sueldos de la casa matriz no son un egreso más: piden además
         "Ver costos de personal", igual que los de cada contrato. */
      {
        titulo: "Oficina Central",
        href: `${RAIZ_GESTION}/egresos/oficina-central/`,
        permiso: "oficina_central.ver",
        hijas: [
          { titulo: "Gastos generales", href: `${RAIZ_GESTION}/egresos/oficina-central/` },
          { titulo: "Personal", href: `${RAIZ_GESTION}/egresos/oficina-central/personal/`, permiso: "personal.ver" },
          /* Depósitos que se pagan y se devuelven: saldo por controlar, no costo de un contrato. */
          { titulo: "Garantías", href: `${RAIZ_GESTION}/egresos/oficina-central/garantias/` },
        ],
      },
    ],
  },
  /* Lo que la empresa tiene —para qué contrato se compró, dónde está y cuánto vale—.
     Se mira como Oficina Central: es de la casa matriz, no de un contrato. */
  {
    id: "activos",
    titulo: "Activos",
    icono: "activos",
    href: `${RAIZ_GESTION}/activos/`,
    base: `${RAIZ_GESTION}/activos`,
    permiso: "oficina_central.ver",
  },
  /* «Postulaciones» (0113, VistaPostulaciones) está construida pero fuera del menú:
     hoy los CV llegan por correo (cleiva@valar.live) y la pantalla estaría vacía.
     Para activarla: volver a agregar aquí la sección { id: "postulaciones",
     icono: "postulaciones", href/base `${RAIZ_GESTION}/postulaciones`,
     permiso: "personal.editar" } y poner de nuevo el formulario en el sitio. */
];

/* ── Abastecimiento ───────────────────────────────────────────────────────── */

/**
 * Las órdenes de compra a proveedor viven acá y ya no en Egresos.
 *
 * Estaban en Control de Gestión porque fueron lo primero que se construyó, pero
 * emitir una OC no es controlar la gestión: es el final del trabajo de
 * abastecimiento. En Control de Gestión el gasto se sigue viendo —la OC alimenta
 * las compras y estas el margen—, pero la orden se emite desde su módulo.
 */
export const seccionesAbastecimiento: Seccion[] = [
  {
    id: "panel",
    titulo: "Panel",
    icono: "dashboard",
    href: `${RAIZ_ABASTECIMIENTO}/`,
    base: `${RAIZ_ABASTECIMIENTO}`,
    exacta: true,
  },
  {
    id: "solicitudes",
    titulo: "Solicitudes",
    icono: "solicitudes",
    href: `${RAIZ_ABASTECIMIENTO}/solped/`,
    base: `${RAIZ_ABASTECIMIENTO}/solped`,
    permiso: "solped.ver",
  },
  {
    /* Solo pedir precios (0132): va directo a Abastecimiento y termina con tres
       cotizaciones. Mismos permisos que las solicitudes de compra. */
    id: "solcot",
    titulo: "SOLCOT",
    icono: "solicitudes",
    href: `${RAIZ_ABASTECIMIENTO}/solcot/`,
    base: `${RAIZ_ABASTECIMIENTO}/solcot`,
    permiso: "solped.ver",
  },
  {
    id: "ordenes",
    titulo: "Órdenes de Compra",
    icono: "ordenes",
    href: `${RAIZ_ABASTECIMIENTO}/ordenes/`,
    base: `${RAIZ_ABASTECIMIENTO}/ordenes`,
    permiso: "ordenes.ver",
    subsecciones: [
      { titulo: "Órdenes", href: `${RAIZ_ABASTECIMIENTO}/ordenes/`, permiso: "ordenes.ver" },
      /* Cuántas OC, quién y por cuánto; con PDF, Excel y el ZIP de las OC. */
      { titulo: "Informes", href: `${RAIZ_ABASTECIMIENTO}/ordenes/informes/`, permiso: "ordenes.ver" },
    ],
  },
  {
    /* Lo que alguien tiene que dar por recibido: retiro en tienda, lo que pidió,
       y lo que una factura dio por recibido y falta confirmar (0163). */
    id: "recibir",
    titulo: "Por recibir",
    icono: "ordenes",
    href: `${RAIZ_ABASTECIMIENTO}/recibir/`,
    base: `${RAIZ_ABASTECIMIENTO}/recibir`,
    permiso: "ordenes.ver",
  },
  {
    /* Nóminas del Banco de Chile, sus cuentas confirmadas y la caja chica (0137). */
    id: "pagos",
    titulo: "Pagos",
    icono: "pagos",
    href: `${RAIZ_ABASTECIMIENTO}/pagos/`,
    base: `${RAIZ_ABASTECIMIENTO}/pagos`,
    subsecciones: [
      { titulo: "Por pagar", href: `${RAIZ_ABASTECIMIENTO}/pagos/`, permiso: "pagos.ver" },
      { titulo: "Nóminas", href: `${RAIZ_ABASTECIMIENTO}/pagos/nominas/`, permiso: "pagos.ver" },
      { titulo: "Cuentas bancarias", href: `${RAIZ_ABASTECIMIENTO}/pagos/cuentas-bancarias/`, permiso: "pagos.ver" },
      { titulo: "Cajas chicas y rendiciones", href: `${RAIZ_ABASTECIMIENTO}/pagos/fondos/`, permiso: "pagos.ver" },
      { titulo: "Tarjeta de crédito", href: `${RAIZ_ABASTECIMIENTO}/pagos/tarjeta/`, permiso: "pagos.ver" },
    ],
  },
  /* Qué está arrendado, dónde y hasta cuándo (0135). Lo edita quien emite OC. */
  {
    id: "arriendos",
    titulo: "Arriendos",
    icono: "arriendos",
    href: `${RAIZ_ABASTECIMIENTO}/arriendos/`,
    base: `${RAIZ_ABASTECIMIENTO}/arriendos`,
    permiso: "ordenes.ver",
  },
  {
    id: "articulos",
    titulo: "Artículos",
    icono: "articulos",
    href: `${RAIZ_ABASTECIMIENTO}/articulos/`,
    base: `${RAIZ_ABASTECIMIENTO}/articulos`,
    permiso: "articulos.ver",
  },
  {
    id: "proveedores",
    titulo: "Proveedores",
    icono: "proveedores",
    href: `${RAIZ_ABASTECIMIENTO}/proveedores/`,
    base: `${RAIZ_ABASTECIMIENTO}/proveedores`,
    permiso: "proveedores.ver",
  },
];

/* ── Lo que ve cada uno ───────────────────────────────────────────────────── */

/**
 * El menú recortado a lo que la persona puede ver.
 *
 * Una sección con subsecciones queda si le queda alguna, y su enlace pasa a
 * ser la primera que ve: a quien solo ve Personal, "Egresos" no lo puede
 * mandar a Compras y Servicios.
 */
export function seccionesVisibles(
  secciones: Seccion[],
  ve: (permiso: string) => boolean,
): Seccion[] {
  const resultado: Seccion[] = [];
  for (const s of secciones) {
    if (s.subsecciones) {
      const subsecciones = subseccionesVisibles(s.subsecciones, ve);
      if (subsecciones.length > 0) resultado.push({ ...s, href: subsecciones[0].href, subsecciones });
    } else if (!s.permiso || ve(s.permiso)) {
      resultado.push(s);
    }
  }
  return resultado;
}

/** Lo mismo un nivel más abajo: una subsección con hijas queda si le queda alguna. */
function subseccionesVisibles(subsecciones: Subseccion[], ve: (permiso: string) => boolean): Subseccion[] {
  const resultado: Subseccion[] = [];
  for (const sub of subsecciones) {
    if (sub.permiso && !ve(sub.permiso)) continue;
    if (!sub.hijas) {
      resultado.push(sub);
      continue;
    }
    const hijas = sub.hijas.filter((h) => !h.permiso || ve(h.permiso));
    if (hijas.length > 0) resultado.push({ ...sub, href: hijas[0].href, hijas });
  }
  return resultado;
}

/**
 * Si la ruta abierta cae en algo que la persona no ve. Para cuando entra por
 * un enlace guardado: el menú ya no se lo ofrece, pero la URL sigue sirviendo.
 */
export function rutaVedada(secciones: Seccion[], pathname: string, ve: (permiso: string) => boolean) {
  const seccion = seccionDe(secciones, pathname);
  if (!seccion) return false;
  const sub = seccion.subsecciones?.find((x) => contieneRuta(pathname, x));
  const hija = sub?.hijas?.find((x) => esSubseccionActiva(pathname, x.href));
  // Sin subsección, manda la sección; con ella, su permiso y el de la hija.
  const permisos = (sub ? [sub.permiso, hija?.permiso] : [seccion.permiso]).filter((p): p is string => !!p);
  return permisos.some((p) => !ve(p));
}

/* ── Dónde estoy ──────────────────────────────────────────────────────────── */

/** La sección a la que pertenece una ruta, para pintar la barra. */
export function seccionDe(secciones: Seccion[], pathname: string): Seccion | undefined {
  const limpio = pathname.replace(/\/$/, "");
  return (
    secciones.find((s) => !s.exacta && limpio.startsWith(s.base)) ??
    secciones.find((s) => s.exacta && limpio === s.base)
  );
}

/** Si una ruta cae dentro de una subsección concreta. */
export function esSubseccionActiva(pathname: string, href: string) {
  return pathname.replace(/\/$/, "") === href.replace(/\/$/, "");
}

/** Si una ruta cae en una subsección o en alguna de sus hijas. */
export function contieneRuta(pathname: string, sub: Subseccion) {
  return esSubseccionActiva(pathname, sub.href) || !!sub.hijas?.some((h) => esSubseccionActiva(pathname, h.href));
}
