import Link from "next/link";
import { TemplateNavigation } from "@/components/templates/template-navigation";
import Sidebar from "@/components/global/sidebar";
import { editorSettings } from "@/app/actions/template-workspace";
import { TemplateEditor } from "@/components/templates/template-editor";
import "../template-workspace.css";

export default async function NewTemplatePage({ searchParams }) {
  const { editor: kind } = await searchParams;
  const selected = kind === "standard" || kind === "visual";
  const settings = selected ? await editorSettings() : null;
  return (
    <Sidebar>
      <section className="mail-workspace">
        {!selected ? (
          <>
            <Link className="mail-action w-fit" href="/templates">
              Back to templates
            </Link>
            <div className="mail-actions">
              <TemplateNavigation />
              <h1>New template</h1>
            </div>
            <div className="mail-cards">
              <div className="mail-panel">
                <h2>Standard editor</h2>
                <p className="text-sm">Compose a rich-text email with links, images and tables.</p>
                <Link
                  className="mail-action mail-primary w-fit"
                  href="/templates/new?editor=standard"
                >
                  Choose Standard
                </Link>
              </div>
              <div className="mail-panel">
                <h2>Visual editor</h2>
                <p className="text-sm">Arrange email sections with the drag-and-drop builder.</p>
                <Link
                  className="mail-action mail-primary w-fit"
                  href="/templates/new?editor=visual"
                >
                  Choose Visual
                </Link>
              </div>
            </div>
          </>
        ) : settings?.error ? (
          <p role="alert">{settings.error}</p>
        ) : (
          <TemplateEditor
            key={kind}
            kind={kind}
            groups={settings.groups}
            initialSignatures={settings.signatures}
          />
        )}
      </section>
    </Sidebar>
  );
}
