/**
 * Descarga una tabla como CSV que Excel abre bien en Chile.
 *
 * Excel en español usa el punto y coma como separador de listas (la coma es el
 * decimal), y sin la marca BOM lee el archivo como Latin-1 y rompe las tildes y
 * la ñ. Los montos van como números enteros sin formato, para que se puedan
 * sumar y filtrar en la planilla.
 */
export function descargarCsv(nombre: string, encabezados: string[], filas: (string | number | null | undefined)[][]) {
  const celda = (v: string | number | null | undefined) => {
    if (v === null || v === undefined) return "";
    if (typeof v === "number") return Number.isFinite(v) ? String(Math.round(v)) : "";
    const t = v.replace(/\r?\n/g, " ");
    return /[;"]/.test(t) ? `"${t.replace(/"/g, '""')}"` : t;
  };
  const texto = [encabezados, ...filas].map((f) => f.map(celda).join(";")).join("\r\n");
  const blob = new Blob(["﻿", texto], { type: "text/csv;charset=utf-8" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = nombre.endsWith(".csv") ? nombre : `${nombre}.csv`;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

/** Un texto apto para nombre de archivo: "Carpas · Todos los meses" → "carpas-todos-los-meses". */
export const nombreDeArchivo = (texto: string) =>
  texto
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
