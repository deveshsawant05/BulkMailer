"use client";

import { useState } from "react";

const widths = { Desktop: 800, Tablet: 600, Mobile: 375 };
const escape = (value: string) =>
  value.replaceAll("&", "&amp;").replaceAll('"', "&quot;").replaceAll("<", "&lt;");

export function EmailFrame({
  html,
  title,
  external = false,
}: {
  html: string;
  title: string;
  external?: boolean;
}) {
  const managed = process.env.NEXT_PUBLIC_IMAGE_ORIGIN;
  const allowed = managed && /^https:\/\/[a-z0-9-]+\.cloudfront\.net$/.test(managed) ? managed : "";
  const sources = external ? "https:" : allowed || "'none'";
  const policy =
    "default-src 'none'; style-src 'unsafe-inline'; img-src " +
    sources +
    "; base-uri 'none'; form-action 'none'; frame-src 'none'";
  const document =
    '<!doctype html><html><head><meta charset="utf-8"><meta name="referrer" content="no-referrer">' +
    '<meta http-equiv="Content-Security-Policy" content="' +
    escape(policy) +
    '">' +
    "<style>body{margin:12px;overflow-wrap:anywhere;font-family:Arial,sans-serif}img{max-width:100%;height:auto}</style></head>" +
    "<body inert>" +
    html +
    "</body></html>";
  return (
    <iframe
      title={title}
      sandbox=""
      referrerPolicy="no-referrer"
      srcDoc={document}
      tabIndex={-1}
      className="h-full min-h-28 w-full border-0 bg-white pointer-events-none"
    />
  );
}

export function EmailPreview({ html, subject }: { html: string; subject: string }) {
  const [mode, setMode] = useState<keyof typeof widths>("Desktop");
  const [external, setExternal] = useState(false);
  const [source, setSource] = useState(false);
  return (
    <section className="mail-panel" aria-label="Email preview">
      <div className="mail-actions">
        {(Object.keys(widths) as Array<keyof typeof widths>).map((device) => (
          <button
            type="button"
            key={device}
            aria-pressed={mode === device && !source}
            onClick={() => {
              setMode(device);
              setSource(false);
            }}
          >
            {device}
          </button>
        ))}
        <button type="button" aria-pressed={source} onClick={() => setSource(!source)}>
          HTML source
        </button>
        <button type="button" aria-pressed={external} onClick={() => setExternal(!external)}>
          {external ? "Block external images" : "Load external images"}
        </button>
      </div>
      <p className="font-semibold">{subject}</p>
      <p className="text-xs text-muted-foreground">
        Device widths are approximate. Email clients can render the design differently.
      </p>
      {source ? (
        <textarea
          aria-label="Rendered HTML source"
          className="min-h-96 w-full font-mono text-xs"
          readOnly
          value={html}
        />
      ) : (
        <div className="overflow-auto rounded border">
          <div style={{ width: widths[mode], height: 480 }}>
            <EmailFrame title={mode + " email preview"} html={html} external={external} />
          </div>
        </div>
      )}
    </section>
  );
}
