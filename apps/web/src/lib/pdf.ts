import PDFDocument, { registerStdFonts } from "pdfkit";
import helvetica from "pdfkit/standard-fonts/Helvetica";
import helveticaBold from "pdfkit/standard-fonts/HelveticaBold";

import { formatPaise, type MatchingResult } from "@ipo/engine";
import type { GroupMeta } from "./group-meta";
import { transferKey, transferLine } from "./messages";

// Register the fonts ourselves: pdfkit otherwise loads them from its package folder at run time, which is not
// shipped to the serverless function (that was the HTTP 500 on Vercel).
registerStdFonts(helvetica, helveticaBold);

export interface PdfData {
  ipoName: string;
  abbr: string;
  issueSizeCr: number | null;
  pricePaise: number;
  lotSize: number;
  splitsPerApp: number;
  version: number;
  lockedAt: number | null;
  result: MatchingResult;
  names: Record<string, string>;
  panLabels: Record<string, string>;
  meta: GroupMeta[];
  paidKeys: Set<string>;
}

/** The built-in PDF fonts have no rupee sign, so amounts are written "Rs. 1,234.00" in the file. */
const money = (paise: number) => formatPaise(paise).replace("₹", "Rs. ");
const MARGIN = 40;

/** One PDF per locked IPO: details, who holds which lot, contributions and the payment list with paid status. */
export function buildPdf(d: PdfData): Promise<Buffer> {
  const doc = new PDFDocument({ size: "A4", margin: MARGIN, info: { Title: `${d.ipoName} - final arrangement`, Author: "IPO Split Matching" } });
  const chunks: Buffer[] = [];
  doc.on("data", (c: Buffer) => chunks.push(c));
  const done = new Promise<Buffer>((resolve) => doc.on("end", () => resolve(Buffer.concat(chunks))));

  const n = (id: string) => d.names[id] ?? id;
  const width = doc.page.width - MARGIN * 2;
  const room = (h: number) => {
    if (doc.y + h > doc.page.height - MARGIN - 20) doc.addPage();
  };
  const heading = (t: string) => {
    room(50);
    doc.moveDown(0.8).font("Helvetica-Bold").fontSize(13).fillColor("#1b2330").text(t).moveDown(0.3);
    doc.font("Helvetica").fontSize(10);
  };
  const row = (cols: { t: string; w: number; align?: "left" | "right"; bold?: boolean }[]) => {
    room(18);
    const y = doc.y;
    let x = MARGIN;
    let h = 0;
    for (const c of cols) {
      doc.font(c.bold ? "Helvetica-Bold" : "Helvetica").fontSize(10).text(c.t, x, y, { width: c.w - 6, align: c.align ?? "left" });
      h = Math.max(h, doc.y - y);
      x += c.w;
    }
    doc.x = MARGIN;
    doc.y = y + h + 3;
  };

  const t = d.result.totals;
  const lot = d.pricePaise * d.lotSize;
  doc.font("Helvetica-Bold").fontSize(20).fillColor("#1b2330").text(`${d.ipoName} (${d.abbr})`);
  doc.font("Helvetica").fontSize(10).fillColor("#555");
  doc
    .text(
      `${d.issueSizeCr !== null ? `Issue size ${d.issueSizeCr.toLocaleString("en-IN", { minimumFractionDigits: 2 })} Cr  |  ` : ""}Price ${money(d.pricePaise)}  |  Lot ${d.lotSize} shares = ${money(lot)}  |  ${d.splitsPerApp} splits of ${money(Math.floor(lot / d.splitsPerApp))}`,
    )
    .text(`Final arrangement v${d.version}${d.lockedAt ? `, locked ${new Date(d.lockedAt).toISOString().slice(0, 10)}` : ""}`)
    .text(`${t.activeApps} lots in ${d.result.groups.length} groups  |  ${t.allocatedSplits} of ${t.requestedSplits} splits assigned${t.waitlistedSplits ? `  |  ${t.waitlistedSplits} waitlisted` : ""}`);
  doc.fillColor("#1b2330");

  heading("Who gets how many splits");
  const w = [width - 330, 80, 80, 80, 90];
  row([{ t: "Investor", w: w[0], bold: true }, { t: "Requested", w: w[1], align: "right", bold: true }, { t: "Assigned", w: w[2], align: "right", bold: true }, { t: "Waitlisted", w: w[3], align: "right", bold: true }, { t: "Contribution", w: w[4], align: "right", bold: true }]);
  for (const r of d.result.allocation) {
    const c = d.result.contributions.find((x) => x.personId === r.personId);
    row([{ t: n(r.personId), w: w[0] }, { t: String(r.requested), w: w[1], align: "right" }, { t: String(r.allocated), w: w[2], align: "right" }, { t: r.waitlisted ? String(r.waitlisted) : "", w: w[3], align: "right" }, { t: money(c?.amountPaise ?? 0), w: w[4], align: "right" }]);
  }

  heading("Groups and lots");
  d.result.groups.forEach((g, gi) => {
    const m = d.meta[gi];
    room(60);
    doc.font("Helvetica-Bold").fontSize(11).text(m ? `Group ${m.number} - ${m.code}` : g.id);
    doc.font("Helvetica").fontSize(10).fillColor("#555").text(`Leader: ${n(g.leaderId)}  |  ${g.apps.length} lots`).fillColor("#1b2330");
    g.apps.forEach((a, i) => {
      room(16);
      doc.text(`Lot ${i + 1} - ${d.panLabels[a.panId] ?? a.panId}: ${a.slots.map(n).join(", ")}`, { indent: 10 });
    });
    doc.moveDown(0.5);
  });

  heading("Payments to settle");
  const transfers = d.result.settlement.transfers;
  if (transfers.length === 0) {
    doc.text("No payments needed: everyone is square.");
  } else {
    const investors = new Set(d.result.contributions.filter((c) => c.splits > 0).map((c) => c.personId));
    const pw = [28, width - 28 - 90 - 70, 90, 70];
    row([{ t: "#", w: pw[0], bold: true }, { t: "Payment", w: pw[1], bold: true }, { t: "Amount", w: pw[2], align: "right", bold: true }, { t: "Status", w: pw[3], bold: true }]);
    let paid = 0;
    let total = 0;
    transfers.forEach((x, i) => {
      const isPaid = d.paidKeys.has(transferKey(x));
      total += x.amountPaise;
      if (isPaid) paid += x.amountPaise;
      row([{ t: String(i + 1), w: pw[0] }, { t: transferLine(x, n, investors).replaceAll("₹", "Rs. "), w: pw[1] }, { t: money(x.amountPaise), w: pw[2], align: "right" }, { t: isPaid ? "Paid" : "Pending", w: pw[3] }]);
    });
    doc.moveDown(0.4).font("Helvetica-Bold").text(`Paid ${money(paid)} of ${money(total)}`).font("Helvetica");
  }

  if (d.result.notes.length > 0) {
    heading("Notes");
    for (const note of d.result.notes) doc.text(`- ${note}`);
  }
  doc.moveDown(1).fontSize(8).fillColor("#888").text(`Generated ${new Date().toISOString().slice(0, 10)}. Amounts in rupees.`);
  doc.end();
  return done;
}
