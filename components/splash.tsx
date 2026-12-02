import { ChefHat } from "lucide-react";

export function Splash() {
  return (
    <div className="flex min-h-dvh items-center justify-center">
      <span className="flex size-14 animate-pulse items-center justify-center rounded-2xl bg-brand text-white">
        <ChefHat className="size-8" />
      </span>
    </div>
  );
}
