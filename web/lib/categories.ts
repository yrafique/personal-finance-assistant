// Every category has one stable colour and one icon, reused everywhere:
// charts, chips, table rows.
//
// Colour belongs to the category's *family* (Apple Card style: Food & Drink is
// always orange), so a chart never needs more than eight hues and the hues stay
// in the validated, colour-blind-safe order (see globals.css, "Category
// families"). Within a family the icon tells categories apart, and every
// coloured mark sits beside a text label: identity is never colour alone.

import {
  ArrowLeftRight,
  Banknote,
  Bike,
  Bot,
  BriefcaseBusiness,
  Car,
  CarTaxiFront,
  CircleHelp,
  Clapperboard,
  Coffee,
  CreditCard,
  Dumbbell,
  Fuel,
  Gift,
  GraduationCap,
  HandCoins,
  HeartPulse,
  House,
  Landmark,
  Laptop,
  Package,
  Percent,
  PiggyBank,
  Pill,
  Plane,
  Receipt,
  Repeat2,
  Send,
  Shirt,
  ShieldCheck,
  ShoppingBag,
  ShoppingBasket,
  Sofa,
  Sparkles,
  SquareParking,
  Tag,
  TramFront,
  TrendingUp,
  Undo2,
  Utensils,
  Wifi,
  Wine,
  Zap,
  type LucideIcon,
} from "lucide-react";

export type FamilyId =
  | "home"
  | "food"
  | "transport"
  | "shopping"
  | "health"
  | "leisure"
  | "debt"
  | "income"
  | "transfer"
  | "invest"
  | "other";

export interface Family {
  id: FamilyId;
  label: string;
  /** CSS custom property holding the mark colour (light and dark). */
  color: string;
  /** Glyph colour on a solid chip of this colour. */
  onColor: string;
}

// Order matters: spending families follow the validated categorical order, so
// adjacent slices of a donut or segments of a bar stay distinct for colour-blind
// readers. Money-movement families come after.
export const FAMILIES: Record<FamilyId, Family> = {
  home: { id: "home", label: "Home & bills", color: "var(--cat-home)", onColor: "#fff" },
  food: { id: "food", label: "Food & drink", color: "var(--cat-food)", onColor: "#fff" },
  transport: { id: "transport", label: "Getting around", color: "var(--cat-transport)", onColor: "#fff" },
  shopping: { id: "shopping", label: "Shopping", color: "var(--cat-shopping)", onColor: "#1d1d1f" },
  health: { id: "health", label: "Health & care", color: "var(--cat-health)", onColor: "#fff" },
  leisure: { id: "leisure", label: "Leisure & subscriptions", color: "var(--cat-leisure)", onColor: "#fff" },
  debt: { id: "debt", label: "Loans, fees & taxes", color: "var(--cat-debt)", onColor: "#fff" },
  income: { id: "income", label: "Money in", color: "var(--c-income)", onColor: "#fff" },
  transfer: { id: "transfer", label: "Transfers & payments", color: "var(--c-transfer)", onColor: "#fff" },
  invest: { id: "invest", label: "Investments", color: "var(--c-invest)", onColor: "#fff" },
  other: { id: "other", label: "Other", color: "var(--cat-other)", onColor: "#fff" },
};

export const SPENDING_FAMILY_ORDER: FamilyId[] = ["home", "food", "transport", "shopping", "health", "leisure", "debt", "other"];

interface Entry {
  family: FamilyId;
  icon: LucideIcon;
}

