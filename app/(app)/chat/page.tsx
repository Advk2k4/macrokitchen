import { MessageCircle } from "lucide-react";
import { PageHeader } from "@/components/page-header";
import { ComingSoon } from "@/components/coming-soon";

export const metadata = { title: "Sous-chef" };

export default function Page() {
  return (
    <>
      <PageHeader title="Sous-chef" subtitle="Knows your pantry, recipes and macros" />
      <ComingSoon icon={MessageCircle} milestone="M8" items={["Gemini Flash (free) with Groq / OpenRouter fallback", "Edits your list & pantry with one-tap Undo", "Reads labels, fridge photos & dish progress"]} />
    </>
  );
}
