import { Refrigerator } from "lucide-react";
import { PageHeader } from "@/components/page-header";
import { ComingSoon } from "@/components/coming-soon";

export const metadata = { title: "Pantry" };

export default function Page() {
  return (
    <>
      <PageHeader title="What's at home" subtitle="Fridge, freezer & pantry" />
      <ComingSoon icon={Refrigerator} milestone="M5" items={["Exact grams for staples, Have / Low / Out for spices", "Auto-estimated expiry · Use It Up First", "Cook With What I Have"]} />
    </>
  );
}
