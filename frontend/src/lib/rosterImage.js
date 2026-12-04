import { monthLabel } from "./format";
import { SHIFTS, dayAt, eventDates, eventDays, eventIdOf, eventName, eventOnly, isEvent, monthDates, offDates, parseDay, peopleAt, shiftHours, shiftOf, shortNames } from "./roster";

/**
 * The roster as a picture of a table, for WhatsApp: a text message there can't hold one. Drawn on a
 * canvas in the app's own colours, at a size that is still easy to read after WhatsApp shrinks it.
 */

const C = {
  brown: "#654321", gold: "#f5bf03", goldSoft: "#fff4cc", goldLine: "#e3cd86", cream: "#efe6dd", line: "#ddd2c4", ink: "#1a1a1a",
  charcoal: "#403b37", muted: "#7a716a", bad: "#c62828", ok: "#2e7d32", okSoft: "#e8f5e9", grey: "#f4f1ed", white: "#ffffff",
};
const SANS = 'Inter, "Segoe UI", Roboto, Helvetica, Arial, sans-serif';
const SERIF = 'Lora, Georgia, "Times New Roman", serif';

const PAD = 28;
const BAND = 124; // the brown band with the name and the month
const LEGEND = 64;
const HEAD = 60;
const ROW = 54;
const FOOT = 60;
const DATE_W = 142;

/* ---------- what goes in the table ---------- */

// one person's date in the kiosk's table: what they do here, and a small line with the rest. Someone
// covering from another kiosk shows only the dates they work here, so those stand out.
function kioskCell(v, p, d, kiosk, kiosks, events) {
  const at = dayAt(v, kiosk.id);
  if (p.kiosk_id !== kiosk.id && !at.here) return { kind: "none" };
  if (d < p.from || d > p.to) return { kind: "out" };
  if (at.blank) return { kind: "blank" };
  if (at.off) return { kind: "O", text: "Off" };
  const name = (id) => (kiosks.find((k) => k.id === id) || { name: "another kiosk" }).name;
  if (!at.here && !at.away.length) return { kind: "V", text: eventName(at.eventId, events) };
  if (!at.here) return { kind: "away", text: at.away.map((x) => name(x.kiosk)).join(", ") + (at.event ? ", event" : ""), small: true };
  if (at.event) return { kind: at.here, text: shiftOf(at.here).label, sub: at.eventId ? "and " + eventName(at.eventId, events) : "and an event" };
  const rest = at.away[0];
  return { kind: at.here, text: shiftOf(at.here).label, sub: rest ? `${shiftOf(rest.shift).label}: ${name(rest.kiosk)}` : "" };
}

export function kioskPicture({ kiosk, kiosks, month, people, valueOf, events }) {
  const names = shortNames(people);
  return {
    title: kiosk.name,
    legend: SHIFTS.map((s) => ({ kind: s.key, text: `${s.label}  ${shiftHours(kiosk, s.key)}` })),
    cols: people.map((p, i) => ({ label: names[i], width: 1 })),
    rows: monthDates(month).map(({ d, wd, dow }) => ({ d, wd, sunday: dow === 0, cells: people.map((p) => kioskCell(valueOf(p, d), p, d, kiosk, kiosks, events)) })),
    month,
  };
}

/** One event: its dates down, the people at it across. */
export function eventPicture({ event: x, kiosks, month, people, valueOf }) {
  const here = peopleAt(x, people, monthDates(month), month, valueOf);
  const names = shortNames(here);
  const kioskOf = (id) => kiosks.find((k) => k.id === id);
  return {
    title: x.name,
    legend: [{ text: [x.place, eventDays(x), x.time].filter(Boolean).join("   ·   ") }],
    cols: here.length ? here.map((p, i) => ({ label: names[i], width: 1 })) : [{ label: "Nobody yet", width: 1 }],
    rows: eventDates(x, month, monthDates(month)).map(({ d, wd, dow }) => ({
      d, wd, sunday: dow === 0,
      cells: here.length
        ? here.map((p) => {
            const v = valueOf(p, d);
            if (d < p.from || d > p.to) return { kind: "out" };
            if (eventIdOf(v) !== x.id) return { kind: "blank" };
            const a = parseDay(v).parts[0];
            return a ? { kind: "V", text: "Here", sub: `and ${shiftOf(a.shift).label}${kioskOf(a.kiosk) ? " at " + kioskOf(a.kiosk).name : ""}` } : { kind: "V", text: "Here" };
          })
        : [{ kind: "blank" }],
    })),
    month,
  };
}

