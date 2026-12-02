import { ChefHat } from "lucide-react";
import { PageHeader } from "@/components/page-header";
import { ComingSoon } from "@/components/coming-soon";

export const metadata = { title: "Recipes" };

export default function Page() {
  return (
    <>
      <PageHeader title="Recipes" subtitle="Lazy & Chef mode, macros auto-calculated" />
      <ComingSoon icon={ChefHat} milestone="M2" items={["Gram-based recipes with per-serving + batch macros", "1× / 2× / custom / anchor-ingredient scaling", "Prep, plated & packaging photos"]} />
    </>
  );
}
