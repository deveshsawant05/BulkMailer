"use client";

import { useState, useActionState, type ReactNode } from "react";
import Link from "next/link";
import { ArrowLeft, Loader2, Save, Mail, Users, Sparkles } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import Sidebar from "@/components/global/sidebar";
import { createCampaignFromForm } from "@/app/actions/campaigns";

export function CreateCampaignForm({
  templates,
  gmailConnections,
  draftRequestId,
  sources,
  initialTemplate,
  mobileNavigation,
}: {
  templates: { id: string; name: string; subject_template: string }[];
  gmailConnections: { id: string; gmail_email: string }[];
  draftRequestId: string;
  sources?: { contacts: string[]; lists: string[] };
  initialTemplate?: string;
  mobileNavigation: ReactNode;
}) {
  const [{ error }, formAction, isSaving] = useActionState(
    createCampaignFromForm.bind(null, draftRequestId, sources),
    { error: "" },
  );
  const [name, setName] = useState("");
  const [description, setDescription] = useState("");
  const [templateId, setTemplateId] = useState(initialTemplate ?? "");
  const [gmailConnectionId, setGmailConnectionId] = useState("");
  const subjectLine =
    templates.find((template) => template.id === templateId)?.subject_template ?? "";
  const [recipients, setRecipients] = useState("");

  const recipientCount = new Set(
    recipients
      .split(",")
      .map((e) => e.trim())
      .filter(Boolean),
  ).size;

  return (
    <Sidebar>
      <main className="flex-1 min-h-screen bg-[#f8f9fc] dark:bg-zinc-950 flex flex-col">
        <div className="bg-white dark:bg-zinc-900 border-b border-zinc-200 dark:border-zinc-800 px-6 py-3 flex items-center gap-3 shrink-0">
          {mobileNavigation}
          <Link
            href="/campaigns"
            className="flex items-center gap-2 text-sm font-medium text-zinc-500 dark:text-zinc-400 hover:text-blue-600 dark:hover:text-blue-400 transition-colors"
          >
            <ArrowLeft className="w-4 h-4" />
            Back to Campaigns
          </Link>
          <h1 className="text-lg font-semibold text-zinc-900 dark:text-white">Create Campaign</h1>
        </div>

        <form
          action={formAction}
          className="max-w-4xl w-full mx-auto px-4 py-4 sm:px-6 flex flex-col gap-4"
        >
          {error && (
            <div
              role="alert"
              className="rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-600 font-medium"
            >
              {error}
            </div>
          )}

          {/* Campaign Details */}
          <div className="bg-white dark:bg-zinc-900 rounded-2xl border border-zinc-200 dark:border-zinc-800 shadow-sm overflow-hidden">
            <div className="flex items-center gap-2.5 px-5 py-3.5 border-b border-zinc-100 dark:border-zinc-800 bg-zinc-50/60 dark:bg-zinc-800/30">
              <div className="w-6 h-6 rounded-lg bg-blue-600 flex items-center justify-center">
                <Sparkles className="w-3 h-3 text-white" />
              </div>
              <h2 className="text-sm font-semibold text-zinc-900 dark:text-white">
                Campaign Details
              </h2>
            </div>
            <div className="p-5 flex flex-col gap-4">
              <div className="flex flex-col gap-1.5">
                <label
                  htmlFor="draft-name"
                  className="text-xs font-bold text-zinc-500 uppercase tracking-widest"
                >
                  Name <span className="text-red-500">*</span>
                </label>
                <Input
                  id="draft-name"
                  name="name"
                  required
                  maxLength={1024}
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  placeholder="e.g. Q3 Product Launch"
                  className="h-10 rounded-xl border-zinc-200 dark:border-zinc-700 bg-white dark:bg-zinc-800/50 focus-visible:ring-blue-500 focus-visible:border-blue-400 text-sm font-medium"
                />
              </div>
              <div className="flex flex-col gap-1.5">
                <label
                  htmlFor="draft-description"
                  className="text-xs font-bold text-zinc-500 uppercase tracking-widest"
                >
                  Description
                </label>
                <textarea
                  id="draft-description"
                  name="description"
                  value={description}
                  onChange={(e) => setDescription(e.target.value)}
                  placeholder="Internal notes about this campaign..."
                  className="min-h-[80px] rounded-xl border border-zinc-200 dark:border-zinc-700 bg-white dark:bg-zinc-800/50 px-3 py-2 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500 focus-visible:border-blue-400 text-sm resize-y"
                />
              </div>
            </div>
          </div>

          {/* Email Configuration */}
          <div className="bg-white dark:bg-zinc-900 rounded-2xl border border-zinc-200 dark:border-zinc-800 shadow-sm overflow-hidden">
            <div className="flex items-center gap-2.5 px-5 py-3.5 border-b border-zinc-100 dark:border-zinc-800 bg-zinc-50/60 dark:bg-zinc-800/30">
              <div className="w-6 h-6 rounded-lg bg-indigo-600 flex items-center justify-center">
                <Mail className="w-3 h-3 text-white" />
              </div>
              <h2 className="text-sm font-semibold text-zinc-900 dark:text-white">
                Email Configuration
              </h2>
            </div>
            <div className="p-5 flex flex-col gap-4">
              <div className="flex flex-col gap-1.5">
                <label
                  htmlFor="draft-sender"
                  className="text-xs font-bold text-zinc-500 uppercase tracking-widest"
                >
                  Sender account (optional)
                </label>
                <div className="relative">
                  <select
                    id="draft-sender"
                    name="gmail_connection_id"
                    value={gmailConnectionId}
                    onChange={(e) => setGmailConnectionId(e.target.value)}
                    className="h-10 w-full pl-3 rounded-xl border border-zinc-200 dark:border-zinc-700 bg-white dark:bg-zinc-800/50 pr-3 text-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500"
                  >
                    <option value="">Choose later</option>
                    {gmailConnections.map((c) => (
                      <option key={c.id} value={c.id}>
                        {c.gmail_email}
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              <div className="flex flex-col gap-1.5">
                <label
                  htmlFor="draft-template"
                  className="text-xs font-bold text-zinc-500 uppercase tracking-widest"
                >
                  Template (optional)
                </label>
                <select
                  id="draft-template"
                  name="template_id"
                  value={templateId}
                  onChange={(event) => setTemplateId(event.target.value)}
                  className="h-10 rounded-xl border border-zinc-200 dark:border-zinc-700 bg-white dark:bg-zinc-800/50 px-3 text-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500"
                >
                  <option value="">-- Select a Template --</option>
                  {templates.map((t) => (
                    <option key={t.id} value={t.id}>
                      {t.name}
                    </option>
                  ))}
                </select>
              </div>

              <div className="flex flex-col gap-1.5">
                <label
                  htmlFor="draft-subject"
                  className="text-xs font-bold text-zinc-500 uppercase tracking-widest"
                >
                  Subject preview
                </label>
                <div className="relative">
                  <Input
                    id="draft-subject"
                    value={subjectLine}
                    readOnly
                    placeholder="Select a template to preview its subject"
                    className="h-10 rounded-xl border-zinc-200 dark:border-zinc-700 bg-white dark:bg-zinc-800/50 focus-visible:ring-blue-500 focus-visible:border-blue-400 text-sm font-medium"
                  />
                </div>
              </div>
            </div>
          </div>

          {/* Recipients */}
          <div className="bg-white dark:bg-zinc-900 rounded-2xl border border-zinc-200 dark:border-zinc-800 shadow-sm overflow-hidden">
            <div className="flex items-center justify-between px-5 py-3.5 border-b border-zinc-100 dark:border-zinc-800 bg-zinc-50/60 dark:bg-zinc-800/30">
              <div className="flex items-center gap-2.5">
                <div className="w-6 h-6 rounded-lg bg-emerald-600 flex items-center justify-center">
                  <Users className="w-3 h-3 text-white" />
                </div>
                <h2 className="text-sm font-semibold text-zinc-900 dark:text-white">Recipients</h2>
              </div>
              <span className="text-[11px] font-bold text-emerald-600 bg-emerald-50 border border-emerald-100 px-2 py-0.5 rounded-full">
                {recipientCount} recipients
              </span>
            </div>
            <div className="p-5 flex flex-col gap-3">
              {sources && (
                <p className="text-sm">
                  Saved sources selected. Their current values will be copied when you save the
                  draft.
                </p>
              )}
              <textarea
                name="recipients"
                aria-label="Recipient email addresses"
                value={recipients}
                onChange={(e) => setRecipients(e.target.value)}
                placeholder="john@example.com, jane@example.com..."
                className="min-h-[120px] rounded-xl border border-zinc-200 dark:border-zinc-700 bg-white dark:bg-zinc-800/50 px-3 py-2 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500 focus-visible:border-blue-400 text-sm resize-y"
              />
              <p className="text-[11px] text-zinc-500">
                Enter addresses separated by commas or line breaks. For CSV, lists and
                personalization, open the saved draft.
              </p>
            </div>
          </div>

          {/* Actions */}
          <div className="flex items-center justify-end gap-3 mt-2">
            <Button
              type="submit"
              disabled={isSaving}
              className="h-10 px-5 bg-blue-600 hover:bg-blue-700 text-white rounded-xl font-medium shadow-sm shadow-blue-600/20 gap-2 transition-all"
            >
              {isSaving ? (
                <Loader2 className="h-4 w-4 animate-spin" />
              ) : (
                <Save className="h-4 w-4" />
              )}
              Save as Draft
            </Button>
          </div>
        </form>
      </main>
    </Sidebar>
  );
}