export function personPicture({ person, kiosks, month, valueOf, events: list }) {
  const only = eventOnly(person);
  const dates = monthDates(month).filter(({ d }) => d >= person.from && d <= person.to && (!only || isEvent(valueOf(person, d))));
  const { offs, events } = offDates(person, dates, valueOf);
  const kioskOf = (id) => kiosks.find((k) => k.id === id);
  const eventOf = (id) => (list || []).find((x) => x.id === id);
  if (only)
    return {
      title: person.name,
      legend: [{ text: events.length ? `Event: ${events.join(", ")}` : "No events yet" }],
      cols: [{ label: "Event", width: 1.1 }, { label: "Place", width: 1.1 }, { label: "Time", width: 0.9 }],
      rows: dates.map(({ d, wd, dow }) => {
        const x = eventOf(eventIdOf(valueOf(person, d)));
        return { d, wd, sunday: dow === 0, cells: [{ kind: "V", text: x ? x.name : "Event" }, { kind: "plain", text: x ? x.place : "" }, { kind: "plain", text: x ? x.time : "" }] };
      }),
      month,
    };
  return {
    title: person.name,
    legend: [{ text: [person.offs === null ? "" : offs.length ? `Off: ${offs.join(", ")}` : "No offs", events.length ? `Event: ${events.join(", ")}` : ""].filter(Boolean).join("     ") || " " }],
    cols: [{ label: "Shift", width: 0.8 }, { label: "Time", width: 1.25 }, { label: "Kiosk", width: 1 }],
    rows: dates.map(({ d, wd, dow }) => {
      const day = parseDay(valueOf(person, d));
      const row = { d, wd, sunday: dow === 0 };
      if (!day) return { ...row, cells: [{ kind: "blank" }, { kind: "blank" }, { kind: "blank" }] };
      if (day.off) return { ...row, cells: [{ kind: "O", text: "Off", span: 3 }] };
      const x = eventOf(day.eventId);
      if (day.event && !day.parts.length) return { ...row, cells: [{ kind: "V", text: x ? [x.name, x.place, x.time].filter(Boolean).join(" · ") : "Event", span: 3 }] };
      const [a, b] = day.parts;
      if (day.event)
        return {
          ...row,
          cells: [
            { kind: a.shift, text: shiftOf(a.shift).label, sub: x ? x.name : "Event", even: true },
            { kind: "plain", text: shiftHours(kioskOf(a.kiosk), a.shift), sub: x ? x.time : "" },
            { kind: "plain", text: (kioskOf(a.kiosk) || { name: "" }).name, sub: x ? x.place : "Event", even: true },
          ],
        };
      const two = (f) => ({ text: f(a), sub: b ? f(b) : "" });
      return {
        ...row,
        cells: [
          { kind: b ? "F" : a.shift, ...two((x) => shiftOf(x.shift).label), even: !!b },
          { kind: "plain", ...two((x) => shiftHours(kioskOf(x.kiosk), x.shift)), even: !!b },
          { kind: "plain", ...two((x) => (kioskOf(x.kiosk) || { name: "" }).name), even: !!b },
        ],
      };
    }),
    month,
  };
}

/* ---------- drawing it ---------- */

// the biggest size up to `size` at which the text fits, then cut short with "…"
function fit(ctx, text, max, size, weight, face = SANS, min = 15) {
  let s = size;
  for (; s > min; s--) {
    ctx.font = `${weight} ${s}px ${face}`;
    if (ctx.measureText(text).width <= max) return text;
  }
  ctx.font = `${weight} ${min}px ${face}`;
  if (ctx.measureText(text).width <= max) return text;
  let cut = text;
  while (cut.length > 1 && ctx.measureText(cut + "…").width > max) cut = cut.slice(0, -1);
  return cut.trimEnd() + "…";
}

// a shift's look, the same as on the screen: half shifts are half filled
function paint(ctx, kind, x, y, w, h) {
  const box = (fill, stroke, dash) => {
    ctx.beginPath();
    if (ctx.roundRect) ctx.roundRect(x, y, w, h, 8);
    else ctx.rect(x, y, w, h);
    ctx.fillStyle = fill;
    ctx.fill();
    if (stroke) {
      ctx.setLineDash(dash || []);
      ctx.lineWidth = 1.5;
      ctx.strokeStyle = stroke;
      ctx.stroke();
      ctx.setLineDash([]);
    }
  };
  if (kind === "F") box(C.goldSoft, C.goldLine);
  else if (kind === "O") box(C.okSoft, "#b9dcbb");
  else if (kind === "V") box(C.cream, C.brown);
  else if (kind === "away") box(C.grey, C.line);
  else if (kind === "M" || kind === "E") {
    const g = ctx.createLinearGradient(0, y, 0, y + h);
    const [top, bottom] = kind === "M" ? [C.goldSoft, C.white] : [C.white, C.goldSoft];
    g.addColorStop(0, top);
    g.addColorStop(0.5, top);
    g.addColorStop(0.5, bottom);
    g.addColorStop(1, bottom);
    box(g, "#d9a800", [6, 4]);
  } else if (kind === "out") box("#f7f3ee");
}

