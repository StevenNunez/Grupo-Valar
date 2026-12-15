import type { Metadata } from "next";
import { VistaPorRecibir } from "@/components/vistas/VistaPorRecibir";

export const metadata: Metadata = { title: "Por recibir" };

export default function Pagina() {
  return <VistaPorRecibir />;
}
