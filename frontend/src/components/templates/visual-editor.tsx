"use client";
import { getVisualOrigin } from "@/lib/templates/visual-origin";
import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from "react";
import type { EditorHandle, ImageInput } from "./standard-editor";
import { cleanPaste } from "./standard-editor";

type Exported = Awaited<ReturnType<EditorHandle["capture"]>>;
type VisualHandle = EditorHandle & { editImage(index: number, image: ImageInput): void };
const subscribeToOrigin = () => () => {};
const browserOrigin = () => getVisualOrigin(window.location.origin) ?? "";
const serverOrigin = () => undefined;

export function VisualEditor({
  value,
  variables,
  change,
  ready,
}: {
  value?: Record<string, unknown> | null;
  variables: string[];
  change: () => void;
  ready: (handle: VisualHandle | null) => void;
}) {
  const frame = useRef<HTMLIFrameElement>(null);
  const origin = useSyncExternalStore(subscribeToOrigin, browserOrigin, serverOrigin);
  const [active, setActive] = useState(false);
  const [failure, setFailure] = useState(false);
  const [reload, setReload] = useState(0);
  const original = useRef(value);
  const send = useCallback(
    (type: string, fields: Record<string, unknown> = {}) => {
      if (origin)
        frame.current?.contentWindow?.postMessage(
          { bulkmailerVisual: true, type, ...fields },
          origin,
        );
    },
    [origin],
  );

  useEffect(() => {
    if (!origin) return;
    const captures = new Map<string, { done: (value: Exported) => void; timer: number }>();
    const limit = window.setTimeout(() => setFailure(true), 30000);
    let initialLoad = Boolean(original.current);
    function activate() {
      clearTimeout(limit);
      setActive(true);
      setFailure(false);
      ready({
        capture: () =>
          new Promise((resolve, reject) => {
            const request = crypto.randomUUID();
            const timer = window.setTimeout(() => {
              captures.delete(request);
              reject(new Error("The visual editor did not respond. Try saving again."));
            }, 7000);
            captures.set(request, { done: resolve, timer });
            send("capture", { request });
          }),
        insertText: (text) =>
          send("signature", { html: cleanPaste("<p>" + text.replaceAll("<", "&lt;") + "</p>") }),
        insertImage: (image) => send("image", image),
        editImage: (index, image) => send("edit-image", { ...image, index }),
        insertSignature: (html) => send("signature", { html: cleanPaste(html) }),
      });
    }
    function receive(event: MessageEvent) {
      if (
        event.source !== frame.current?.contentWindow ||
        event.origin !== origin ||
        !event.data?.bulkmailerVisual
      )
        return;
      const data = event.data;
      if (data.type === "ready") {
        if (original.current) send("load", { design: original.current });
        else activate();
      } else if (data.type === "changed") {
        if (initialLoad) {
          initialLoad = false;
          activate();
        } else change();
      } else if (
        data.type === "export" &&
        typeof data.html === "string" &&
        data.design &&
        typeof data.design === "object"
      ) {
        const capture = captures.get(data.request);
        if (capture) {
          clearTimeout(capture.timer);
          captures.delete(data.request);
          capture.done({ html: data.html, design: data.design });
        }
      } else if (data.type === "error") setFailure(true);
    }
    window.addEventListener("message", receive);
    return () => {
      window.removeEventListener("message", receive);
      clearTimeout(limit);
      ready(null);
    };
  }, [change, ready, reload, origin, send]);
  useEffect(() => {
    if (active)
      send("tags", {
        tags: Object.fromEntries(
          variables.map((key) => [key, { name: key, value: "{{" + key + "}}" }]),
        ),
      });
  }, [variables, active, send]);
  if (origin === "") return <p role="alert">The visual editor origin is unavailable.</p>;
  return (
    <div className="mail-panel">
      {!active && !failure && <p role="status">Loading visual editor…</p>}
      {failure && (
        <p role="alert">
          The visual editor could not start.{" "}
          <button
            type="button"
            onClick={() => {
              setFailure(false);
              setReload(reload + 1);
            }}
          >
            Retry
          </button>
        </p>
      )}
      {origin && (
        <iframe
          key={reload}
          ref={frame}
          src={
            origin +
            "/visual-email-editor.html?parent=" +
            encodeURIComponent(window.location.origin)
          }
          title="Unlayer visual editor"
          sandbox="allow-scripts allow-same-origin"
          referrerPolicy="no-referrer"
          className="h-[680px] w-full rounded border bg-white"
        />
      )}
    </div>
  );
}
