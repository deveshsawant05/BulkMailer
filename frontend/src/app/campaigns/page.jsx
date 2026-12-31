import Link from "next/link";
import { Edit, Plus, Trash2, Mail, Megaphone, Users } from "lucide-react";

import { getCampaigns, deleteDraftFromForm } from "@/app/actions/campaigns";
import Sidebar from "@/components/global/sidebar";
import { SidebarTrigger } from "@/components/ui/sidebar";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";

function formatDate(value) {
  if (!value) return "--";
  return new Intl.DateTimeFormat("en", {
    month: "short",
    day: "numeric",
    year: "numeric",
  }).format(new Date(value));
}

const statusStyles = {
  DRAFT:
    "bg-zinc-100 text-zinc-600 border-zinc-200 dark:bg-zinc-800 dark:text-zinc-400 dark:border-zinc-700",
  QUEUED:
    "bg-amber-50 text-amber-700 border-amber-200 dark:bg-amber-900/20 dark:text-amber-400 dark:border-amber-800",
  PROCESSING:
    "bg-emerald-50 text-emerald-700 border-emerald-200 dark:bg-emerald-900/20 dark:text-emerald-400 dark:border-emerald-800",
  COMPLETED:
    "bg-blue-50 text-blue-700 border-blue-200 dark:bg-blue-900/20 dark:text-blue-400 dark:border-blue-800",
  FAILED:
    "bg-red-50 text-red-700 border-red-200 dark:bg-red-900/20 dark:text-red-400 dark:border-red-800",
  PAUSED:
    "bg-orange-50 text-orange-700 border-orange-200 dark:bg-orange-900/20 dark:text-orange-400 dark:border-orange-800",
};

