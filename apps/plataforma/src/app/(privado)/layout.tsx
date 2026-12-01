import { Asistente } from "@/components/Asistente";
import { BienvenidaAvisos } from "@/components/BienvenidaAvisos";
import { Guardia } from "@/components/Guardia";
import { Avisos } from "@/components/ui/Avisos";
import { ProveedorEmpresa } from "@/lib/empresa-cliente";

/**
 * Grupo de rutas `(privado)`: los paréntesis no aparecen en la URL. Acá vive
 * solo el control de sesión — el marco visual lo pone cada zona, porque el
 * índice de módulos y el interior de un módulo no se ven igual.
 */
export default function LayoutPrivado({
  children,
}: {
  children: React.ReactNode;
}) {
  return (
    <Guardia>
      <ProveedorEmpresa>{children}</ProveedorEmpresa>
      <Avisos />
      <BienvenidaAvisos />
      <Asistente />
    </Guardia>
  );
}
