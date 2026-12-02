import { AppGate } from "@/components/app-gate";

// Signed-in screens render on the client after the session loads (local-first app),
// so there's no server shell for Next's instant-navigation validator to check.
export const instant = false;

export default function AppLayout({ children }: LayoutProps<"/">) {
  return <AppGate>{children}</AppGate>;
}
