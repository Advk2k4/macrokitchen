import { ShoppingCart } from "lucide-react";
import { PageHeader } from "@/components/page-header";
import { ComingSoon } from "@/components/coming-soon";

export const metadata = { title: "Grocery" };

export default function Page() {
  return (
    <>
      <PageHeader title="Grocery list" subtitle="Split by store, works offline" />
      <ComingSoon icon={ShoppingCart} milestone="M6" items={["Indian Grocery vs Regular, then by aisle", "Reference photos on items", "Check off → auto-restock pantry"]} />
    </>
  );
}