const INK = { V: "#4e3319", F: "#4e3319", M: "#4e3319", E: "#4e3319", O: C.ok, away: C.muted, plain: C.charcoal };

/** The picture as a canvas. `foot` is a line at the bottom: the company, and when it was last saved. */
export function drawRoster(pic, foot) {
  const n = pic.cols.length;
  // up to five people fit a phone's width; more make the picture wider, not the columns narrower
  const width = Math.max(1080, PAD * 2 + DATE_W + n * 176);
  const top = BAND + LEGEND + HEAD;
  const height = top + pic.rows.length * ROW + FOOT;
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext("2d");
  ctx.textBaseline = "middle";
  ctx.fillStyle = C.white;
  ctx.fillRect(0, 0, width, height);

  // the band: whose roster, which month
  ctx.fillStyle = C.brown;
  ctx.fillRect(0, 0, width, BAND);
  ctx.fillStyle = C.gold;
  ctx.fillRect(0, BAND - 6, width, 6);
  const month = monthLabel(pic.month);
  ctx.textAlign = "right";
  ctx.fillStyle = C.gold;
  ctx.font = `700 36px ${SERIF}`;
  const monthW = ctx.measureText(month).width;
  ctx.fillText(month, width - PAD, BAND / 2 - 2);
  // "Kondhwa Roster": the name in bold, the word lighter after it
  ctx.textAlign = "left";
  const word = "Roster";
  const space = width - PAD * 3 - monthW;
  ctx.font = `500 44px ${SERIF}`;
  const wordW = ctx.measureText(word).width + 16;
  ctx.fillStyle = C.white;
  const name = fit(ctx, pic.title, space - wordW, 50, 700, SERIF, 26);
  ctx.fillText(name, PAD, BAND / 2 - 2);
  const nameW = ctx.measureText(name).width;
  ctx.fillStyle = "#f3e2b3";
  ctx.font = `500 44px ${SERIF}`;
  ctx.fillText(word, PAD + nameW + 16, BAND / 2 - 2);

  // the shifts' timings, or a person's offs
  ctx.fillStyle = "#faf7f2";
  ctx.fillRect(0, BAND, width, LEGEND);
  const y0 = BAND + LEGEND / 2;
  if (pic.legend.length === 1) {
    ctx.fillStyle = C.charcoal;
    ctx.fillText(fit(ctx, pic.legend[0].text, width - PAD * 2, 24, 600), PAD, y0 + 1);
  } else {
    // all at one size, spread evenly from edge to edge
    const swatch = 44;
    let size = 24;
    let widths;
    do {
      ctx.font = `600 ${--size}px ${SANS}`;
      widths = pic.legend.map((l) => swatch + ctx.measureText(l.text).width);
    } while (size > 15 && widths.reduce((a, w) => a + w, 0) + 28 * (widths.length - 1) > width - PAD * 2);
    const gap = Math.min(70, (width - PAD * 2 - widths.reduce((a, w) => a + w, 0)) / (widths.length - 1));
    let lx = PAD;
    pic.legend.forEach((l, i) => {
      paint(ctx, l.kind, lx, y0 - 13, 34, 26);
      ctx.fillStyle = C.charcoal;
      ctx.fillText(l.text, lx + swatch, y0 + 1);
      lx += widths[i] + gap;
    });
  }

  // column heads
  ctx.fillStyle = C.cream;
  ctx.fillRect(0, BAND + LEGEND, width, HEAD);
  ctx.fillStyle = C.brown;
  ctx.fillRect(0, top - 3, width, 3);
  const unit = (width - PAD * 2 - DATE_W) / pic.cols.reduce((a, c) => a + c.width, 0);
  let x = PAD + DATE_W;
  const cols = pic.cols.map((c) => {
    const col = { x, w: c.width * unit };
    x += col.w;
    ctx.textAlign = "center";
    ctx.fillStyle = C.brown;
    ctx.fillText(fit(ctx, c.label, col.w - 12, 29, 700), col.x + col.w / 2, BAND + LEGEND + HEAD / 2);
    return col;
  });
  ctx.textAlign = "left";
  ctx.fillStyle = C.muted;
  ctx.font = `600 23px ${SANS}`;
  ctx.fillText("Date", PAD, BAND + LEGEND + HEAD / 2);

  // a row a date
  pic.rows.forEach((r, i) => {
    const y = top + i * ROW;
    const mid = y + ROW / 2;
    ctx.fillStyle = r.sunday ? "#fdf3f2" : i % 2 ? "#fcfaf7" : C.white;
    ctx.fillRect(0, y, width, ROW);
    ctx.fillStyle = C.line;
    ctx.fillRect(0, y + ROW - 1, width, 1);
    ctx.textAlign = "right";
    ctx.fillStyle = r.sunday ? C.bad : C.ink;
    ctx.font = `700 28px ${SANS}`;
    ctx.fillText(String(r.d), PAD + 36, mid + 1);
    ctx.textAlign = "left";
    ctx.fillStyle = r.sunday ? C.bad : C.muted;
    ctx.font = `500 24px ${SANS}`;
    ctx.fillText(r.wd, PAD + 52, mid + 1);

    ctx.textAlign = "center";
    r.cells.forEach((c, k) => {
      const last = c.span ? cols[k + c.span - 1] : cols[k];
      const col = { x: cols[k].x, w: last.x + last.w - cols[k].x };
      paint(ctx, c.kind, col.x + 4, y + 4, col.w - 8, ROW - 9);
      if (!c.text) {
        if (c.kind === "blank") {
          ctx.fillStyle = "#c9bfb3";
          ctx.font = `500 24px ${SANS}`;
          ctx.fillText("–", col.x + col.w / 2, mid);
        }
        return;
      }
      const cx = col.x + col.w / 2;
      const max = col.w - 22;
      ctx.fillStyle = INK[c.kind] || C.ink;
      const weight = c.kind === "plain" || c.kind === "away" ? 500 : 700;
      if (c.sub) {
        // two lines: of the same weight for a person's split day, main and small for a kiosk's
        ctx.fillText(fit(ctx, c.text, max, c.even ? 19 : 22, weight), cx, mid - 11);
        if (!c.even) ctx.fillStyle = C.charcoal;
        ctx.fillText(fit(ctx, c.sub, max, c.even ? 19 : 17, c.even ? weight : 500, SANS, 12), cx, mid + 9);
      } else ctx.fillText(fit(ctx, c.text, max, c.small ? 20 : 26, weight), cx, mid);
    });
  });

  // the foot
  const fy = top + pic.rows.length * ROW + FOOT / 2;
  ctx.fillStyle = C.muted;
  ctx.textAlign = "left";
  ctx.font = `600 21px ${SANS}`;
  ctx.fillText(foot.left || "", PAD, fy);
  ctx.textAlign = "right";
  ctx.font = `500 21px ${SANS}`;
  ctx.fillText(foot.right || "", width - PAD, fy);
  return canvas;
}

