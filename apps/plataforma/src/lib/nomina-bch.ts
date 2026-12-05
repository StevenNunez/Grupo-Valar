/**
 * Nómina de pago a proveedores del Banco de Chile: el archivo TXT que se sube
 * al portal del banco.
 *
 * Reemplaza la macro «Macro BCH» (Sub CreaTXT) que se usaba hasta diciembre de
 * 2026. El formato sale de leer esa macro línea por línea, y la prueba es que
 * con los mismos datos este código produzca el mismo archivo, byte por byte.
 *
 * El archivo: líneas de 400 caracteres, cada una terminada en CRLF, en la
 * codificación de Windows (la Ñ ocupa un byte).
 *   01  cabecera: empresa, convenio, nombre de la nómina, fecha, total.
 *   02  una por transferencia: beneficiario, banco, cuenta, monto, glosa.
 *   03  (opcional, tras su 02) el correo al que el banco avisa el abono.
 *
 * Los rechazos del banco que ya ocurrieron —espacios de más, montos con
 * decimales, fecha pasada— se atajan aquí: el texto se limpia antes de
 * escribirse y `revisarNomina` no deja pasar lo demás.
 */

/* ── Catálogos del banco (hoja «Base» de la macro) ─────────────────────────── */

export const BANCOS_BCH = [
  { codigo: "001", nombre: "Banco de Chile / Edwards" },
  { codigo: "009", nombre: "Banco Internacional" },
  { codigo: "012", nombre: "BancoEstado" },
  { codigo: "014", nombre: "Scotiabank" },
  { codigo: "016", nombre: "BCI" },
  { codigo: "028", nombre: "Banco BICE" },
  { codigo: "031", nombre: "HSBC" },
  { codigo: "037", nombre: "Santander" },
  { codigo: "039", nombre: "Itaú" },
  { codigo: "045", nombre: "MUFG (Bank of Tokyo)" },
  { codigo: "049", nombre: "Banco Security" },
  { codigo: "051", nombre: "Banco Falabella" },
  { codigo: "053", nombre: "Banco Ripley" },
  { codigo: "054", nombre: "Rabobank" },
  { codigo: "055", nombre: "Banco Consorcio" },
  { codigo: "504", nombre: "BBVA" },
  { codigo: "672", nombre: "Coopeuch" },
  { codigo: "729", nombre: "Prepago Los Héroes" },
  { codigo: "730", nombre: "Tenpo" },
] as const;

export const CODIGO_BANCO_DE_CHILE = "001";

/**
 * El código BCH de un banco escrito como texto libre en la ficha del proveedor
 * («BANCO SANTANDER», «Banco de Crédito e Inversiones», «BANCO DE CHILE /EDWARDS»).
 * Nulo si no se reconoce: entonces se elige a mano.
 */
export function codigoDeBanco(texto: string | null | undefined): string | null {
  const t = (texto ?? "").normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase();
  if (!t.trim()) return null;
  const reglas: [RegExp, string][] = [
    [/chile|edwards/, "001"],
    [/internacional/, "009"],
    [/estado|cuenta ?rut/, "012"],
    [/scotia|desarrollo/, "014"],
    [/\bbci\b|credito e inversiones|mach/, "016"],
    [/bice/, "028"],
    [/hsbc/, "031"],
    [/santander/, "037"],
    [/itau|corpbanca/, "039"],
    [/tokyo|mufg/, "045"],
    [/security/, "049"],
    [/falabella/, "051"],
    [/ripley/, "053"],
    [/rabobank/, "054"],
    [/consorcio/, "055"],
    [/bbva/, "504"],
    [/coopeuch/, "672"],
    [/heroes/, "729"],
    [/tenpo/, "730"],
  ];
  return reglas.find(([r]) => r.test(t))?.[1] ?? null;
}

/** El tipo de cuenta escrito en la ficha («Cuenta corriente», «Vista», «CuentaRUT»). Nulo si no dice. */
export function tipoDeCuenta(texto: string | null | undefined): TipoCuentaBch | null {
  const t = (texto ?? "").normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase();
  if (/corriente/.test(t)) return "corriente";
  if (/vista|rut/.test(t)) return "vista";
  if (/ahorro/.test(t)) return "ahorro";
  return null;
}

