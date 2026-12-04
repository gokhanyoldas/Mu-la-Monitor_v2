// src/lib/csvExport.ts
// Client-side CSV export utility for Muğla Monitor v2.
// Uses Papa.unparse (papaparse) with UTF-8 BOM so Turkish characters
// (ğ, ü, ş, ı, ö, ç) open cleanly in Excel. Neutralizes CSV formula
// injection (=, +, -, @ prefixes) before export to prevent Excel
// formula execution attacks.

import Papa from "papaparse";

// Characters that can trigger formula execution in Excel/LibreOffice when
// they appear as the first character of a CSV cell.
const FORMULA_PREFIXES = new Set(["=", "+", "-", "@"]);

/**
 * Neutralizes CSV formula injection by prefixing any cell value that
 * starts with a formula-inducing character with a tab character (\\t).
 * Excel treats a leading tab as making the cell non-executable while
 * preserving the visible text.
 *
 * Non-string values are returned unchanged.
 */
export function sanitizeCell(value: unknown): unknown {
  if (typeof value !== "string") return value;
  if (value.length === 0) return value;
  if (FORMULA_PREFIXES.has(value[0])) {
    return `\t${value}`;
  }
  return value;
}

/**
 * Sanitizes every cell in every row of a 2D array for CSV export.
 * Header row is preserved as-is (headers are controlled by us, not user input).
 */
export function sanitizeRows<T extends unknown[]>(
  rows: T[],
  sanitizeHeader = false
): T[] {
  return rows.map((row, rowIdx) => {
    if (rowIdx === 0 && !sanitizeHeader) return row;
    return row.map((cell) => sanitizeCell(cell)) as unknown as T[number];
  }) as T[];
}

/**
 * Exports data to CSV and triggers a browser download.
 *
 * @param rows - Array of row arrays (first row is the header).
 * @param filename - Download filename without extension (`.csv` is appended).
 * @param sanitizeHeader - Whether to also sanitize header cells (default false).
 * @returns The generated CSV string (useful for testing).
 */
export function exportToCsv(
  rows: unknown[][],
  filename: string,
  sanitizeHeader = false
): string {
  const safeRows = sanitizeRows(rows, sanitizeHeader);
  const csv = Papa.unparse(safeRows);
  const bom = "\uFEFF";
  const content = bom + csv;
  const blob = new Blob([content], { type: "text/csv;charset=utf-8;" });

  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = `${filename}.csv`;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);

  return content;
}
