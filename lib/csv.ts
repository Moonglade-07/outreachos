export interface CsvRow {
  lineNumber: number;
  values: Record<string, string>;
}

export interface CsvParseError {
  lineNumber: number;
  message: string;
}

export interface CsvParseResult {
  headers: string[];
  rows: CsvRow[];
  errors: CsvParseError[];
}

/**
 * Parses RFC 4180 CSV content (including quoted fields, commas, escaped quotes,
 * and quoted newlines) while tracking 1-based starting line numbers per row.
 */
export function parseCsv(content: string): CsvParseResult {
  const text = content.replace(/^\uFEFF/, "");
  if (text.trim().length === 0) {
    return { headers: [], rows: [], errors: [] };
  }

  const parsedRecords: Array<{ lineNumber: number; fields: string[] }> = [];
  const errors: CsvParseError[] = [];

  let currentFields: string[] = [];
  let currentField = "";
  let inQuotes = false;
  let currentLine = 1;
  let rowStartLine = 1;

  const pushField = () => {
    currentFields.push(currentField);
    currentField = "";
  };

  const pushRecord = () => {
    const isEmptyLine =
      currentFields.length === 1 && currentFields[0].trim() === "";
    if (!isEmptyLine) {
      parsedRecords.push({
        lineNumber: rowStartLine,
        fields: currentFields,
      });
    }
    currentFields = [];
  };

  for (let i = 0; i < text.length; i += 1) {
    const ch = text[i];

    if (inQuotes) {
      if (ch === '"') {
        if (text[i + 1] === '"') {
          currentField += '"';
          i += 1;
        } else {
          inQuotes = false;
        }
      } else {
        if (ch === "\r" && text[i + 1] === "\n") {
          currentField += "\n";
          currentLine += 1;
          i += 1;
        } else {
          if (ch === "\n" || ch === "\r") {
            currentLine += 1;
          }
          currentField += ch;
        }
      }
      continue;
    }

    if (ch === '"') {
      if (currentField.length === 0) {
        inQuotes = true;
      } else {
        currentField += ch;
      }
      continue;
    }

    if (ch === ",") {
      pushField();
      continue;
    }

    if (ch === "\r" || ch === "\n") {
      pushField();
      pushRecord();
      if (ch === "\r" && text[i + 1] === "\n") {
        i += 1;
      }
      currentLine += 1;
      rowStartLine = currentLine;
      continue;
    }

    currentField += ch;
  }

  if (inQuotes) {
    errors.push({
      lineNumber: rowStartLine,
      message: "Unclosed quoted CSV field",
    });
  }

  if (currentField.length > 0 || currentFields.length > 0) {
    pushField();
    pushRecord();
  }

  if (parsedRecords.length === 0) {
    return { headers: [], rows: [], errors };
  }

  const headers = parsedRecords[0].fields.map((h) => h.trim());
  const rows: CsvRow[] = [];

  for (let idx = 1; idx < parsedRecords.length; idx += 1) {
    const record = parsedRecords[idx];
    if (record.fields.length !== headers.length) {
      errors.push({
        lineNumber: record.lineNumber,
        message: `Expected ${headers.length} columns, found ${record.fields.length}`,
      });
    }

    const values: Record<string, string> = {};
    for (let col = 0; col < headers.length; col += 1) {
      const key = headers[col];
      if (key) {
        values[key] = (record.fields[col] ?? "").trim();
      }
    }

    rows.push({
      lineNumber: record.lineNumber,
      values,
    });
  }

  return { headers, rows, errors };
}

/**
 * Normalises a URL or hostname into a canonical lowercase domain without
 * protocol, leading `www.`, port, path, query string, or fragment.
 */
export function normaliseDomain(raw: string | null | undefined): string {
  if (!raw) {
    return "";
  }

  let value = raw.trim().toLowerCase();
  if (!value) {
    return "";
  }

  value = value.replace(/^[a-z][a-z0-9+.-]*:\/\//i, "");
  value = value.replace(/^\/\//, "");
  value = value.split("/")[0] ?? "";
  value = value.split("?")[0] ?? "";
  value = value.split("#")[0] ?? "";
  value = value.split(":")[0] ?? "";
  value = value.replace(/^www\./, "");
  value = value.replace(/\.+$/, "");

  return value.trim();
}

/**
 * Splits a "|" delimited cell into trimmed, non-empty string items.
 */
export function splitPipeList(raw: string | null | undefined): string[] {
  if (!raw) {
    return [];
  }

  return raw
    .split("|")
    .map((item) => item.trim())
    .filter((item) => item.length > 0);
}
