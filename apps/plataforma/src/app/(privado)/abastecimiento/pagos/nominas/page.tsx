import type { Metadata } from "next";
import { VistaNominas } from "@/components/vistas/VistaNominas";

export const metadata: Metadata = { title: "Nóminas de pago" };

export default function Pagina() {
  return <VistaNominas />;
}
