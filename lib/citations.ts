/**
 * Citation formatting — pure functions, no network, no AI.
 * Implements the standard rules for APA 7th, MLA 9th and Chicago 17th
 * (bibliography entry) for the three source types students cite most:
 * website, book and journal article. Dates and authors are taken as
 * typed; nothing is guessed or fetched.
 */

export type SourceType = "website" | "book" | "journal";
export type CitationStyle = "apa" | "mla" | "chicago";

export interface CitationInput {
  sourceType: SourceType;
  /** One or two authors, e.g. "Dipesh Karki" or "Karki, Dipesh and Sarita Dahal". */
  authors: string;
  year: string;
  month: string;
  day: string;
  /** Page title (website), book title, or article title. */
  title: string;
  /** Website name, publisher, or journal name — depends on source type. */
  container: string;
  /** Book only. */
  edition: string;
  /** Book only. */
  place: string;
  /** Journal only. */
  volume: string;
  /** Journal only. */
  issue: string;
  /** Journal only, e.g. "45-58". */
  pages: string;
  /** Website / journal: URL or DOI. */
  url: string;
}

export const EMPTY_CITATION: CitationInput = {
  sourceType: "website",
  authors: "",
  year: "",
  month: "",
  day: "",
  title: "",
  container: "",
  edition: "",
  place: "",
  volume: "",
  issue: "",
  pages: "",
  url: "",
};

interface Author {
  first: string;
  last: string;
}

/** Parse "First Last", "Last, First", or two authors joined by " and " / " & ". */
export function parseAuthors(raw: string): Author[] {
  const parts = raw
    .split(/\s+(?:and|&)\s+/i)
    .map((p) => p.trim())
    .filter(Boolean);
  return parts.map((p) => {
    if (p.includes(",")) {
      const [last, ...rest] = p.split(",");
      return { last: last.trim(), first: rest.join(",").trim() };
    }
    const words = p.split(/\s+/);
    if (words.length === 1) return { last: words[0], first: "" };
    return { first: words.slice(0, -1).join(" "), last: words[words.length - 1] };
  });
}

function initials(first: string): string {
  return first
    .split(/[\s-]+/)
    .filter(Boolean)
    .map((w) => `${w[0].toUpperCase()}.`)
    .join(" ");
}

const MONTHS = [
  "January", "February", "March", "April", "May", "June",
  "July", "August", "September", "October", "November", "December",
];

function monthName(m: string): string {
  const n = parseInt(m, 10);
  return n >= 1 && n <= 12 ? MONTHS[n - 1] : m;
}

function apaAuthors(authors: Author[]): string {
  if (authors.length === 0) return "";
  if (authors.length === 1) {
    const a = authors[0];
    return a.first ? `${a.last}, ${initials(a.first)}` : a.last;
  }
  if (authors.length === 2) {
    return `${apaAuthors([authors[0]])}, & ${apaAuthors([authors[1]])}`;
  }
  return `${apaAuthors([authors[0]])}, et al.`;
}

function mlaAuthors(authors: Author[]): string {
  if (authors.length === 0) return "";
  if (authors.length === 1) {
    const a = authors[0];
    return a.first ? `${a.last}, ${a.first}` : a.last;
  }
  if (authors.length === 2) {
    const [a, b] = authors;
    const first = a.first ? `${a.last}, ${a.first}` : a.last;
    const second = b.first ? `${b.first} ${b.last}` : b.last;
    return `${first}, and ${second}`;
  }
  const a = authors[0];
  return a.first ? `${a.last}, ${a.first}, et al.` : `${a.last}, et al.`;
}

function chicagoAuthors(authors: Author[]): string {
  // Same order as MLA for the bibliography entry.
  return mlaAuthors(authors);
}

/** "2020, January 5" / "(2020)"-style date fragments per style. */
function apaDate(i: CitationInput): string {
  const y = i.year.trim();
  if (!y) return "(n.d.)";
  const m = monthName(i.month.trim());
  const d = i.day.trim();
  if (m && d) return `(${y}, ${m} ${d})`;
  if (m) return `(${y}, ${m})`;
  return `(${y})`;
}

function mlaDate(i: CitationInput): string {
  const d = i.day.trim();
  const m = monthName(i.month.trim());
  const y = i.year.trim();
  const parts = [d, m, y].filter(Boolean);
  return parts.join(" ");
}

function chicagoDate(i: CitationInput): string {
  const d = i.day.trim();
  const m = monthName(i.month.trim());
  const y = i.year.trim();
  if (m && d && y) return `${m} ${d}, ${y}`;
  if (m && y) return `${m} ${y}`;
  return y;
}

function yearOrNd(i: CitationInput): string {
  return i.year.trim() || "n.d.";
}

export interface FormattedCitation {
  reference: string;
  inText: string;
}