/** { file, url } of the picture as a PNG. The caller lets go of `url` when done with it. */
export async function rosterPicture(pic, foot, name) {
  try {
    // the app's own faces if they have loaded; the phone's otherwise
    await Promise.race([
      Promise.all([document.fonts.load(`700 36px Lora`), document.fonts.load(`500 36px Lora`), document.fonts.load(`500 24px Inter`), document.fonts.load(`600 24px Inter`), document.fonts.load(`700 24px Inter`)]),
      new Promise((r) => setTimeout(r, 1500)),
    ]);
  } catch {
    /* an older browser: drawn in the phone's own faces */
  }
  const canvas = drawRoster(pic, foot);
  const blob = await new Promise((done, fail) => canvas.toBlob((b) => (b ? done(b) : fail(new Error("no picture"))), "image/png"));
  const file = new File([blob], name.replace(/[^\p{L}\p{N}-]+/gu, "-").replace(/^-+|-+$/g, "") + ".png", { type: "image/png" });
  return { file, url: URL.createObjectURL(blob), width: canvas.width, height: canvas.height };
}

// the phone can hand a picture straight to WhatsApp
export const canSharePicture = (file) => {
  try {
    return !!navigator.canShare && navigator.canShare({ files: [file] });
  } catch {
    return false;
  }
};

export async function copyPicture(file) {
  try {
    await navigator.clipboard.write([new ClipboardItem({ "image/png": file })]);
    return true;
  } catch {
    return false;
  }
}

export function savePicture(pic) {
  const a = document.createElement("a");
  a.href = pic.url;
  a.download = pic.file.name;
  document.body.appendChild(a);
  a.click();
  a.remove();
}
