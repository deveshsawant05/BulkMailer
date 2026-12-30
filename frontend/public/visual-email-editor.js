/* global unlayer */
const parentOrigin = new URL(window.location.href).searchParams.get("parent");
const send = (message) => parent.postMessage({ bulkmailerVisual: true, ...message }, parentOrigin);

if (!parentOrigin || parentOrigin === window.location.origin) {
  document.querySelector("#builder").textContent = "Open this editor from BulkMailer.";
} else if (typeof unlayer === "undefined") {
  send({ type: "error" });
} else {
  const editor = unlayer.createEditor({
    id: "builder",
    displayMode: "email",
    tools: { html: { enabled: false }, form: { enabled: false } },
    features: { stockImages: { enabled: false }, userUploads: false },
  });
  function append(type, values) {
    editor.saveDesign((design) => {
      design.counters ??= {};
      const next = (key) => (design.counters[key] = (design.counters[key] ?? 0) + 1);
      const row = next("u_row");
      const column = next("u_column");
      const content = next("u_content_" + type);
      design.body.rows.push({
        id: "bm-row-" + crypto.randomUUID(),
        cells: [1],
        values: { _meta: { htmlID: "u_row_" + row, htmlClassNames: "u_row" } },
        columns: [{
          id: "bm-column-" + crypto.randomUUID(),
          values: { _meta: { htmlID: "u_column_" + column, htmlClassNames: "u_column" } },
          contents: [{
            id: "bm-content-" + crypto.randomUUID(), type,
            values: { ...values, _meta: { htmlID: "u_content_" + type + "_" + content, htmlClassNames: "u_content_" + type } },
          }],
        }],
      });
      editor.loadDesign(design);
    });
  }
  editor.addEventListener("editor:ready", () => send({ type: "ready" }));
  editor.addEventListener("design:loaded", () => send({ type: "changed" }));
  editor.addEventListener("design:updated", () => send({ type: "changed" }));
  window.addEventListener("message", ({ source, origin, data }) => {
    if (source !== parent || origin !== parentOrigin || !data?.bulkmailerVisual) return;
    switch (data.type) {
      case "load": editor.loadDesign(data.design); break;
      case "tags": editor.setMergeTags(data.tags); break;
      case "capture":
        editor.exportHtml(({ design, html }) => send({ type: "export", request: data.request, design, html }));
        break;
      case "image":
        append("image", { src: { url: data.url }, altText: data.alt, textAlign: "center", containerPadding: "10px" });
        break;
      case "edit-image":
        editor.saveDesign((design) => {
          const images = design.body.rows.flatMap(row=>row.columns.flatMap(column=>column.contents))
            .filter(block=>block.type==="image");
          const block = images[data.index];
          if (block) {
            block.values.src = { ...block.values.src, url: data.url };
            block.values.altText = data.alt;
            editor.loadDesign(design);
          }
        });
        break;
      case "signature": append("text", { text: data.html, containerPadding: "10px" }); break;
      default: break;
    }
  });
}
