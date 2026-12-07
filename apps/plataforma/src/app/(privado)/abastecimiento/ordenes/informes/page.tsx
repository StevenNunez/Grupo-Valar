import type { Metadata } from "next";
import { VistaInformeOrdenes } from "@/components/vistas/VistaInformeOrdenes";

export const metadata: Metadata = { title: "Informes de órdenes de compra" };

export default function Pagina() {
  return <VistaInformeOrdenes />;
}