export type TipoCuentaBch = "corriente" | "vista" | "ahorro";

/** Tipo de pago de la nómina (tabla 1 de la macro). Valar paga proveedores. */
export const TIPO_PAGO_PROVEEDORES = "0201";

/**
 * Medio de pago (tabla 2): depende de si la cuenta es del Banco de Chile y de
 * si es de ahorro. Cuenta vista (CuentaRUT incluida) va como corriente, igual
 * que en las nóminas que el banco ya procesó.
 */
export function medioDePago(banco: string, tipo: TipoCuentaBch): "01" | "06" | "07" | "08" {
  const propio = banco === CODIGO_BANCO_DE_CHILE;
  if (tipo === "ahorro") return propio ? "06" : "08";
  return propio ? "01" : "07";
}

/* ── Lo que entra ─────────────────────────────────────────────────────────── */

export type EmpresaBch = {
  /** "77.256.185-7" o "772561857": da lo mismo. */
  rut: string;
  /** Código de convenio con el banco, hasta 3 dígitos. */
  convenio: string;
};

export type TransferenciaBch = {
  rut: string;
  nombre: string;
  banco: string;
  tipoCuenta: TipoCuentaBch;
  numeroCuenta: string;
  /** Pesos enteros. */
  monto: number;
  /** Lo que el beneficiario lee en su cartola. */
  descripcion: string;
  /** Adónde avisa el banco. Sin correo no va la línea 03. */
  correo: string | null;
};

export type NominaBch = {
  /** Hasta 25 caracteres. Por defecto «Pago Prov. dd-mm-aaaa». */
  nombre: string;
  /** "aaaa-mm-dd". */
  fechaPago: string;
  transferencias: TransferenciaBch[];
};

/* ── De las líneas de la nómina a las transferencias ──────────────────────── */

/** Una cuenta bancaria tal como la guarda la plataforma (cuentas_bancarias). */
export type CuentaBancaria = {
  id: string;
  titularRut: string;
  titularNombre: string;
  banco: string;
  tipoCuenta: TipoCuentaBch;
  numero: string;
};

/**
 * Lo que se le paga a cada cuenta: todas las líneas de una misma cuenta van en
 * una transferencia, y si pasa del tope se parte en transferencias del tope
 * más el resto (sobre $5.000.000 el banco no la procesa). El orden es el de
 * la primera línea de cada cuenta.
 */
export function transferenciasDeLineas(
  lineas: { cuentaId: string; monto: number }[],
  cuentas: Map<string, CuentaBancaria>,
  opciones: { tope: number; glosa: string; correo: string | null },
): TransferenciaBch[] {
  const porCuenta = new Map<string, number>();
  for (const l of lineas) porCuenta.set(l.cuentaId, (porCuenta.get(l.cuentaId) ?? 0) + l.monto);

  const salida: TransferenciaBch[] = [];
  for (const [cuentaId, total] of porCuenta) {
    const c = cuentas.get(cuentaId);
    if (!c) throw new Error(`Falta la cuenta ${cuentaId}.`);
    for (const monto of partirEnTope(total, opciones.tope)) {
      salida.push({
        rut: c.titularRut,
        nombre: c.titularNombre,
        banco: c.banco,
        tipoCuenta: c.tipoCuenta,
        numeroCuenta: c.numero,
        monto,
        descripcion: opciones.glosa,
        correo: opciones.correo,
      });
    }
  }
  return salida;
}

/** 15.000.000 con tope 5.000.000 → [5M, 5M, 5M]; 7.580.217 → [5.000.000, 2.580.217]. */
export function partirEnTope(total: number, tope: number): number[] {
  if (!(tope > 0) || total <= tope) return [total];
  const partes: number[] = [];
  let resto = total;
  while (resto > tope) {
    partes.push(tope);
    resto -= tope;
  }
  if (resto > 0) partes.push(resto);
  return partes;
}

/* ── Limpieza y validación ────────────────────────────────────────────────── */

/** Sin espacios al borde ni dobles: el banco ya rechazó nóminas por eso. */
export function limpiarTexto(texto: string | null | undefined): string {
  return (texto ?? "").normalize("NFC").replace(/\s+/g, " ").trim();
}

