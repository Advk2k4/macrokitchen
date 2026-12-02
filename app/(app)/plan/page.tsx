import { CalendarDays } from "lucide-react";
import { PageHeader } from "@/components/page-header";
import { ComingSoon } from "@/components/coming-soon";

export const metadata = { title: "Plan" };

export default function Page() {
  return (
    <>
      <PageHeader title="Meal plan" subtitle="Your week at a glance" />
      <ComingSoon icon={CalendarDays} milestone="M7" items={["Weekly grid with batch-prep groups", "✨ Draft my week around macros + pantry", "Generate grocery list from plan"]} />
    </>
  );
}
