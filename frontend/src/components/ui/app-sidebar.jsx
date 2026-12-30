"use client";

import { BarChart3, FileText, LayoutDashboard, Mail, Settings } from "lucide-react";
import Link from "next/link";
import Image from "next/image";
import { LogoTitle } from "@/components/logo";
import { NavMain } from "@/components/nav-main";
import { NavUser } from "@/components/nav-user";
import { Sidebar, SidebarContent, SidebarFooter, SidebarHeader } from "@/components/ui/sidebar";
import useCheckSession from "@/hooks/check-session";

const navigation = [
  { title: "Dashboard", url: "/dashboard", icon: LayoutDashboard },
  { title: "Campaigns", url: "/campaigns", icon: Mail },
  { title: "Templates", url: "/templates", icon: FileText },
  { title: "Analytics", url: "/dashboard/analytics", icon: BarChart3 },
  { title: "Settings", url: "/settings", icon: Settings },
];

export function AppSidebar() {
  const { user } = useCheckSession();
  const metadata = user?.user_metadata;
  const names = [metadata?.first_name, metadata?.last_name]
    .filter((name) => typeof name === "string" && name.trim() && name.length <= 80)
    .join(" ");
  const name =
    [names, metadata?.full_name, metadata?.name].find(
      (value) => typeof value === "string" && value.trim() && value.length <= 160,
    ) ||
    user?.email ||
    "";
  return (
    <Sidebar collapsible="icon">
      <SidebarHeader>
        <Link
          href="/dashboard"
          aria-label="BulkMailer dashboard"
          className="flex h-9 items-center px-1"
        >
          <Image src="/BulkMailer.svg" alt="" width={24} height={24} />
          <LogoTitle className="ml-2 group-data-[collapsible=icon]:hidden" />
        </Link>
      </SidebarHeader>
      <SidebarContent>
        <NavMain items={navigation} />
      </SidebarContent>
      <SidebarFooter>{user && <NavUser user={{ name, email: user.email }} />}</SidebarFooter>
    </Sidebar>
  );
}