// Keys are lower-cased; covers the engine's categories.
const TABLE: Record<string, Entry> = {
  // Home & bills
  rent: { family: "home", icon: House },
  home: { family: "home", icon: Sofa },
  utilities: { family: "home", icon: Zap },
  "phone & internet": { family: "home", icon: Wifi },
  insurance: { family: "home", icon: ShieldCheck },
  // Food & drink
  "dining out": { family: "food", icon: Utensils },
  "food delivery": { family: "food", icon: Bike },
  groceries: { family: "food", icon: ShoppingBasket },
  coffee: { family: "food", icon: Coffee },
  alcohol: { family: "food", icon: Wine },
  // Getting around
  gas: { family: "transport", icon: Fuel },
  parking: { family: "transport", icon: SquareParking },
  transit: { family: "transport", icon: TramFront },
  "rideshare & car share": { family: "transport", icon: CarTaxiFront },
  car: { family: "transport", icon: Car },
  // Shopping
  shopping: { family: "shopping", icon: ShoppingBag },
  "online shopping": { family: "shopping", icon: Package },
  clothing: { family: "shopping", icon: Shirt },
  electronics: { family: "shopping", icon: Laptop },
  "gifts & charity": { family: "shopping", icon: Gift },
  // Health & care
  health: { family: "health", icon: HeartPulse },
  pharmacy: { family: "health", icon: Pill },
  "personal care": { family: "health", icon: Sparkles },
  fitness: { family: "health", icon: Dumbbell },
  // Leisure & subscriptions
  subscriptions: { family: "leisure", icon: Repeat2 },
  software: { family: "leisure", icon: Bot },
  entertainment: { family: "leisure", icon: Clapperboard },
  education: { family: "leisure", icon: GraduationCap },
  travel: { family: "leisure", icon: Plane },
  // Loans, fees & taxes
  "loan payment": { family: "debt", icon: HandCoins },
  interest: { family: "debt", icon: Percent },
  "bank fees": { family: "debt", icon: Receipt },
  "taxes & government": { family: "debt", icon: Landmark },
  // Money in
  income: { family: "income", icon: BriefcaseBusiness },
  refund: { family: "income", icon: Undo2 },
  "retirement withdrawal": { family: "income", icon: PiggyBank },
  "loan proceeds": { family: "income", icon: HandCoins },
  "transfers to people": { family: "other", icon: Send },
  // Transfers & payments
  transfer: { family: "transfer", icon: ArrowLeftRight },
  "card payment": { family: "transfer", icon: CreditCard },
  // Investments
  investment: { family: "invest", icon: TrendingUp },
  // Other
  cash: { family: "other", icon: Banknote },
  other: { family: "other", icon: Tag },
  uncategorized: { family: "other", icon: CircleHelp },
};

const FALLBACK: Entry = { family: "other", icon: Tag };
const NONE: Entry = { family: "other", icon: CircleHelp };

export interface CategoryMeta {
  name: string;
  family: Family;
  icon: LucideIcon;
  color: string;
  onColor: string;
}

const cache = new Map<string, CategoryMeta>();

/** Stable colour, icon and family for a category name (unknown names fall back to Other). */
export function categoryMeta(name: string | null | undefined): CategoryMeta {
  const key = (name ?? "").trim().toLowerCase();
  const hit = cache.get(key);
  if (hit) return hit;
  const entry = key ? (TABLE[key] ?? FALLBACK) : NONE;
  const family = FAMILIES[entry.family];
  const meta: CategoryMeta = {
    name: name ?? "Uncategorized",
    family,
    icon: entry.icon,
    color: family.color,
    onColor: family.onColor,
  };
  cache.set(key, meta);
  return meta;
}

export const categoryColor = (name: string | null | undefined) => categoryMeta(name).color;
export const categoryFamily = (name: string | null | undefined) => categoryMeta(name).family;

/** Rolls category totals up into family totals, in the validated family order. */
export function totalsByFamily<T extends { category: string; spend_cents?: number; cents?: number }>(
  rows: T[],
  value: (row: T) => number,
): { family: Family; cents: number; categories: string[] }[] {
  const acc = new Map<FamilyId, { cents: number; categories: string[] }>();
  for (const r of rows) {
    const f = categoryMeta(r.category).family.id;
    const cur = acc.get(f) ?? { cents: 0, categories: [] };
    cur.cents += value(r);
    cur.categories.push(r.category);
    acc.set(f, cur);
  }
  const order: FamilyId[] = [...SPENDING_FAMILY_ORDER, "income", "transfer", "invest"];
  return order
    .filter((id) => acc.has(id))
    .map((id) => ({ family: FAMILIES[id], ...acc.get(id)! }));
}
