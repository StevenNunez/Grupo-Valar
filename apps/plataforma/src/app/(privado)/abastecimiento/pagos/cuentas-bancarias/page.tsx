import type { Metadata } from "next";
import { VistaCuentasBancarias } from "@/components/vistas/VistaCuentasBancarias";

export const metadata: Metadata = { title: "Cuentas bancarias" };

export default function Pagina() {
  return <VistaCuentasBancarias />;
}