/** Solo dígitos: el banco no acepta guiones ni puntos en la cuenta. */
export function limpiarCuenta(cuenta: string | null | undefined): string {
  return (cuenta ?? "").replace(/[\s.-]/g, "");
}

/** "76.175.835-7" → { numero: "76175835", dv: "7" }. */
export function partirRutBch(rut: string): { numero: string; dv: string } {
  const limpio = rut.replace(/[^0-9kK]/g, "").toUpperCase();
  return { numero: limpio.slice(0, -1).replace(/^0+/, ""), dv: limpio.slice(-1) };
}

/** Dígito verificador por módulo 11. */
export function digitoVerificador(numero: string): string {
  let suma = 0;
  let factor = 2;
  for (let i = numero.length - 1; i >= 0; i--) {
    suma += Number(numero[i]) * factor;
    factor = factor === 7 ? 2 : factor + 1;
  }
  const resto = 11 - (suma % 11);
  return resto === 11 ? "0" : resto === 10 ? "K" : String(resto);
}

export function rutValido(rut: string): boolean {
  const { numero, dv } = partirRutBch(rut);
  return /^\d{7,9}$/.test(numero) && Number(numero) >= 1_000_000 && digitoVerificador(numero) === dv;
}

export type ProblemaNomina = {
  /** Índice de la transferencia; null = la nómina entera. */
  fila: number | null;
  mensaje: string;
};

/**
 * Todo lo que haría rechazar la nómina, en castellano. Vacío = se puede
 * generar. `hoy` en "aaaa-mm-dd" (hora de Chile), para que la prueba no
 * dependa del reloj.
 */
export function revisarNomina(empresa: EmpresaBch, nomina: NominaBch, hoy: string): ProblemaNomina[] {
  const problemas: ProblemaNomina[] = [];
  const general = (mensaje: string) => problemas.push({ fila: null, mensaje });

  if (!rutValido(empresa.rut)) general("El RUT de la empresa no es válido.");
  if (!/^\d{1,3}$/.test(empresa.convenio.trim())) general("El código de convenio debe tener entre 1 y 3 dígitos.");

  const nombre = limpiarTexto(nomina.nombre);
  if (!nombre) general("La nómina necesita un nombre.");
  else if (nombre.length > 25) general("El nombre de la nómina no puede pasar de 25 caracteres.");

  if (!/^\d{4}-\d{2}-\d{2}$/.test(nomina.fechaPago)) general("La fecha de pago no es válida.");
  else if (nomina.fechaPago < hoy) general("La fecha de pago no puede ser anterior a hoy.");

  if (nomina.transferencias.length === 0) general("La nómina no tiene transferencias.");
  if (nomina.transferencias.length > 9999) general("Una nómina admite hasta 9.999 transferencias.");

  const codigos = new Set<string>(BANCOS_BCH.map((b) => b.codigo));
  nomina.transferencias.forEach((t, fila) => {
    const de = (mensaje: string) => problemas.push({ fila, mensaje });
    const quien = limpiarTexto(t.nombre) || `fila ${fila + 1}`;

    if (!rutValido(t.rut)) de(`${quien}: el RUT no es válido.`);
    const nom = limpiarTexto(t.nombre);
    if (!nom) de(`Fila ${fila + 1}: falta el nombre del beneficiario.`);
    else if (nom.length > 60) de(`${quien}: el nombre no puede pasar de 60 caracteres.`);

    if (!codigos.has(t.banco)) de(`${quien}: el banco no está en la lista del Banco de Chile.`);
    const cuenta = limpiarCuenta(t.numeroCuenta);
    if (!cuenta) de(`${quien}: falta el número de cuenta.`);
    else if (!/^\d+$/.test(cuenta)) de(`${quien}: el número de cuenta solo puede tener dígitos.`);
    else if (cuenta.length > 22) de(`${quien}: el número de cuenta no puede pasar de 22 dígitos.`);

    if (!Number.isInteger(t.monto)) de(`${quien}: el monto no puede llevar decimales.`);
    else if (t.monto < 1) de(`${quien}: el monto debe ser mayor que cero.`);
    else if (String(t.monto).length > 11) de(`${quien}: el monto es demasiado grande.`);

    if (limpiarTexto(t.descripcion).length > 119) de(`${quien}: la descripción no puede pasar de 119 caracteres.`);
    const correo = limpiarTexto(t.correo);
    if (correo.length > 80) de(`${quien}: el correo no puede pasar de 80 caracteres.`);
  });

  const total = totalNomina(nomina);
  if (Number.isInteger(total) && String(total).length > 11) general("El total de la nómina es demasiado grande.");

  return problemas;
}

