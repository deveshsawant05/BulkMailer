"use client";

import { useRef, useState, type KeyboardEvent, type ReactNode } from "react";
import {
  maxCellLength,
  normalizedEmail,
  rowIssues,
  sourceValue,
  type RecipientRow,
  type Variable,
} from "@/lib/recipients/model";

const pageSize = 20;

export function RecipientGrid({
  rows,
  columns,
  variables = [],
  mappings = {},
  editable = true,
  campaign = false,
  initialRow = 1,
  existing,
  change,
  addRow,
  renderAttachments,
}: {
  rows: RecipientRow[];
  columns: string[];
  variables?: Variable[];
  mappings?: Record<string, string>;
  editable?: boolean;
  campaign?: boolean;
  initialRow?: number;
  existing?: Set<string>;
  change: (rows: RecipientRow[]) => void;
  addRow?: () => void;
  renderAttachments?: (row: RecipientRow) => ReactNode;
}) {
  const table = useRef<HTMLTableElement>(null);
  const [search, setSearch] = useState("");
  const [filter, setFilter] = useState("all");
  const [page, setPage] = useState(() => Math.floor((initialRow - 1) / pageSize));
  const issues = rowIssues(rows, variables, mappings, campaign);
  const matching = rows
    .map((row, index) => ({ row, index, issue: issues[index]! }))
    .filter(({ row, issue }) => {
      const text = search.trim().toLowerCase();
      if (
        text &&
        ![row.email, ...Object.values(row.values)].some((value) =>
          value.toLowerCase().includes(text),
        )
      )
        return false;
      if (filter === "errors")
        return (
          issue.invalid || issue.duplicate || Boolean(issue.copies) || issue.missing.length > 0
        );
      if (filter === "excluded") return !row.included;
      if (filter === "included") return row.included;
      return true;
    });
  const current = Math.min(page, Math.max(0, Math.ceil(matching.length / pageSize) - 1));
  const showing = matching.slice(current * pageSize, (current + 1) * pageSize);

  function update(index: number, data: Partial<RecipientRow>) {
    change(rows.map((row, i) => (i === index ? { ...row, ...data } : row)));
  }

  function move(event: KeyboardEvent, row: number, column: number) {
    if (!event.altKey || !event.key.startsWith("Arrow")) return;
    const y = row + (event.key === "ArrowDown" ? 1 : event.key === "ArrowUp" ? -1 : 0);
    const x = column + (event.key === "ArrowRight" ? 1 : event.key === "ArrowLeft" ? -1 : 0);
    const target = table.current?.querySelector<HTMLElement>(`[data-cell="${y}-${x}"]`);
    if (target) {
      event.preventDefault();
      target.focus();
    }
  }

  return (
    <div className="recipient-flow">
      <div className="recipient-tools">
        <label>
          Find rows
          <input
            value={search}
            onChange={(event) => {
              setSearch(event.target.value);
              setPage(0);
            }}
          />
        </label>
        <label>
          Show
          <select
            value={filter}
            onChange={(event) => {
              setFilter(event.target.value);
              setPage(0);
            }}
          >
            <option value="all">All rows</option>
            <option value="included">Included</option>
            <option value="excluded">Excluded</option>
            <option value="errors">Rows with issues</option>
          </select>
        </label>
        {editable && addRow && (
          <button
            type="button"
            onClick={() => {
              setSearch("");
              setFilter("all");
              setPage(Math.floor(rows.length / pageSize));
              addRow();
            }}
          >
            Add row
          </button>
        )}
      </div>
      {editable && rows.length > 0 && (
        <p className="recipient-hint">
          Tab through cells or use Alt + arrow keys. Exclude rows you do not want to include.
        </p>
      )}
      {showing.length === 0 ? (
        <p>{rows.length ? "No matching rows." : "No recipients yet."}</p>
      ) : (
        <div className="recipient-table" tabIndex={0} aria-label="Recipient spreadsheet">
          <table ref={table}>
            <thead>
              <tr>
                <th scope="col">Included</th>
                <th scope="col">Email (required)</th>
                {columns.map((column) => (
                  <th scope="col" key={column}>
                    {column}
                    {variables.some(
                      ({ key, required, fallback }) =>
                        required && !fallback?.trim() && (mappings[key] ?? key) === column,
                    ) && " *"}
                  </th>
                ))}
                <th scope="col">Validation</th>
                {renderAttachments && <th scope="col">Attachments</th>}
                {editable && <th scope="col">Actions</th>}
              </tr>
            </thead>
            <tbody>
              {showing.map(({ row, index, issue }, visible) => (
                <tr key={row.id ?? index} data-excluded={!row.included}>
                  <td>
                    {editable ? (
                      <input
                        type="checkbox"
                        aria-label={`Include row ${index + 1}`}
                        checked={row.included}
                        onChange={(event) => update(index, { included: event.target.checked })}
                      />
                    ) : row.included ? (
                      "Yes"
                    ) : (
                      "No"
                    )}
                  </td>
                  <td>
                    {editable ? (
                      <input
                        aria-label={`Email for row ${index + 1}`}
                        type="text"
                        inputMode="email"
                        maxLength={320}
                        value={row.email}
                        aria-invalid={row.included && (issue.invalid || issue.duplicate)}
                        data-cell={`${visible}-0`}
                        onKeyDown={(event) => move(event, visible, 0)}
                        onChange={(event) => update(index, { email: event.target.value })}
                      />
                    ) : (
                      row.email
                    )}
                  </td>
                  {columns.map((column, col) => (
                    <td key={column}>
                      {editable ? (
                        <textarea
                          aria-label={`${column} for row ${index + 1}`}
                          rows={1}
                          maxLength={maxCellLength}
                          value={sourceValue(row, column)}
                          data-cell={`${visible}-${col + 1}`}
                          onKeyDown={(event) => move(event, visible, col + 1)}
                          onChange={(event) =>
                            update(index, {
                              values: { ...row.values, [column]: event.target.value },
                            })
                          }
                        />
                      ) : (
                        sourceValue(row, column)
                      )}
                    </td>
                  ))}
                  <td
                    className="recipient-validation"
                    data-issue={
                      row.included &&
                      (issue.invalid ||
                        issue.duplicate ||
                        Boolean(issue.copies) ||
                        issue.missing.length > 0)
                    }
                  >
                    {[
                      issue.invalid && "Invalid email",
                      issue.duplicate && "Duplicate email",
                      issue.copies,
                      existing?.has(normalizedEmail(row.email)) && "Existing contact",
                      issue.missing.length > 0 && "Missing " + issue.missing.join(", "),
                    ]
                      .filter(Boolean)
                      .join(" · ") || (row.included ? "Ready" : "Excluded")}
                  </td>
                  {renderAttachments && <td>{renderAttachments(row)}</td>}
                  {editable && (
                    <td>
                      <button
                        type="button"
                        aria-label={`Remove row ${index + 1}`}
                        onClick={() => change(rows.filter((_, i) => i !== index))}
                      >
                        Remove
                      </button>
                    </td>
                  )}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {matching.length > pageSize && (
        <div className="recipient-tools">
          <button type="button" disabled={current === 0} onClick={() => setPage(current - 1)}>
            Previous rows
          </button>
          <span>
            {current * pageSize + 1}–{current * pageSize + showing.length} of {matching.length}
          </span>
          <button
            type="button"
            disabled={(current + 1) * pageSize >= matching.length}
            onClick={() => setPage(current + 1)}
          >
            Next rows
          </button>
        </div>
      )}
    </div>
  );
}
