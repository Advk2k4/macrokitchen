import { LineChart } from "lucide-react";
import { PageHeader } from "@/components/page-header";
import { ComingSoon } from "@/components/coming-soon";

export const metadata = { title: "Progress" };

export default function Page() {
  return (
    <>
      <PageHeader title="Progress" subtitle="Toward 80 kg" />
      <ComingSoon icon={LineChart} milestone="M3 / M10" items={["Daily weigh-ins with 7-day trend", "Projected goal date", "Weekly protein & calorie report"]} />
    </>
  );
}