export function totalNomina(nomina: NominaBch): number {
  return nomina.transferencias.reduce((t, x) => t + x.monto, 0);
}

/** «Pago Prov. 02-12-2026», el nombre que se le ponía a mano. */
export function nombrePorDefecto(fechaPago: string): string {
  const [a, m, d] = fechaPago.split("-");
  return `Pago Prov. ${d}-${m}-${a}`;
}

/* ── El archivo ───────────────────────────────────────────────────────────── */

const ceros = (valor: string | number, largo: number) => String(valor).padStart(largo, "0");
const espacios = (n: number) => " ".repeat(n);
/** Rellena a la derecha y corta lo que sobre: una línea nunca se corre. */
const campo = (texto: string, largo: number) => texto.slice(0, largo).padEnd(largo, " ");

/**
 * Las líneas del archivo, sin el salto final. Lanza si la nómina tiene
 * problemas: hay que llamar antes a `revisarNomina` y mostrárselos a la persona.
 */
export function lineasNominaBch(empresa: EmpresaBch, nomina: NominaBch, hoy: string): string[] {
  const problemas = revisarNomina(empresa, nomina, hoy);
  if (problemas.length) throw new Error(problemas.map((p) => p.mensaje).join(" "));

  const emp = partirRutBch(empresa.rut);
  const convenio = ceros(empresa.convenio.trim(), 3);
  const prefijo = (tipo: string) => `${tipo}${ceros(emp.numero, 9)}${emp.dv}${convenio}`;

  const lineas: string[] = [];
  lineas.push(
    prefijo("01") +
      "00001" +
      campo(limpiarTexto(nomina.nombre), 25) +
      "01" +
      nomina.fechaPago.replaceAll("-", "") +
      ceros(totalNomina(nomina), 11) +
      "00" +
      "   N" +
      espacios(322) +
      "01" +
      TIPO_PAGO_PROVEEDORES,
  );

  nomina.transferencias.forEach((t, i) => {
    const numero = ceros(i + 1, 4);
    const ben = partirRutBch(t.rut);
    const descripcion = limpiarTexto(t.descripcion);

    lineas.push(
      prefijo("02") +
        "  00001" +
        medioDePago(t.banco, t.tipoCuenta) +
        ceros(ben.numero, 9) +
        ben.dv +
        campo(limpiarTexto(t.nombre), 60) +
        "0" +
        espacios(35 + 15 + 15 + 7) +
        // Actividad económica: solo para vale vista, que no usamos.
        "  " +
        t.banco +
        campo(limpiarCuenta(t.numeroCuenta), 22) +
        "000" +
        ceros(t.monto, 11) +
        "00" +
        campo(descripcion, 119) +
        numero +
        // Vale vista acumulado: no.
        "N" +
        espacios(3 + 10 + 1) +
        "000000" +
        "S" +
        espacios(45),
    );

    const correo = limpiarTexto(t.correo);
    if (correo) {
      lineas.push(
        prefijo("03") +
          "  00001" +
          numero +
          "EMA" +
          campo(correo, 80) +
          espacios(16) +
          campo(descripcion, 250) +
          "  " +
          "000" +
          espacios(20),
      );
    }
  });

  return lineas;
}

/**
 * Texto a bytes en la codificación de Windows. Lo que no cabe en un byte
 * pierde el acento (ā → a); si aun así no cabe, «?».
 */
export function aWindows1252(texto: string): Uint8Array {
  const bytes = new Uint8Array(texto.length);
  for (let i = 0; i < texto.length; i++) {
    let c = texto.charCodeAt(i);
    if (c > 0xff || (c >= 0x80 && c <= 0x9f)) {
      const base = texto[i].normalize("NFD").charCodeAt(0);
      c = base < 0x80 ? base : 0x3f;
    }
    bytes[i] = c;
  }
  return bytes;
}

