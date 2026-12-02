import { PageHeader } from "@/components/page-header";
import { ProgressView } from "@/components/progress/progress-view";

export const metadata = { title: "Progress" };

export default function Page() {
  return (
    <>
      <PageHeader title="Progress" subtitle="Weight trend and how the week went" />
      <ProgressView />
    </>
  );
}
