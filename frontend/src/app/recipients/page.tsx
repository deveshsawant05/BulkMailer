import Link from "next/link";
import Sidebar from "@/components/global/sidebar";
import { SidebarTrigger } from "@/components/ui/sidebar";
import { findContacts, getRecipientCatalog } from "@/app/actions/recipients";
import { ContactLibrary } from "@/components/recipients/contact-library";
import "./recipients.css";

export default async function RecipientsPage() {
  const [page, catalog] = await Promise.all([findContacts({}), getRecipientCatalog()]);
  return (
    <Sidebar>
      <section className="recipient-workspace">
        <header className="recipient-tools">
          <span className="md:hidden">
            <SidebarTrigger />
          </span>
          <h1>Recipients</h1>
          <Link href="/recipients/suppressions">Suppressed addresses</Link>
        </header>
        <ContactLibrary
          initial={page.data ?? { rows: [], next: null }}
          initialCatalog={catalog.data ?? { fields: [], lists: [], tags: [] }}
          initialError={page.error ?? catalog.error ?? undefined}
        />
      </section>
    </Sidebar>
  );
}
