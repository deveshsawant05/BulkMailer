import Link from "next/link";
import { ArrowLeft } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import Sidebar from "@/components/global/sidebar";
import { getTemplateChoices } from "@/app/actions/templates";
import { CampaignTemplate } from "@/components/templates/campaign-template";
import "../../templates/template-workspace.css";
import { CampaignPreparation } from "@/components/campaigns/campaign-preparation";
import { getPreparationSenders } from "@/app/actions/preparation-data";
import { CampaignWorkbook } from "@/components/recipients/campaign-workbook";
import { getCampaignWorkbook, getRecipientCatalog } from "@/app/actions/recipients";
import { SidebarTrigger } from "@/components/ui/sidebar";
import "../../recipients/recipients.css";
import { getCampaignById } from "@/app/actions/campaigns";
import { getCampaignAttachments } from "@/app/actions/campaign-attachments";
import { DuplicateCampaignForm } from "@/components/campaigns/duplicate-campaign-form";

import { CampaignDelivery } from "@/components/campaigns/campaign-delivery";
import { getDeliveryProgress } from "@/app/actions/delivery";

const statusStyles = {
  DRAFT:
    "bg-zinc-100 text-zinc-600 border-zinc-200 dark:bg-zinc-800 dark:text-zinc-400 dark:border-zinc-700",
  QUEUED:
    "bg-amber-50 text-amber-700 border-amber-200 dark:bg-amber-900/20 dark:text-amber-400 dark:border-amber-800",
  PROCESSING:
    "bg-blue-50 text-blue-700 border-blue-200 dark:bg-blue-900/20 dark:text-blue-400 dark:border-blue-800",
  COMPLETED:
    "bg-emerald-50 text-emerald-700 border-emerald-200 dark:bg-emerald-900/20 dark:text-emerald-400 dark:border-emerald-800",
  FAILED:
    "bg-red-50 text-red-700 border-red-200 dark:bg-red-900/20 dark:text-red-400 dark:border-red-800",
  PAUSED:
    "bg-orange-50 text-orange-700 border-orange-200 dark:bg-orange-900/20 dark:text-orange-400 dark:border-orange-800",
};

export default async function CampaignDetailsPage({ params, searchParams }) {
  const { campaignId } = await params;
  const { save } = await searchParams;
  const { data: campaign } = await getCampaignById(campaignId);
  const status = campaign?.status ?? "DRAFT";
  const [choices, recipientData, catalog, attachments, senders, delivery] = await Promise.all([
    campaign && status === "DRAFT" ? getTemplateChoices() : null,
    campaign ? getCampaignWorkbook(campaign.id) : null,
    campaign && status === "DRAFT" ? getRecipientCatalog() : null,
    campaign ? getCampaignAttachments(campaign.id) : null,
    campaign && status === "DRAFT" ? getPreparationSenders() : null,
    campaign && status !== "DRAFT" ? getDeliveryProgress(campaign.id) : null,
  ]);

  return (
    <Sidebar>
      <main className="flex min-h-screen flex-1 flex-col bg-[#f8f9fc] dark:bg-zinc-950">
        <div className="flex shrink-0 flex-wrap items-center gap-x-3 gap-y-2 border-b border-zinc-200 bg-white px-3 py-3 sm:px-6 dark:border-zinc-800 dark:bg-zinc-900">
          <SidebarTrigger className="md:hidden shrink-0" aria-label="Open navigation" />
          <Link
            href="/campaigns"
            className="flex shrink-0 items-center gap-2 whitespace-nowrap text-sm font-medium text-zinc-500 transition-colors hover:text-blue-600 dark:text-zinc-400 dark:hover:text-blue-400"
          >
            <ArrowLeft className="h-4 w-4" />
            Back to Campaigns
          </Link>
          {campaign && (
            <>
              <h1 className="truncate text-sm font-semibold text-zinc-900 dark:text-zinc-100">
                {campaign.name}
              </h1>
              {!delivery && (
                <Badge
                  variant="outline"
                  className={`shrink-0 text-[10px] font-bold uppercase tracking-wider ${statusStyles[status] ?? ""}`}
                >
                  {status}
                </Badge>
              )}
              {!delivery && <DuplicateCampaignForm campaignId={campaign.id} />}
            </>
          )}
        </div>

        <div className="mx-auto w-full max-w-5xl px-2 py-4 sm:px-6 sm:py-8">
          {campaign ? (
            <section className="rounded-2xl border border-zinc-200 bg-white p-3 sm:p-6 dark:border-zinc-800 dark:bg-zinc-900">
              {campaign.description && (
                <p className="mb-5 whitespace-pre-wrap text-sm">{campaign.description}</p>
              )}
              <dl className="grid gap-4 sm:grid-cols-3">
                <div>
                  <dt className="text-xs font-semibold text-zinc-500">Subject</dt>
                  <dd className="mt-1 break-words text-sm">{campaign.subject_template}</dd>
                </div>
                {campaign.templates?.name && (
                  <div>
                    <dt className="text-xs font-semibold text-zinc-500">Template</dt>
                    <dd className="mt-1 break-words text-sm">{campaign.templates.name}</dd>
                  </div>
                )}
              </dl>
              {catalog?.error && <p role="alert">{catalog.error}</p>}
              {attachments?.error && <p role="alert">{attachments.error}</p>}
              {recipientData?.error && <p role="alert">{recipientData.error}</p>}
              {status === "DRAFT" ? (
                <CampaignPreparation
                  campaign={campaign}
                  choices={choices?.data ?? []}
                  workbook={recipientData?.data ?? null}
                  lists={catalog?.data?.lists ?? []}
                  attachments={attachments?.data ?? null}
                  senders={senders}
                  saveFailed={save === "failed"}
                />
              ) : delivery ? (
                <CampaignDelivery
                  key={`${delivery.state}-${delivery.lifecycle?.state}-${delivery.lifecycle?.archivedAt}`}
                  id={campaign.id}
                  initial={delivery}
                />
              ) : (
                <>
                  <CampaignTemplate campaign={campaign} choices={[]} />
                  {recipientData?.data && (
                    <CampaignWorkbook
                      campaignId={campaign.id}
                      workbook={recipientData.data}
                      lists={[]}
                      templateVersion={campaign.updated_at}
                      attachments={attachments?.data ?? null}
                    />
                  )}
                </>
              )}
            </section>
          ) : (
            <p className="text-center text-sm text-red-500">Campaign not found.</p>
          )}
        </div>
      </main>
    </Sidebar>
  );
}
