// One icon set for the whole app: Lucide (ISC licence), drawn on a 24px grid.
// A 1.75px stroke keeps the glyphs at the same visual weight as 15px text.
// Decorative by default (aria-hidden); controls that use them carry their own
// text label. Import icons only through this file (or lib/categories.ts) so
// the set stays one visual language and tree-shakes to what is used.

import {
  ArrowDown,
  ArrowUp,
  ChartPie,
  Check,
  ChevronLeft,
  ChevronRight,
  CircleAlert,
  CircleCheckBig,
  Copy,
  Download,
  Info,
  Landmark,
  LayoutGrid,
  List,
  Menu,
  MessageCircle,
  Plug,
  RefreshCw,
  Repeat,
  ScrollText,
  Search,
  SendHorizontal,
  Sparkles,
  Square,
  Tag,
  TriangleAlert,
  Waypoints,
  X,
  CalendarDays,
  ArrowLeftRight,
  CalendarCheck,
  CalendarRange,
  Clock,
  type LucideIcon,
  type LucideProps,
} from "lucide-react";

export type IconProps = Omit<LucideProps, "ref"> & { size?: number };

function make(Glyph: LucideIcon, strokeWidth = 1.75) {
  function Icon({ size = 20, ...rest }: IconProps) {
    return <Glyph size={size} strokeWidth={strokeWidth} aria-hidden="true" focusable="false" {...rest} />;
  }
  Icon.displayName = `Icon(${Glyph.displayName ?? "lucide"})`;
  return Icon;
}

// Navigation
export const IconOverview = make(LayoutGrid);
export const IconSpending = make(ChartPie);
export const IconFlow = make(Waypoints);
export const IconList = make(List);
export const IconReview = make(CircleCheckBig);
export const IconRepeat = make(Repeat);
export const IconCalendar = make(CalendarDays);
export const IconBank = make(Landmark);
export const IconAsk = make(MessageCircle);
export const IconReport = make(ScrollText);

// Controls
export const IconChevronLeft = make(ChevronLeft, 2);
export const IconChevronRight = make(ChevronRight, 2);
export const IconSearch = make(Search);
export const IconMenu = make(Menu);
export const IconClose = make(X);
export const IconArrowUp = make(ArrowUp, 2);
export const IconArrowDown = make(ArrowDown, 2);
export const IconCheck = make(Check, 2.25);
export const IconSend = make(SendHorizontal);
export const IconStop = make(Square);
export const IconRefresh = make(RefreshCw);
export const IconCopy = make(Copy);
export const IconDownload = make(Download);

// Status and content
export const IconWarning = make(TriangleAlert);
export const IconInfo = make(Info);
export const IconAlert = make(CircleAlert);
export const IconSparkle = make(Sparkles);
export const IconPlug = make(Plug);
export const IconTag = make(Tag);
export const IconSwap = make(ArrowLeftRight);
export const IconCalendarCheck = make(CalendarCheck);
export const IconCalendarRange = make(CalendarRange);
export const IconClock = make(Clock);

// Ask and calendar (aliased imports so they never clash with the set above)
import {
  ArrowUpDown as LArrowUpDown,
  Banknote as LBanknote,
  CreditCard as LCreditCard,
  Eye as LEye,
  FileText as LFileText,
  Receipt as LReceipt,
  Scissors as LScissors,
  ShoppingBasket as LShoppingBasket,
} from "lucide-react";
export const IconBill = make(LReceipt);
export const IconIncome = make(LBanknote);
export const IconCardPay = make(LCreditCard);
export const IconStatement = make(LFileText);
export const IconCompare = make(LArrowUpDown);
export const IconScissors = make(LScissors);
export const IconLook = make(LEye);
export const IconBasket = make(LShoppingBasket);

// Accounts (aliased imports so they never clash with the sets above)
import {
  CircleSlash as ACircleSlash,
  HandCoins as AHandCoins,
  PiggyBank as APiggyBank,
  TrendingUp as ATrendingUp,
  Wallet as AWallet,
} from "lucide-react";
export const IconAcctWallet = make(AWallet);
export const IconAcctSavings = make(APiggyBank);
export const IconAcctInvest = make(ATrendingUp);
export const IconAcctLoan = make(AHandCoins);
export const IconNoData = make(ACircleSlash);

// Overview: money in/out tiles, comparisons, notices and anomaly kinds (aliased imports)
import {
  ArrowDownLeft as OArrowDownLeft,
  ArrowUpRight as OArrowUpRight,
  ChartColumnIncreasing as OChartColumnIncreasing,
  FileWarning as OFileWarning,
  Scale as OScale,
  Store as OStore,
  TrendingUp as OTrendingUp,
  Zap as OZap,
} from "lucide-react";
export const IconMoneyIn = make(OArrowDownLeft);
export const IconMoneyOut = make(OArrowUpRight);
export const IconScale = make(OScale);
export const IconSpike = make(OChartColumnIncreasing);
export const IconPriceUp = make(OTrendingUp);
export const IconUnusual = make(OZap);
export const IconNewMerchant = make(OStore);
export const IconFileMissing = make(OFileWarning);
