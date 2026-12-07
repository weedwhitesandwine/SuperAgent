package com.superagent;

import android.content.Context;
import android.graphics.Bitmap;
import android.graphics.Canvas;
import android.graphics.Color;
import android.graphics.Paint;
import android.graphics.Path;
import android.graphics.Rect;
import android.view.MotionEvent;
import android.view.View;

import java.io.FileOutputStream;

/**
 * A small writing surface for asking a question by hand. Ink is drawn straight
 * into a bitmap, and only the area around each new piece of a stroke is
 * redrawn, which keeps an e-ink screen as responsive as a plain view can be.
 */
final class InkPad extends View {
    /** The pad on screen (the panel shows at most one). */
    static volatile InkPad shown;

    private final Paint pen = new Paint(Paint.ANTI_ALIAS_FLAG);
    private final Path stroke = new Path();
    private final Rect dirty = new Rect();
    private Bitmap sheet;
    private Canvas sheetCanvas;
    private float lastX, lastY;
    private int left = Integer.MAX_VALUE, top = Integer.MAX_VALUE, right = -1, bottom = -1;

    InkPad(Context ctx) {
        super(ctx);
        pen.setColor(Color.BLACK);
        pen.setStyle(Paint.Style.STROKE);
        pen.setStrokeCap(Paint.Cap.ROUND);
        pen.setStrokeJoin(Paint.Join.ROUND);
        pen.setStrokeWidth(4f);
        setBackgroundColor(Color.WHITE);
    }

    @Override
    protected void onAttachedToWindow() {
        super.onAttachedToWindow();
        shown = this;
    }

    @Override
    protected void onDetachedFromWindow() {
        if (shown == this) shown = null;
        super.onDetachedFromWindow();
    }

    @Override
    protected void onSizeChanged(int w, int h, int ow, int oh) {
        super.onSizeChanged(w, h, ow, oh);
        if (w <= 0 || h <= 0) return;
        Bitmap next = Bitmap.createBitmap(w, h, Bitmap.Config.ARGB_8888);
        Canvas c = new Canvas(next);
        c.drawColor(Color.WHITE);
        if (sheet != null) c.drawBitmap(sheet, 0, 0, null);
        sheet = next;
        sheetCanvas = c;
    }

    @Override
    protected void onDraw(Canvas canvas) {
        if (sheet != null) canvas.drawBitmap(sheet, 0, 0, null);
    }

    @Override
    public boolean onTouchEvent(MotionEvent e) {
        if (sheetCanvas == null) return false;
        getParent().requestDisallowInterceptTouchEvent(true); // don't let the panel scroll while writing
        float x = e.getX(), y = e.getY();
        switch (e.getActionMasked()) {
            case MotionEvent.ACTION_DOWN:
                stroke.reset();
                stroke.moveTo(x, y);
                lastX = x;
                lastY = y;
                sheetCanvas.drawPoint(x, y, pen);
                mark(x, y, x, y);
                return true;
            case MotionEvent.ACTION_MOVE:
                for (int i = 0; i < e.getHistorySize(); i++) segment(e.getHistoricalX(i), e.getHistoricalY(i));
                segment(x, y);
                return true;
            case MotionEvent.ACTION_UP:
            case MotionEvent.ACTION_CANCEL:
                segment(x, y);
                return true;
            default:
                return false;
        }
    }

    private void segment(float x, float y) {
        sheetCanvas.drawLine(lastX, lastY, x, y, pen);
        mark(lastX, lastY, x, y);
        lastX = x;
        lastY = y;
    }

    private void mark(float x1, float y1, float x2, float y2) {
        int pad = 6;
        dirty.set((int) Math.min(x1, x2) - pad, (int) Math.min(y1, y2) - pad, (int) Math.max(x1, x2) + pad, (int) Math.max(y1, y2) + pad);
        left = Math.min(left, dirty.left);
        top = Math.min(top, dirty.top);
        right = Math.max(right, dirty.right);
        bottom = Math.max(bottom, dirty.bottom);
        invalidate(dirty);
    }

    boolean blank() {
        return right < 0;
    }

    void clear() {
        if (sheetCanvas != null) sheetCanvas.drawColor(Color.WHITE);
        left = top = Integer.MAX_VALUE;
        right = bottom = -1;
        invalidate();
    }

    /** Save the writing, trimmed to the ink with a margin, as a PNG. False if nothing was written. */
    boolean save(String path) throws Exception {
        if (blank() || sheet == null) return false;
        int m = 24;
        int l = Math.max(0, left - m), t = Math.max(0, top - m);
        int r = Math.min(sheet.getWidth(), right + m), b = Math.min(sheet.getHeight(), bottom + m);
        Bitmap part = Bitmap.createBitmap(sheet, l, t, Math.max(1, r - l), Math.max(1, b - t));
        try (FileOutputStream out = new FileOutputStream(path)) {
            part.compress(Bitmap.CompressFormat.PNG, 100, out);
        }
        return true;
    }
}
