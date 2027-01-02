import { randomUUID } from "node:crypto";
import { redirect } from "next/navigation";
import { z } from "zod";
import { getGmailConnections } from "@/app/actions/campaigns";
import { getTemplateChoices } from "@/app/actions/templates";
import { CreateCampaignForm } from "@/components/campaigns/create-campaign-form";
import { SidebarTrigger } from "@/components/ui/sidebar";

export default async function CreateCampaignPage({ searchParams }) {
  const params = await searchParams;
  const requestId = z.uuidv4().safeParse(params.draftRequest);
  if (!requestId.success) {
    const query = new URLSearchParams({ draftRequest: randomUUID() });
    for (const key of ["contacts", "list", "template"]) {
      if (typeof params[key] === "string") query.set(key, params[key]);
    }
    redirect(`/campaigns/create?${query}`);
  }
  const [choices, senders] = await Promise.all([getTemplateChoices(), getGmailConnections()]);
  const contacts = typeof params.contacts === "string" ? params.contacts.split(",") : [];
  const lists = typeof params.list === "string" ? [params.list] : [];
  const templates = choices.data ?? [];
  const initialTemplate = templates.find((template) => template.id === params.template)?.id;

  return (
    <CreateCampaignForm
      templates={templates}
      gmailConnections={senders.data}
      draftRequestId={requestId.data}
      sources={contacts.length || lists.length ? { contacts, lists } : undefined}
      initialTemplate={initialTemplate}
      mobileNavigation={
        <SidebarTrigger className="md:hidden shrink-0" aria-label="Open navigation" />
      }
    />
  );
}