/* ── Leer un archivo ya hecho ─────────────────────────────────────────────── */

export type NominaLeida = {
  empresa: EmpresaBch;
  nomina: NominaBch;
  /** Total que declara la cabecera (puede no calzar con la suma). */
  totalDeclarado: number;
  /** Todo lo que el banco podría objetar, en castellano. */
  anomalias: string[];
};

/**
 * Desarma un TXT de nómina (hecho por la macro o por la plataforma): sirve
 * para revisar nóminas antiguas y para sacar de ellas las cuentas bancarias
 * de los proveedores. No lanza: lo raro queda en `anomalias`.
 */
export function leerNominaBch(bytes: Uint8Array): NominaLeida {
  const texto = new TextDecoder("windows-1252").decode(bytes);
  const anomalias: string[] = [];
  const nota = (m: string) => anomalias.push(m);

  if (!texto.endsWith("\r\n")) nota("El archivo no termina en salto de línea CRLF.");
  if (/[^\r]\n/.test(texto)) nota("Hay saltos de línea sin CR (formato Unix).");
  const lineas = texto.split(/\r?\n/).filter((l) => l.length > 0);

  const cab = lineas[0] ?? "";
  if (!cab.startsWith("01")) nota("La primera línea no es una cabecera 01.");

  const corta = (l: string, a: number, b: number) => l.slice(a, b);
  const numero = (s: string, que: string, donde: string) => {
    if (!/^\d+$/.test(s)) nota(`${donde}: ${que} no es numérico («${s}»).`);
    return Number(s);
  };
  const revisarTexto = (s: string, que: string, donde: string) => {
    if (/^ /.test(s)) nota(`${donde}: ${que} empieza con espacio.`);
    if (/ {2,}\S/.test(s)) nota(`${donde}: ${que} tiene espacios dobles («${s.trimEnd()}»).`);
    // 0xA0: el espacio que se cuela al copiar desde un correo o una web. No se ve.
    if (s.includes(" ")) nota(`${donde}: ${que} tiene un espacio invisible («${s.replace(/\s+$/, "")}·»).`);
    if (/[^\x20-\x7e¡-ÿ]/.test(s.replaceAll(" ", ""))) nota(`${donde}: ${que} tiene caracteres raros.`);
    return s.trim();
  };

  const empresa: EmpresaBch = { rut: `${Number(corta(cab, 2, 11))}-${corta(cab, 11, 12)}`, convenio: corta(cab, 12, 15) };
  if (!rutValido(empresa.rut)) nota(`Cabecera: el RUT de la empresa (${empresa.rut}) no es válido.`);
  const f = corta(cab, 47, 55);
  const fechaPago = `${f.slice(0, 4)}-${f.slice(4, 6)}-${f.slice(6, 8)}`;
  const totalDeclarado = numero(corta(cab, 55, 66), "el total", "Cabecera");
  if (corta(cab, 66, 68) !== "00") nota(`Cabecera: el total trae decimales («${corta(cab, 66, 68)}»).`);
  if (corta(cab, 15, 20) !== "00001" || corta(cab, 45, 47) !== "01" || corta(cab, 68, 72) !== "   N")
    nota("Cabecera: un campo fijo no tiene el valor esperado (¿espacio de más o de menos?).");
  if (corta(cab, 396, 400) !== TIPO_PAGO_PROVEEDORES) nota(`Cabecera: tipo de pago ${corta(cab, 396, 400)}.`);

  const nomina: NominaBch = {
    nombre: revisarTexto(corta(cab, 20, 45), "el nombre de la nómina", "Cabecera"),
    fechaPago,
    transferencias: [],
  };

  const prefijoEsperado = cab.slice(2, 15);
  let esperado = 1;
  lineas.forEach((l, i) => {
    const donde = `Línea ${i + 1}`;
    if (l.length !== 400) nota(`${donde}: mide ${l.length} caracteres, no 400.`);
    if (i === 0) return;
    const tipo = l.slice(0, 2);
    if (l.slice(2, 15) !== prefijoEsperado) nota(`${donde}: empresa o convenio distinto de la cabecera.`);

    if (tipo === "02") {
      const medio = corta(l, 22, 24);
      const rut = `${Number(corta(l, 24, 33))}-${corta(l, 33, 34)}`;
      const nombre = revisarTexto(corta(l, 34, 94), "el nombre", donde);
      const banco = corta(l, 169, 172);
      const cuentaCampo = corta(l, 172, 194);
      const descripcion = revisarTexto(corta(l, 210, 329), "la descripción", donde);
      const n = numero(corta(l, 329, 333), "el correlativo", donde);
      const monto = numero(corta(l, 197, 208), "el monto", donde);
      const quien = `${donde} (${nombre || rut})`;

      if (corta(l, 15, 22) !== "  00001" || corta(l, 194, 197) !== "000") nota(`${quien}: un campo fijo está corrido.`);
      if (corta(l, 208, 210) !== "00") nota(`${quien}: el monto trae decimales («${corta(l, 208, 210)}»).`);
      if (n !== esperado) nota(`${quien}: correlativo ${n}, se esperaba ${esperado}.`);
      if (!rutValido(rut)) nota(`${quien}: RUT ${rut} no válido.`);
      if (!BANCOS_BCH.some((b) => b.codigo === banco)) nota(`${quien}: código de banco «${banco}» desconocido.`);
      if (/^ /.test(cuentaCampo) || !/^\d+ *$/.test(cuentaCampo)) nota(`${quien}: cuenta «${cuentaCampo.trimEnd()}» con caracteres no numéricos.`);
      const propio = banco === CODIGO_BANCO_DE_CHILE;
      if (["01", "06"].includes(medio) !== propio)
        nota(`${quien}: medio de pago ${medio} no calza con el banco ${banco}.`);
      if (!["01", "06", "07", "08"].includes(medio)) nota(`${quien}: medio de pago ${medio}.`);

      nomina.transferencias.push({
        rut,
        nombre,
        banco,
        tipoCuenta: medio === "06" || medio === "08" ? "ahorro" : "corriente",
        numeroCuenta: cuentaCampo.trim(),
        monto,
        descripcion,
        correo: null,
      });
      esperado++;
    } else if (tipo === "03") {
      const n = numero(corta(l, 22, 26), "el correlativo del correo", donde);
      const t = nomina.transferencias.at(-1);
      if (!t || n !== esperado - 1) nota(`${donde}: línea de correo que no sigue a su transferencia.`);
      if (corta(l, 26, 29) !== "EMA") nota(`${donde}: falta «EMA» en la línea de correo.`);
      const correo = revisarTexto(corta(l, 29, 109), "el correo", donde);
      if (correo && !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(correo)) nota(`${donde}: correo «${correo}» no válido.`);
      if (t) t.correo = correo || null;
    } else {
      nota(`${donde}: tipo de registro «${tipo}» desconocido.`);
    }
  });

  const suma = totalNomina(nomina);
  if (suma !== totalDeclarado)
    nota(`El total de la cabecera (${totalDeclarado}) no es la suma de las transferencias (${suma}).`);

  return { empresa, nomina, totalDeclarado, anomalias };
}

