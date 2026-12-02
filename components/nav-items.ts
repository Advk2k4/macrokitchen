import {
  CalendarDays,
  Carrot,
  ChefHat,
  LayoutGrid,
  LineChart,
  MessageCircle,
  Refrigerator,
  Settings,
  ShoppingCart,
  Sun,
  type LucideIcon,
} from "lucide-react";

export interface NavItem {
  href: string;
  label: string;
  icon: LucideIcon;
}

/** Everything, in sidebar order (desktop). */
export const ALL_NAV: NavItem[] = [
  { href: "/today", label: "Today", icon: Sun },
  { href: "/plan", label: "Plan", icon: CalendarDays },
  { href: "/recipes", label: "Recipes", icon: ChefHat },
  { href: "/foods", label: "Foods", icon: Carrot },
  { href: "/pantry", label: "Pantry", icon: Refrigerator },
  { href: "/grocery", label: "Grocery", icon: ShoppingCart },
  { href: "/chat", label: "Sous-chef", icon: MessageCircle },
  { href: "/progress", label: "Progress", icon: LineChart },
  { href: "/settings", label: "Settings", icon: Settings },
];

/** iPhone bottom tabs: the four you reach for at the stove / in the store, plus More. */
export const TAB_NAV: NavItem[] = [
  { href: "/today", label: "Today", icon: Sun },
  { href: "/recipes", label: "Recipes", icon: ChefHat },
  { href: "/pantry", label: "Pantry", icon: Refrigerator },
  { href: "/grocery", label: "Grocery", icon: ShoppingCart },
  { href: "/more", label: "More", icon: LayoutGrid },
];

export const MORE_NAV = ALL_NAV.filter((i) => !TAB_NAV.some((t) => t.href === i.href));