export function formatCitation(input: CitationInput, style: CitationStyle): FormattedCitation {
  const authors = parseAuthors(input.authors);
  const title = input.title.trim();
  const container = input.container.trim();
  const url = input.url.trim();

  if (style === "apa") {
    const a = apaAuthors(authors);
    const date = apaDate(input);
    if (input.sourceType === "website") {
      const site = container ? ` ${container}.` : "";
      const link = url ? ` ${url}` : "";
      return {
        reference: `${a ? `${a} ` : ""}${date}. ${title}.${site}${link}`.replace(/\s+/g, " ").trim(),
        inText: authors.length
          ? `(${authors[0].last}, ${yearOrNd(input)})`
          : `(${title || "n.d."})`,
      };
    }
    if (input.sourceType === "book") {
      const ed = input.edition.trim() ? ` (${input.edition.trim()} ed.).` : "";
      const pub = container ? ` ${container}.` : "";
      return {
        reference: `${a ? `${a} ` : ""}${date}. ${title}.${ed}${pub}`.replace(/\s+/g, " ").trim(),
        inText: authors.length
          ? `(${authors[0].last}, ${yearOrNd(input)})`
          : `(${title || "n.d."})`,
      };
    }
    // journal
    const vol = input.volume.trim();
    const iss = input.issue.trim();
    const pg = input.pages.trim();
    const volPart = vol ? `, ${vol}${iss ? `(${iss})` : ""}` : "";
    const pgPart = pg ? `, ${pg}` : "";
    const link = url ? ` ${url}` : "";
    return {
      reference: `${a ? `${a} ` : ""}${date}. ${title}. ${container}${volPart}${pgPart}.${link}`.replace(/\s+/g, " ").trim(),
      inText: authors.length
        ? `(${authors[0].last}, ${yearOrNd(input)})`
        : `(${title || "n.d."})`,
    };
  }

  if (style === "mla") {
    const a = mlaAuthors(authors);
    const date = mlaDate(input);
    if (input.sourceType === "website") {
      const site = container ? ` ${container},` : "";
      const d = date ? ` ${date},` : "";
      const link = url ? ` ${url}.` : "";
      return {
        reference: `${a ? `${a}. ` : ""}"${title}."${site}${d}${link}`.replace(/\s+/g, " ").trim(),
        inText: authors.length ? `(${authors[0].last})` : `("${title}")`,
      };
    }
    if (input.sourceType === "book") {
      const ed = input.edition.trim() ? ` ${input.edition.trim()} ed.,` : "";
      const pub = container ? ` ${container},` : "";
      const y = input.year.trim() ? ` ${input.year.trim()}.` : "";
      return {
        reference: `${a ? `${a}. ` : ""}${title}.${ed}${pub}${y}`.replace(/\s+/g, " ").trim(),
        inText: authors.length ? `(${authors[0].last})` : `(${title})`,
      };
    }
    // journal
    const vol = input.volume.trim() ? ` vol. ${input.volume.trim()},` : "";
    const iss = input.issue.trim() ? ` no. ${input.issue.trim()},` : "";
    const y = input.year.trim() ? ` ${input.year.trim()},` : "";
    const pg = input.pages.trim() ? ` pp. ${input.pages.trim()}.` : "";
    const link = url ? ` ${url}.` : "";
    return {
      reference: `${a ? `${a}. ` : ""}"${title}." ${container},${vol}${iss}${y}${pg}${link}`.replace(/\s+/g, " ").trim(),
      inText: authors.length ? `(${authors[0].last})` : `("${title}")`,
    };
  }

  // Chicago 17th — bibliography entry.
  const a = chicagoAuthors(authors);
  const date = chicagoDate(input);
  if (input.sourceType === "website") {
    const site = container ? ` ${container}.` : "";
    const d = date ? ` ${date}.` : "";
    const link = url ? ` ${url}.` : "";
    return {
      reference: `${a ? `${a}. ` : ""}"${title}."${site}${d}${link}`.replace(/\s+/g, " ").trim(),
      inText: authors.length
        ? `(${authors[0].last} ${yearOrNd(input)})`
        : `("${title}")`,
    };
  }
  if (input.sourceType === "book") {
    const place = input.place.trim() ? `${input.place.trim()}: ` : "";
    const pub = container ? `${place}${container}, ${yearOrNd(input)}.` : `${yearOrNd(input)}.`;
    return {
      reference: `${a ? `${a}. ` : ""}${title}. ${pub}`.replace(/\s+/g, " ").trim(),
      inText: authors.length
        ? `(${authors[0].last} ${yearOrNd(input)})`
        : `(${title})`,
    };
  }
  // journal
  const vol = input.volume.trim();
  const iss = input.issue.trim();
  const pg = input.pages.trim();
  const volPart = vol ? ` ${vol}, no. ${iss || "1"}` : "";
  const y = input.year.trim() ? ` (${input.year.trim()})` : "";
  const pgPart = pg ? `: ${pg}.` : ".";
  const link = url ? ` ${url}.` : "";
  return {
    reference: `${a ? `${a}. ` : ""}"${title}." ${container}${volPart}${y}${pgPart}${link}`.replace(/\s+/g, " ").trim(),
    inText: authors.length
      ? `(${authors[0].last} ${yearOrNd(input)})`
      : `("${title}")`,
  };
}

/** Fields the user still needs to fill before the citation is complete. */
export function missingFields(input: CitationInput): string[] {
  const missing: string[] = [];
  if (!input.authors.trim()) missing.push("author");
  if (!input.title.trim()) missing.push("title");
  if (!input.container.trim()) {
    missing.push(
      input.sourceType === "website"
        ? "website name"
        : input.sourceType === "book"
          ? "publisher"
          : "journal name",
    );
  }
  if (!input.year.trim()) missing.push("year");
  if (input.sourceType === "journal" && !input.pages.trim()) missing.push("pages");
  return missing;
}