export default async function CampaignsPage({ searchParams }) {
  const params = await searchParams;
  const archived = params.archived === "true";
  const result = await getCampaigns(archived);
  const search = typeof params.q === "string" ? params.q.slice(0, 200) : "";
  const statusFilter = typeof params.status === "string" ? params.status : "";
  const sort = typeof params.sort === "string" ? params.sort : "";
  const statuses = [...new Set((result.data ?? []).map(({ status }) => status))].sort();
  const campaigns = (result.data ?? []).filter(
    ({ name, status }) =>
      name.toLowerCase().includes(search.trim().toLowerCase()) &&
      (!statusFilter || status === statusFilter),
  );
  if (sort === "name") campaigns.sort((left, right) => left.name.localeCompare(right.name));
  if (sort === "oldest") campaigns.reverse();

  return (
    <Sidebar>
      <main className="flex-1 min-h-screen bg-[#f8f9fc] dark:bg-zinc-950">
        <div className="max-w-7xl mx-auto px-3 py-4 sm:px-6">
          <header className="mb-4 flex flex-wrap items-center gap-3">
            <SidebarTrigger className="md:hidden" aria-label="Open navigation" />
            <h1 className="text-lg font-semibold">
              {archived ? "Archived campaigns" : "Campaigns"}
            </h1>
            <Button asChild variant="outline" size="sm">
              <Link href={archived ? "/campaigns" : "/campaigns?archived=true"}>
                {archived ? "Campaigns" : "Archive"}
              </Link>
            </Button>
            <Button asChild variant="outline" size="sm">
              <Link href="/notifications">Notifications</Link>
            </Button>
            <Button asChild size="sm">
              <Link href="/campaigns/create">
                <Plus className="size-4" /> New campaign
              </Link>
            </Button>
          </header>
          <form className="mb-4 flex flex-wrap items-end gap-3">
            {archived && <input type="hidden" name="archived" value="true" />}
            <label className="grid gap-1 text-xs font-semibold">
              Search campaigns
              <input
                name="q"
                defaultValue={search}
                maxLength={200}
                className="h-8 rounded-md border bg-background px-2"
              />
            </label>
            <label className="grid gap-1 text-xs font-semibold">
              Status
              <select
                name="status"
                defaultValue={statusFilter}
                className="h-8 rounded-md border bg-background px-2"
              >
                <option value="">All statuses</option>
                {statuses.map((status) => (
                  <option key={status} value={status}>
                    {status.toLowerCase()}
                  </option>
                ))}
              </select>
            </label>
            <label className="grid gap-1 text-xs font-semibold">
              Sort
              <select
                name="sort"
                defaultValue={sort}
                className="h-8 rounded-md border bg-background px-2"
              >
                <option value="">Recently updated</option>
                <option value="oldest">Oldest update</option>
                <option value="name">Name</option>
              </select>
            </label>
            <Button type="submit" variant="outline" size="sm">
              Apply
            </Button>
          </form>

          {params.delete === "deleted" && (
            <p role="status" className="mb-3 text-sm">
              Draft deleted.
            </p>
          )}
          {params.delete === "attachments" && (
            <p role="alert" className="mb-3 text-sm">
              Remove campaign attachments and wait for cleanup before deleting this draft.
            </p>
          )}
          {params.delete === "failed" && (
            <p role="alert" className="mb-3 text-sm">
              Could not delete this draft.
            </p>
          )}
          {!result.success ? (
            <div className="rounded-2xl border border-red-200 bg-red-50 dark:bg-red-900/10 dark:border-red-900/30 px-5 py-4 text-sm text-red-600 dark:text-red-400 font-medium">
              {result.error}
            </div>
          ) : campaigns.length === 0 ? (
            /* ── Empty state ── */
            <div className="flex flex-col items-center justify-center py-16 gap-5 rounded-xl border border-dashed border-zinc-200 dark:border-zinc-800 bg-white dark:bg-zinc-900/50">
              <div className="w-12 h-12 rounded-xl bg-blue-50 dark:bg-blue-900/20 flex items-center justify-center">
                <Megaphone className="w-6 h-6 text-blue-600 dark:text-blue-400" />
              </div>
              <div className="text-center">
                <p className="font-semibold text-zinc-900 dark:text-white text-sm">
                  {result.data.length ? "No matching campaigns" : "No campaigns yet"}
                </p>
                <p className="text-xs text-zinc-500 dark:text-zinc-400 mt-1">
                  {result.data.length
                    ? "Adjust the search or status filter."
                    : "Create a draft to prepare your first campaign."}
                </p>
              </div>
            </div>
          ) : (
            /* ── Campaign table ── */
            <div className="bg-white dark:bg-zinc-900 rounded-xl border border-zinc-200 dark:border-zinc-800 overflow-x-auto shadow-sm">
              {/* Table Header */}
              <div className="grid min-w-[720px] grid-cols-[2fr_1.5fr_1fr_1fr_1fr_10rem] gap-4 px-6 py-3 bg-zinc-50 dark:bg-zinc-800/50 border-b border-zinc-200 dark:border-zinc-800">
                {["Campaign", "Template", "Status", "Recipients", "Updated", ""].map((h, i) => (
                  <div
                    key={i}
                    className="text-xs font-semibold text-zinc-500 dark:text-zinc-400 uppercase tracking-wider"
                  >
                    {h}
                  </div>
                ))}
              </div>

              {/* Table Rows */}
              {campaigns.map((campaign, idx) => {
                const templateName = campaign.templates?.name ?? "—";
                const status = (campaign.status ?? "DRAFT").toUpperCase();

                return (
                  <div
                    key={campaign.id}
                    className={`grid min-w-[720px] grid-cols-[2fr_1.5fr_1fr_1fr_1fr_10rem] gap-4 px-6 py-4 items-center group transition-colors hover:bg-blue-50/40 dark:hover:bg-blue-900/10 ${
                      idx !== 0 ? "border-t border-zinc-100 dark:border-zinc-800" : ""
                    }`}
                  >
                    {/* Name */}
                    <div className="flex items-center gap-3 min-w-0">
                      <div className="w-8 h-8 rounded-lg bg-blue-100 dark:bg-blue-900/30 flex items-center justify-center shrink-0">
                        <Mail className="w-4 h-4 text-blue-600 dark:text-blue-400" />
                      </div>
                      <div className="min-w-0">
                        <p className="font-semibold text-zinc-900 dark:text-white text-sm truncate">
                          {campaign.name}
                        </p>
                        {campaign.description && (
                          <p className="text-xs text-zinc-400 dark:text-zinc-500 truncate mt-0.5">
                            {campaign.description}
                          </p>
                        )}
                      </div>
                    </div>

                    {/* Template */}
                    <div className="text-sm text-zinc-600 dark:text-zinc-300 truncate">
                      {templateName}
                    </div>

                    {/* Status */}
                    <div>
                      <Badge
                        variant="outline"
                        className={`text-[10px] font-bold capitalize ${
                          statusStyles[status] || statusStyles.DRAFT
                        }`}
                      >
                        {status.toLowerCase()}
                      </Badge>
                    </div>

                    {/* Recipients */}
                    <div className="flex items-center gap-1.5 text-sm text-zinc-500 dark:text-zinc-400">
                      <Users className="w-3.5 h-3.5" />
                      {campaign.recipient_count ?? 0}
                    </div>

                    {/* Date */}
                    <div className="text-sm text-zinc-400 dark:text-zinc-500">
                      {formatDate(campaign.updated_at)}
                    </div>

                    {/* Actions */}
                    <div className="flex items-center gap-2">
                      <Button
                        asChild
                        variant="outline"
                        size="sm"
                        className="h-8 px-3 rounded-lg border-zinc-200 dark:border-zinc-700 text-zinc-700 dark:text-zinc-300 hover:bg-blue-50 hover:border-blue-200 hover:text-blue-700 dark:hover:bg-blue-900/20 gap-1.5 text-xs font-medium transition-all"
                      >
                        <Link href={`/campaigns/${campaign.id}`}>
                          <Edit className="h-3.5 w-3.5" /> {status === "DRAFT" ? "Resume" : "View"}
                        </Link>
                      </Button>
                      {status === "DRAFT" && (
                        <details className="text-xs" suppressHydrationWarning>
                          <summary className="cursor-pointer py-1 text-red-700 dark:text-red-400">
                            Delete
                          </summary>
                          <form action={deleteDraftFromForm.bind(null, campaign.id)}>
                            <Button
                              type="submit"
                              variant="destructive"
                              size="sm"
                              aria-label={`Confirm deletion of ${campaign.name}`}
                            >
                              <Trash2 className="size-3" /> Confirm
                            </Button>
                          </form>
                        </details>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      </main>
    </Sidebar>
  );
}
