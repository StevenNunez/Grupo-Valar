import type { Metadata } from "next";
import { VistaTarjetas } from "@/components/vistas/VistaTarjetas";

export const metadata: Metadata = { title: "Tarjeta de crédito" };

export default function Pagina() {
  return <VistaTarjetas />;
}
