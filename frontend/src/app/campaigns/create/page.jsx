import { getGmailConnections } from "@/app/actions/campaigns";
import { getTemplateChoices } from "@/app/actions/templates";
import { CreateCampaignForm } from "@/components/campaigns/create-campaign-form";
import { SidebarTrigger } from "@/components/ui/sidebar";

export default async function CreateCampaignPage({ searchParams }) {
  const [params, choices, senders] = await Promise.all([
    searchParams,
    getTemplateChoices(),
    getGmailConnections(),
  ]);
  const contacts = typeof params.contacts === "string" ? params.contacts.split(",") : [];
  const lists = typeof params.list === "string" ? [params.list] : [];
  const templates = choices.data ?? [];
  const initialTemplate = templates.find((template) => template.id === params.template)?.id;

  return (
    <CreateCampaignForm
      templates={templates}
      gmailConnections={senders.data}
      sources={contacts.length || lists.length ? { contacts, lists } : undefined}
      initialTemplate={initialTemplate}
      mobileNavigation={
        <SidebarTrigger className="md:hidden shrink-0" aria-label="Open navigation" />
      }
    />
  );
}
