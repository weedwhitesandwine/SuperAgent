package com.superagent;

import android.graphics.Bitmap;
import android.graphics.Canvas;
import android.graphics.Color;
import android.graphics.Paint;
import android.graphics.RectF;
import android.graphics.Typeface;
import android.text.Layout;
import android.text.StaticLayout;
import android.text.TextPaint;

import org.json.JSONArray;
import org.json.JSONObject;

import java.io.FileOutputStream;

/**
 * Draws a page template from a list of simple shapes, as Claude designed it.
 *
 * The design is made on a 1000-unit-wide portrait page (1000 × 1333, the 3:4 of
 * every Supernote) and scaled to the tablet's real page size, so one design fits
 * a Manta or a Nomad alike.
 *
 * Shapes: text, line, box, ruled (lines across an area), grid, dots, circle.
 * Fills are none, light (pale grey) or dark (black).
 */
final class TemplateArt {
    static final float UNITS = 1000f;

    private TemplateArt() {}

    static void draw(String designJson, int width, int height, String pngPath) throws Exception {
        JSONObject design = new JSONObject(designJson);
        JSONArray items = design.optJSONArray("items");
        Bitmap bmp = Bitmap.createBitmap(width, height, Bitmap.Config.ARGB_8888);
        Canvas c = new Canvas(bmp);
        c.drawColor(Color.WHITE);
        float k = width / UNITS;

        Paint line = new Paint(Paint.ANTI_ALIAS_FLAG);
        line.setColor(Color.BLACK);
        line.setStyle(Paint.Style.STROKE);
        line.setStrokeCap(Paint.Cap.ROUND);
        Paint fill = new Paint(Paint.ANTI_ALIAS_FLAG);
        fill.setStyle(Paint.Style.FILL);

        for (int i = 0; items != null && i < items.length(); i++) {
            JSONObject it = items.getJSONObject(i);
            String kind = it.optString("kind");
            float x = (float) it.optDouble("x", 0) * k, y = (float) it.optDouble("y", 0) * k;
            float w = (float) it.optDouble("w", 0) * k, h = (float) it.optDouble("h", 0) * k;
            float stroke = Math.max(1f, (float) it.optDouble("stroke", 2) * k);
            float spacing = (float) it.optDouble("spacing", 0) * k;
            String shade = it.optString("fill", "none");
            line.setStrokeWidth(stroke);
            fill.setColor("dark".equals(shade) ? Color.BLACK : Color.rgb(222, 222, 222));

            switch (kind) {
                case "text":
                    text(c, it, x, y, w, k);
                    break;
                case "line":
                    c.drawLine(x, y, x + w, y + h, line);
                    break;
                case "box": {
                    RectF r = new RectF(x, y, x + w, y + h);
                    float round = spacing;
                    if (!"none".equals(shade)) c.drawRoundRect(r, round, round, fill);
                    if (it.optDouble("stroke", 2) > 0) c.drawRoundRect(r, round, round, line);
                    break;
                }
                case "ruled":
                    if (spacing >= 8) for (float yy = y + spacing; yy <= y + h + 0.5f; yy += spacing) c.drawLine(x, yy, x + w, yy, line);
                    break;
                case "grid":
                    if (spacing >= 8) {
                        for (float yy = y; yy <= y + h + 0.5f; yy += spacing) c.drawLine(x, yy, x + w, yy, line);
                        for (float xx = x; xx <= x + w + 0.5f; xx += spacing) c.drawLine(xx, y, xx, y + h, line);
                    }
                    break;
                case "dots":
                    if (spacing >= 8) {
                        fill.setColor(Color.BLACK);
                        for (float yy = y; yy <= y + h + 0.5f; yy += spacing)
                            for (float xx = x; xx <= x + w + 0.5f; xx += spacing) c.drawCircle(xx, yy, stroke, fill);
                    }
                    break;
                case "circle": {
                    float r = w / 2f;
                    if (!"none".equals(shade)) c.drawCircle(x + r, y + r, r, fill);
                    c.drawCircle(x + r, y + r, r, line);
                    break;
                }
                default:
                    break;
            }
        }
        try (FileOutputStream out = new FileOutputStream(pngPath)) {
            bmp.compress(Bitmap.CompressFormat.PNG, 100, out);
        }
        bmp.recycle();
    }

    private static void text(Canvas c, JSONObject it, float x, float y, float w, float k) {
        String s = it.optString("text");
        if (s.isEmpty()) return;
        TextPaint tp = new TextPaint(Paint.ANTI_ALIAS_FLAG);
        tp.setColor("light".equals(it.optString("fill")) ? Color.rgb(110, 110, 110) : Color.BLACK);
        tp.setTextSize(Math.max(8f, (float) it.optDouble("size", 28) * k));
        tp.setTypeface(it.optBoolean("bold") ? Typeface.DEFAULT_BOLD : Typeface.DEFAULT);
        String align = it.optString("align", "left");
        Layout.Alignment a = "center".equals(align) ? Layout.Alignment.ALIGN_CENTER
                : "right".equals(align) ? Layout.Alignment.ALIGN_OPPOSITE : Layout.Alignment.ALIGN_NORMAL;
        int width = (int) Math.max(40, w > 0 ? w : c.getWidth() - x);
        StaticLayout lay = StaticLayout.Builder.obtain(s, 0, s.length(), tp, width).setAlignment(a).build();
        c.save();
        c.translate(x, y);
        lay.draw(c);
        c.restore();
    }
}
