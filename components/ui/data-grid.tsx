"use client";

import React, { useState, useEffect, useMemo, useRef, useLayoutEffect } from "react";
import { createPortal } from "react-dom";
import {
  useReactTable,
  getCoreRowModel,
  getSortedRowModel,
  getFilteredRowModel,
  getPaginationRowModel,
  getGroupedRowModel,
  getExpandedRowModel,
  flexRender,
  ColumnDef,
  SortingState,
  ColumnFiltersState,
  ColumnSizingState,
  GroupingState,
  Column,
  RowData,
  FilterFn,
} from "@tanstack/react-table";
import { ArrowUpDown, ArrowUp, ArrowDown, ChevronRight, ChevronDown, ChevronsDownUp, ChevronsUpDown } from "lucide-react";
import { useTranslation } from "@/app/i18n/LanguageProvider";

declare module "@tanstack/react-table" {
  // eslint-disable-next-line @typescript-eslint/no-unused-vars
  interface ColumnMeta<TData extends RowData, TValue> {
    /** "checkbox" replaces the header text filter with a list of the column's distinct values. */
    filterVariant?: "checkbox";
    /** Display label for a distinct value (the value is String(cellValue)). Defaults to the value itself. */
    filterLabel?: (value: string) => string;
  }
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
const checkboxFilterFn: FilterFn<any> = (row, columnId, selected: string[]) =>
  !selected?.length || selected.includes(String(row.getValue(columnId) ?? ""));
checkboxFilterFn.autoRemove = (val: unknown) => !Array.isArray(val) || val.length === 0;

function CheckboxFilter<T>({ column, rows }: { column: Column<T, unknown>; rows: T[] }) {
  const { t } = useTranslation();
  const [open, setOpen] = useState(false);
  const [pos, setPos] = useState({ top: 0, left: 0 });
  const buttonRef = useRef<HTMLButtonElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);
  const selected = (column.getFilterValue() as string[] | undefined) ?? [];
  const labelOf = column.columnDef.meta?.filterLabel ?? ((v: string) => v);

