import Link from "next/link";
import { getTemplateById } from "@/app/actions/templates";
import { editorSettings } from "@/app/actions/template-workspace";
import Sidebar from "@/components/global/sidebar";
import { TemplateEditor } from "@/components/templates/template-editor";
import "../../template-workspace.css";

export default async function EditTemplatePage({ params }) {
  const { id } = await params;
  const [result, settings] = await Promise.all([getTemplateById(id), editorSettings()]);
  return (
    <Sidebar>
      <section className="mail-workspace">
        {result.data?.user_id && !settings.error ? (
          <TemplateEditor
            initial={result.data}
            kind={result.data.editor_kind ?? "visual"}
            groups={settings.groups}
            initialSignatures={settings.signatures}
          />
        ) : (
          <>
            <Link className="mail-action w-fit" href="/templates">
              Back to templates
            </Link>
            <p role="alert">
              {result.error ||
                settings.error ||
                "This template is available in the premade library."}
            </p>
          </>
        )}
      </section>
    </Sidebar>
  );
}
