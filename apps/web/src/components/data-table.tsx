// A captioned table built from shadcn/ui's table parts. The table sits in a labelled,
// focusable region, so keyboard users can scroll it sideways on narrow screens.
import { useId, type Key, type ReactNode } from "react";
import {
  TableBody,
  TableCaption,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";

type Column<Row> = {
  key: string;
  header: string;
  cell: (row: Row) => ReactNode;
  align?: "start" | "end";
};

type DataTableProps<Row> = {
  caption: string;
  columns: readonly Column<Row>[];
  rows: readonly Row[];
  rowKey: (row: Row) => Key;
};

const alignment = (align: Column<unknown>["align"]) =>
  align === "end" ? "text-right" : undefined;

export function DataTable<Row>({
  caption,
  columns,
  rows,
  rowKey,
}: DataTableProps<Row>) {
  const captionId = useId();

  return (
    <div
      className="w-full overflow-x-auto rounded-xl border bg-card focus-visible:ring-3 focus-visible:ring-ring/50 focus-visible:outline-none"
      role="region"
      aria-labelledby={captionId}
      tabIndex={0 /* NOSONAR: Enables keyboard scrolling. */}
    >
      {/* shadcn's <Table> adds its own scrolling wrapper, so the table element is
          written here and the region above scrolls. */}
      <table data-slot="table" className="w-full caption-top text-sm">
        <TableCaption
          id={captionId}
          className="mt-0 px-4 py-3 text-left font-semibold text-foreground"
        >
          {caption}
        </TableCaption>
        <TableHeader>
          <TableRow>
            {columns.map(({ key, header, align }) => (
              <TableHead
                key={key}
                scope="col"
                data-align={align}
                className={alignment(align)}
              >
                {header}
              </TableHead>
            ))}
          </TableRow>
        </TableHeader>
        <TableBody>
          {rows.map((row) => (
            <TableRow key={rowKey(row)}>
              {columns.map(({ key, cell, align }) => (
                <TableCell
                  key={key}
                  data-align={align}
                  className={alignment(align)}
                >
                  {cell(row)}
                </TableCell>
              ))}
            </TableRow>
          ))}
        </TableBody>
      </table>
    </div>
  );
}
