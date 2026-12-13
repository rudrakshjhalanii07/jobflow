import {
  BarChart3,
  BellRing,
  Briefcase,
  Building2,
  CalendarClock,
  HandCoins,
  Compass,
  Inbox,
  FileText,
  Library,
  LayoutDashboard,
  Mail,
  MessageSquareText,
  Radar,
  Settings,
  Star,
  Users,
  type LucideIcon,
} from "lucide-react";

export type NavItem = { href: string; label: string; icon: LucideIcon; milestone?: number };

/** `milestone` marks modules not built yet, so the nav is honest about it. */
export const NAV_ITEMS: NavItem[] = [
  { href: "/", label: "Overview", icon: LayoutDashboard },
  { href: "/jobs", label: "Discover jobs", icon: Compass },
  { href: "/shortlisted", label: "Shortlisted", icon: Star },
  { href: "/applications", label: "Applications", icon: Briefcase },
  { href: "/experience", label: "Experience", icon: Library },
  { href: "/resumes", label: "Résumés", icon: FileText },
  { href: "/answers", label: "Answer library", icon: MessageSquareText },
  { href: "/companies", label: "Companies", icon: Building2 },
  { href: "/contacts", label: "Contacts", icon: Users },
  { href: "/outreach", label: "Outreach", icon: Mail },
  { href: "/inbox", label: "Email updates", icon: Inbox },
  { href: "/follow-ups", label: "Follow-ups", icon: BellRing },
  { href: "/interviews", label: "Interviews", icon: CalendarClock },
  { href: "/offers", label: "Offers", icon: HandCoins },
  { href: "/analytics", label: "Analytics", icon: BarChart3 },
  { href: "/sources", label: "Sources", icon: Radar },
  { href: "/settings", label: "Settings", icon: Settings },
];
