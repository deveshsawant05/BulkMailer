"use client";
import { PanelLeft } from "lucide-react";
import { useSidebar } from "@/components/ui/sidebar";

export function TemplateNavigation() {
  const { toggleSidebar } = useSidebar();
  return (
    <button
      className="mail-mobile-nav"
      type="button"
      aria-label="Open workspace navigation"
      onClick={toggleSidebar}
    >
      <PanelLeft size={16} aria-hidden="true" />
    </button>
  );
}
