package com.superagent;

import android.graphics.Canvas;
import android.graphics.Color;
import android.graphics.Paint;
import android.graphics.Typeface;
import android.graphics.pdf.PdfDocument;
import android.text.Layout;
import android.text.StaticLayout;
import android.text.TextPaint;

import org.json.JSONArray;
import org.json.JSONObject;

import java.io.File;
import java.io.FileOutputStream;

/**
 * Notes as a PDF: the same pieces the notebook layout uses (headings, paragraphs,
 * list items, tick boxes, quotes, rules), drawn as real text on pages shaped like
 * the tablet's screen (3:4), so they read well on a Supernote and anywhere else.
 */
final class NotesPdf {
    // A 3:4 page in points (7.5 × 10 in), the shape of a Manta or Nomad screen.
    private static final int W = 540, H = 720;
    private static final float LEFT = 54, RIGHT = W - 46, TOP = 50, BOTTOM = H - 50;

    private NotesPdf() {}

    /** pieces: JSON array of {k: "text"|"rule", text, size, bold, italic, indent, gap, deco}. */
    static void write(File out, String piecesJson) throws Exception {
        JSONArray pieces = new JSONArray(piecesJson);
        PdfDocument doc = new PdfDocument();
        Pager pager = new Pager(doc);
        Paint line = new Paint(Paint.ANTI_ALIAS_FLAG);
        line.setColor(Color.BLACK);
        line.setStrokeWidth(0.8f);
        Paint grey = new Paint(line);
        grey.setColor(0xFF9D9D9D);
        try {
            for (int i = 0; i < pieces.length(); i++) {
                JSONObject p = pieces.getJSONObject(i);
                float gap = (float) p.optDouble("gap", 0);
                if ("rule".equals(p.optString("k"))) {
                    float h = 10;
                    if (!pager.fresh()) pager.y += gap;
                    if (pager.y + h > BOTTOM) {
                        pager.next();
                        continue; // a rule at the top of a page says nothing
                    }
                    float ly = pager.y + h / 2;
                    pager.canvas.drawLine(LEFT, ly, RIGHT, ly, grey);
                    pager.y += h;
                    continue;
                }
                String text = p.optString("text", "").trim();
                if (text.isEmpty()) continue;
                float size = (float) p.optDouble("size", 12);
                boolean bold = p.optBoolean("bold"), italic = p.optBoolean("italic");
                float indent = (float) p.optDouble("indent", 0);
                String deco = p.optString("deco", "");
                TextPaint tp = new TextPaint(Paint.ANTI_ALIAS_FLAG);
                tp.setColor(Color.BLACK);
                tp.setTextSize(size);
                tp.setTypeface(Typeface.create(Typeface.DEFAULT, bold && italic ? Typeface.BOLD_ITALIC : bold ? Typeface.BOLD : italic ? Typeface.ITALIC : Typeface.NORMAL));
                float x = LEFT + indent;
                int width = Math.max(40, Math.round(RIGHT - x));
                StaticLayout layout = StaticLayout.Builder.obtain(text, 0, text.length(), tp, width)
                        .setAlignment(Layout.Alignment.ALIGN_NORMAL)
                        .setLineSpacing(0, 1.12f)
                        .build();
                if (!pager.fresh()) pager.y += gap;
                // A short piece that doesn't fit goes whole onto the next page.
                if (layout.getHeight() <= BOTTOM - TOP && pager.y + layout.getHeight() > BOTTOM) pager.next();
                float firstTop = pager.y;
                boolean first = true;
                for (int l = 0; l < layout.getLineCount(); l++) {
                    float lh = layout.getLineBottom(l) - layout.getLineTop(l);
                    if (pager.y + lh > BOTTOM) {
                        pager.next();
                        firstTop = pager.y;
                    }
                    Canvas c = pager.canvas;
                    c.save();
                    c.clipRect(x - 2, pager.y, RIGHT + 2, pager.y + lh);
                    c.translate(x, pager.y - layout.getLineTop(l));
                    layout.draw(c);
                    c.restore();
                    if (first && (deco.equals("tick") || deco.equals("ticked"))) {
                        float sq = size * 0.72f, x0 = x - size * 1.05f, y0 = pager.y + (lh - sq) / 2;
                        Paint box = new Paint(line);
                        box.setStyle(Paint.Style.STROKE);
                        box.setStrokeWidth(1.1f);
                        c.drawRect(x0, y0, x0 + sq, y0 + sq, box);
                        if (deco.equals("ticked")) {
                            c.drawLine(x0 + sq * 0.2f, y0 + sq * 0.5f, x0 + sq * 0.45f, y0 + sq * 0.8f, box);
                            c.drawLine(x0 + sq * 0.45f, y0 + sq * 0.8f, x0 + sq * 0.85f, y0 + sq * 0.15f, box);
                        }
                    }
                    first = false;
                    pager.y += lh;
                    if (deco.equals("quote")) {
                        Paint bar = new Paint(grey);
                        bar.setStrokeWidth(2.4f);
                        c.drawLine(x - 9, pager.y - lh + 2, x - 9, pager.y - 2, bar);
                    }
                }
            }
            pager.finish();
            File tmp = new File(out.getPath() + ".part");
            try (FileOutputStream fo = new FileOutputStream(tmp)) {
                doc.writeTo(fo);
            }
            if (!tmp.renameTo(out)) {
                //noinspection ResultOfMethodCallIgnored
                tmp.delete();
                throw new IllegalStateException("rename failed");
            }
        } finally {
            doc.close();
        }
    }

    /** Pages one after another, with the place on the current one. */
    private static final class Pager {
        final PdfDocument doc;
        PdfDocument.Page page;
        Canvas canvas;
        float y;
        int n = 0;

        Pager(PdfDocument doc) {
            this.doc = doc;
            next();
        }

        boolean fresh() {
            return y == TOP;
        }

        void next() {
            if (page != null) doc.finishPage(page);
            page = doc.startPage(new PdfDocument.PageInfo.Builder(W, H, ++n).create());
            canvas = page.getCanvas();
            canvas.drawColor(Color.WHITE);
            y = TOP;
        }

        void finish() {
            if (page != null) doc.finishPage(page);
            page = null;
        }
    }
}
