/** Three variants of the playground chrome, switchable via `?variant=`, on the existing page. */
import type { AppleModel } from "./model";
import VariantA from "./VariantA";
import VariantB from "./VariantB";
import VariantC from "./VariantC";
import type { AppleVariant } from "./variants";

export default function ApplePrototype({
  variant,
  isPhone,
  model,
  onLayersHost,
}: {
  variant: AppleVariant;
  isPhone: boolean;
  model: AppleModel;
  onLayersHost: (el: HTMLElement | null) => void;
}) {
  if (variant === "a") return <VariantA m={model} isPhone={isPhone} />;
  if (variant === "b") return <VariantB m={model} isPhone={isPhone} onLayersHost={onLayersHost} />;
  return <VariantC m={model} isPhone={isPhone} />;
}