/** El archivo listo para descargar. */
export function archivoNominaBch(
  empresa: EmpresaBch,
  nomina: NominaBch,
  hoy: string,
  generadoEn: Date,
): { nombreArchivo: string; bytes: Uint8Array } {
  const texto = lineasNominaBch(empresa, nomina, hoy).map((l) => `${l}\r\n`).join("");
  return { nombreArchivo: `Pago Nomina BCH_${enChile(generadoEn).sello}.txt`, bytes: aWindows1252(texto) };
}

/**
 * Fecha y hora de Chile, venga de donde venga el reloj (Vercel corre en UTC):
 * `hoy` "aaaa-mm-dd" para revisar la fecha de pago y `sello` aaaammddhhmm
 * para el nombre del archivo, como lo ponía la macro.
 */
export function enChile(momento: Date = new Date()): { hoy: string; sello: string } {
  const partes = Object.fromEntries(
    new Intl.DateTimeFormat("en-CA", {
      timeZone: "America/Santiago",
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
      hourCycle: "h23",
    })
      .formatToParts(momento)
      .map((p) => [p.type, p.value]),
  );
  return {
    hoy: `${partes.year}-${partes.month}-${partes.day}`,
    sello: `${partes.year}${partes.month}${partes.day}${partes.hour}${partes.minute}`,
  };
}