  const options = useMemo(() => {
    const values = new Set<string>();
    for (const r of rows) values.add(String((r as Record<string, unknown>)[column.id] ?? ""));
    return [...values].filter((v) => v !== "").map((value) => ({ value, label: labelOf(value) })).sort((a, b) => a.label.localeCompare(b.label));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [rows, column.id, t]);

  useLayoutEffect(() => {
    if (!open || !buttonRef.current) return;
    const rect = buttonRef.current.getBoundingClientRect();
    setPos({ top: rect.bottom + 2, left: Math.min(rect.left, window.innerWidth - 230) });
  }, [open]);

  useEffect(() => {
    if (!open) return;
    const onDown = (e: MouseEvent) => {
      const target = e.target as Node;
      if (!menuRef.current?.contains(target) && !buttonRef.current?.contains(target)) setOpen(false);
    };
    const close = () => setOpen(false);
    document.addEventListener("mousedown", onDown);
    window.addEventListener("resize", close);
    return () => {
      document.removeEventListener("mousedown", onDown);
      window.removeEventListener("resize", close);
    };
  }, [open]);

  function toggle(value: string) {
    const next = selected.includes(value) ? selected.filter((v) => v !== value) : [...selected, value];
    column.setFilterValue(next.length ? next : undefined);
  }

  return (
    <>
      <button
        ref={buttonRef}
        type="button"
        onClick={() => setOpen((o) => !o)}
        className="h-5 w-full rounded border border-[var(--line)] bg-[var(--input-bg)] text-[var(--ink)] px-1.5 text-[11px] font-normal text-left truncate cursor-pointer"
        aria-haspopup="listbox"
        aria-expanded={open}
      >
        {selected.length === 0 ? t("grid.all") : t("grid.selected", { count: String(selected.length) })}
      </button>
      {open &&
        createPortal(
          <div
            ref={menuRef}
            className="fixed z-50 max-h-64 w-56 overflow-auto rounded-lg border border-[var(--line)] bg-[var(--surface)] text-[var(--ink)] p-1 shadow-lg text-[13px] font-normal"
            style={{ top: pos.top, left: pos.left }}
          >
            {options.map((o) => (
              <label key={o.value} className="flex items-center gap-2 rounded px-2 py-1 cursor-pointer hover:bg-[var(--row-hover)]">
                <input type="checkbox" checked={selected.includes(o.value)} onChange={() => toggle(o.value)} />
                <span className="truncate">{o.label}</span>
              </label>
            ))}
            {selected.length > 0 && (
              <button
                type="button"
                onClick={() => column.setFilterValue(undefined)}
                className="mt-1 w-full rounded border-t border-[var(--line)] px-2 py-1 text-left text-xs text-[var(--text-muted)] hover:text-[var(--ink)] cursor-pointer"
              >
                {t("grid.clear")}
              </button>
            )}
          </div>,
          document.body
        )}
    </>
  );
}

type FooterSummaryFn<T> = (rows: T[]) => React.ReactNode;

interface CoralDataGridProps<T> {
  data: T[];
  columns: ColumnDef<T, unknown>[];
  loading?: boolean;
  height?: number;
  defaultPageSize?: number;
  defaultSorting?: SortingState;
  footerSummary?: FooterSummaryFn<T>;
  /** localStorage key suffix for saved column widths. Defaults to a key built from the column ids. */
  storageKey?: string;
  /** Column ids to group rows by, outermost first. Groups start collapsed. Empty means a flat list. */
  grouping?: string[];
  /** Set false to show every row in one scrolling list, with no page controls. Defaults to true. */
  paginate?: boolean;
}

export function CoralDataGrid<T extends Record<string, unknown>>({
  data,
  columns,
  loading = false,
  height = 600,
  defaultPageSize = 50,
  defaultSorting = [],
  footerSummary,
  storageKey,
  grouping: groupingProp,
  paginate = true,
}: CoralDataGridProps<T>) {
  const { t } = useTranslation();
  // Keep the same array between renders while the contents are unchanged. A fresh [] every render makes
  // the table think grouping changed, reset its page index, set state and render again without end.
  const groupingKey = (groupingProp ?? []).join("|");
  const grouping = useMemo<GroupingState>(() => (groupingKey ? groupingKey.split("|") : []), [groupingKey]);
  const [sorting, setSorting] = useState<SortingState>(defaultSorting);
  const [globalFilter, setGlobalFilter] = useState("");
  const [columnFilters, setColumnFilters] = useState<ColumnFiltersState>([]);

  const [columnSizing, setColumnSizing] = useState<ColumnSizingState>({});
  const [sizingLoaded, setSizingLoaded] = useState(false);

  const sizingKey =
    "coral-grid-widths:" +
    (storageKey ??
      columns
        .map((c) => c.id ?? (c as { accessorKey?: string }).accessorKey ?? "")
        .join("|"));

  // Load saved widths after mount (avoids SSR hydration mismatch)
  useEffect(() => {
    try {
      const raw = localStorage.getItem(sizingKey);
      const saved: ColumnSizingState = raw ? JSON.parse(raw) : {};
      for (const c of columns) {
        const id = c.id ?? (c as { accessorKey?: string }).accessorKey;
        if (id && c.enableResizing === false) delete saved[id];
      }
      setColumnSizing(saved);
    } catch {
      setColumnSizing({});
    }
    setSizingLoaded(true);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sizingKey]);

  // Persist widths on change
  useEffect(() => {
    if (!sizingLoaded) return;
    try {
      if (Object.keys(columnSizing).length) {
        localStorage.setItem(sizingKey, JSON.stringify(columnSizing));
      } else {
        localStorage.removeItem(sizingKey);
      }
    } catch {
      // storage unavailable or full; ignore
    }
  }, [columnSizing, sizingKey, sizingLoaded]);

  const gridColumns = useMemo(
    () =>
      columns.map((c) =>
        c.meta?.filterVariant === "checkbox" ? ({ ...c, filterFn: checkboxFilterFn } as ColumnDef<T, unknown>) : c
      ),
    [columns]
  );

  // With fixed-width columns, the last column takes the spare room so the fixed ones keep their exact width.
  const hasFixedColumns = columns.some((c) => c.enableResizing === false);
  const table = useReactTable({
    data,
    columns: gridColumns,
    state: { sorting, globalFilter, columnFilters, columnSizing, grouping },
    onColumnSizingChange: setColumnSizing,
    columnResizeMode: "onChange",
    enableColumnResizing: true,
    onSortingChange: setSorting,
    onGlobalFilterChange: setGlobalFilter,
    onColumnFiltersChange: setColumnFilters,
    getCoreRowModel: getCoreRowModel(),
    getSortedRowModel: getSortedRowModel(),
    getFilteredRowModel: getFilteredRowModel(),
    ...(paginate ? { getPaginationRowModel: getPaginationRowModel() } : {}),
    getGroupedRowModel: getGroupedRowModel(),
    getExpandedRowModel: getExpandedRowModel(),
    autoResetExpanded: false,
    initialState: {
      pagination: { pageSize: defaultPageSize },
    },
  });

  const lastColumnId = table.getVisibleLeafColumns().at(-1)?.id;
  const filteredRows = table.getFilteredRowModel().rows.map((r) => r.original);

  return (
    <div className="rounded-lg border border-[var(--line)] bg-[var(--surface)] text-[var(--ink)] flex flex-col" style={{ height }}>
      {/* Search */}
      <div className="p-2 border-b border-[var(--line)] flex items-center gap-2">
        <input
          type="text"
          value={globalFilter}
          onChange={(e) => setGlobalFilter(e.target.value)}
          placeholder={t("grid.search")}
          className="h-8 w-full max-w-sm rounded-lg border border-input bg-transparent px-2.5 text-sm outline-none focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50"
        />
        {grouping.length > 0 && (
          <button
            onClick={() => table.toggleAllRowsExpanded(!table.getIsAllRowsExpanded())}
            className="ml-auto inline-flex h-8 items-center gap-1.5 rounded-lg border border-input bg-transparent px-2.5 text-sm cursor-pointer hover:bg-[var(--row-hover)]"
          >
            {table.getIsAllRowsExpanded() ? <ChevronsDownUp size={14} /> : <ChevronsUpDown size={14} />}
            {table.getIsAllRowsExpanded() ? t("grid.collapseAll") : t("grid.expandAll")}
          </button>
        )}
      </div>

      {/* Table */}
      <div className="flex-1 overflow-auto">
        {loading ? (
          <p className="p-8 text-center text-sm text-[var(--text-muted)]">{t("grid.loading")}</p>
        ) : (
          <table
            className="text-[13px] border-collapse"
            style={{ width: table.getTotalSize(), minWidth: "100%", tableLayout: "fixed" }}
          >
            <thead className="sticky top-0 bg-[var(--table-head)] z-10">
              {table.getHeaderGroups().map((headerGroup) => (
                <tr key={headerGroup.id}>
                  {headerGroup.headers.map((header) => (
                    <th
                      key={header.id}
                      className="px-3 py-1 text-left font-semibold text-sm border-b border-r border-[var(--line)] whitespace-nowrap select-none relative"
                      style={{ width: hasFixedColumns && header.column.id === lastColumnId ? undefined : header.getSize() }}
                    >
                      {header.isPlaceholder ? null : (
                        <div className="flex flex-col gap-1">
                          {header.column.getCanSort() ? (
                            <button
                              className="inline-flex items-center gap-1 bg-transparent border-none cursor-pointer hover:text-[#3D4F9B]"
                              onClick={header.column.getToggleSortingHandler()}
                            >
                              {flexRender(header.column.columnDef.header, header.getContext())}
                              {header.column.getIsSorted() === "asc" ? (
                                <ArrowUp size={12} />
                              ) : header.column.getIsSorted() === "desc" ? (
                                <ArrowDown size={12} />
                              ) : (
                                <ArrowUpDown size={12} className="opacity-30" />
                              )}
                            </button>
                          ) : (
                            <span className="inline-flex items-center gap-1">
                              {flexRender(header.column.columnDef.header, header.getContext())}
                            </span>
                          )}
                          {header.column.getCanFilter() && header.column.columnDef.meta?.filterVariant === "checkbox" && (
                            <CheckboxFilter column={header.column} rows={data} />
                          )}
                          {header.column.getCanFilter() && header.column.columnDef.meta?.filterVariant !== "checkbox" && (
                            <input
                              type="text"
                              value={(header.column.getFilterValue() as string) ?? ""}
                              onChange={(e) => header.column.setFilterValue(e.target.value)}
                              placeholder={t("grid.filter")}
                              className="h-5 w-full rounded border border-[var(--line)] bg-[var(--input-bg)] text-[var(--ink)] px-1.5 text-[11px] font-normal outline-none focus:border-[#3D4F9B]"
                            />
                          )}
                        </div>
                      )}
                      {header.column.getCanResize() && (
                        <div
                          role="separator"
                          aria-orientation="vertical"
                          aria-label={t("grid.resizeColumn")}
                          onMouseDown={header.getResizeHandler()}
                          onTouchStart={header.getResizeHandler()}
                          onDoubleClick={() => header.column.resetSize()}
                          className={`absolute top-0 right-0 h-full w-1.5 cursor-col-resize select-none touch-none hover:bg-[#3D4F9B]/40 ${
                            header.column.getIsResizing() ? "bg-[#3D4F9B]" : ""
                          }`}
                        />
                      )}
                    </th>
                  ))}
                </tr>
              ))}
            </thead>
            <tbody>
              {table.getRowModel().rows.map((row) => (
                <tr key={row.id} className="border-b border-[var(--line)] hover:bg-[var(--row-hover)]">
                  {row.getVisibleCells().map((cell) => (
                    <td
                      key={cell.id}
                      className={`px-3 py-1.5 border-r border-[var(--line)] align-middle overflow-hidden text-ellipsis ${row.getIsGrouped() ? "font-semibold bg-[var(--table-head)]" : ""}`}
                      style={{ width: hasFixedColumns && cell.column.id === lastColumnId ? undefined : cell.column.getSize() }}
                    >
                      {cell.getIsGrouped() ? (
                        <button
                          className="inline-flex items-center gap-1 bg-transparent border-none cursor-pointer"
                          style={{ paddingLeft: row.depth * 16 }}
                          onClick={row.getToggleExpandedHandler()}
                          aria-expanded={row.getIsExpanded()}
                        >
                          {row.getIsExpanded() ? <ChevronDown size={14} /> : <ChevronRight size={14} />}
                          {String(row.getValue(cell.column.id))}
                        </button>
                      ) : cell.getIsAggregated() ? (
                        flexRender(cell.column.columnDef.aggregatedCell ?? null, cell.getContext())
                      ) : cell.getIsPlaceholder() ? null : (
                        flexRender(cell.column.columnDef.cell, cell.getContext())
                      )}
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>

      {/* Footer: summary + pagination */}
      <div className="flex items-center justify-between px-3 py-2 border-t border-[var(--line)] bg-[var(--table-head)] text-xs shrink-0">
        <div className="flex items-center gap-5">
          {footerSummary && footerSummary(filteredRows)}
        </div>
        <div className="flex items-center gap-3">
          <span className="text-[var(--text-muted)]">
            {table.getFilteredRowModel().rows.length} {t("grid.rows")}
          </span>
          {paginate && <><select
            value={table.getState().pagination.pageSize}
            onChange={(e) => table.setPageSize(Number(e.target.value))}
            className="h-7 rounded border border-input bg-transparent px-2 text-xs outline-none"
          >
            {[10, 25, 50, 100].map((size) => (
              <option key={size} value={size}>{size} {t("grid.perPage")}</option>
            ))}
          </select>
          <div className="flex gap-1">
            <button aria-label={t("grid.previousPage")} onClick={() => table.previousPage()} disabled={!table.getCanPreviousPage()} className="px-2 py-1 rounded border border-input bg-transparent disabled:opacity-30 cursor-pointer">←</button>
            <span className="px-2 py-1 text-[var(--text-muted)]">
              {table.getState().pagination.pageIndex + 1} / {table.getPageCount()}
            </span>
            <button aria-label={t("grid.nextPage")} onClick={() => table.nextPage()} disabled={!table.getCanNextPage()} className="px-2 py-1 rounded border border-input bg-transparent disabled:opacity-30 cursor-pointer">→</button>
          </div></>}
        </div>
      </div>
    </div>
  );
}

export type { ColumnDef };
