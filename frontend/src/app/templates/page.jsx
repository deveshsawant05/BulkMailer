import Sidebar from "@/components/global/sidebar";
import { templateWorkspace } from "@/app/actions/template-workspace";
import { TemplateLibrary } from "@/components/templates/template-library";
import "./template-workspace.css";

export default async function TemplatesPage() {
  const result = await templateWorkspace();
  return (
    <Sidebar>
      <section className="mail-workspace">
        {result.error ? (
          <>
            <h1>Templates</h1>
            <p role="alert">{result.error}</p>
          </>
        ) : (
          <TemplateLibrary {...result} />
        )}
      </section>
    </Sidebar>
  );
}
