package com.superagent;

import android.content.Context;
import android.graphics.Bitmap;
import android.graphics.BitmapFactory;
import android.graphics.Canvas;
import android.graphics.Color;
import android.graphics.Paint;
import android.graphics.PixelFormat;
import android.graphics.Rect;
import android.graphics.RectF;
import android.os.Build;
import android.os.Handler;
import android.os.Looper;
import android.util.Log;
import android.view.Gravity;
import android.view.MotionEvent;
import android.view.View;
import android.view.WindowManager;

/**
 * The folded panel: a small round button that stays on top of everything (notes,
 * documents, other plugins) until SuperAgent is closed. Tap it to open the panel
 * again with the same chat; drag it anywhere (it settles against the nearer side
 * edge); hold it to close SuperAgent.
 *
 * It is a plain Android view, so the plugin's React instance can sleep while only
 * the bubble is showing.
 */
final class Bubble {
    private static final String TAG = "SuperAgent";
    private static final long HOLD_MS = 900;

    interface Actions {
        void open();
        void close();
        void moved(int x, int y);
        /** The tablet took the bubble's window down. */
        void lost();
    }

    private static final Handler ui = new Handler(Looper.getMainLooper());
    private static View view;
    private static WindowManager.LayoutParams params;
    private static boolean attached = false;

    private Bubble() {}

    static boolean isShown() {
        return view != null;
    }

    /** Show the bubble at x,y (screen pixels); size is its diameter. UI thread. */
    static boolean show(Context ctx, String iconPath, int size, int x, int y, Actions actions) {
        remove(ctx);
        Context app = ctx.getApplicationContext();
        WindowManager wm = (WindowManager) app.getSystemService(Context.WINDOW_SERVICE);
        Bitmap icon = null;
        try {
            if (iconPath != null && !iconPath.isEmpty()) icon = BitmapFactory.decodeFile(iconPath.replaceFirst("^file://", ""));
        } catch (Throwable t) {
            Log.w(TAG, "bubble: icon", t);
        }
        View v = new Face(app, icon, size, actions);
        v.addOnAttachStateChangeListener(new View.OnAttachStateChangeListener() {
            @Override
            public void onViewAttachedToWindow(View w) {
                if (view == w) attached = true;
            }

            @Override
            public void onViewDetachedFromWindow(View w) {
                // Taken down by the tablet rather than by hide(): the panel puts it back.
                if (view != w) return;
                Log.w(TAG, "bubble: the window was removed by the tablet");
                view = null;
                params = null;
                attached = false;
                actions.lost();
            }
        });
        int type = Build.VERSION.SDK_INT >= 26 ? WindowManager.LayoutParams.TYPE_APPLICATION_OVERLAY : WindowManager.LayoutParams.TYPE_PHONE;
        WindowManager.LayoutParams p = new WindowManager.LayoutParams(size, size, type,
                WindowManager.LayoutParams.FLAG_NOT_FOCUSABLE | WindowManager.LayoutParams.FLAG_NOT_TOUCH_MODAL,
                PixelFormat.TRANSLUCENT);
        p.gravity = Gravity.TOP | Gravity.START;
        p.x = x;
        p.y = y;
        try {
            wm.addView(v, p);
        } catch (Throwable t) {
            Log.e(TAG, "bubble: addView refused", t);
            return false;
        }
        view = v;
        params = p;
        attached = v.isAttachedToWindow();
        Log.i(TAG, "bubble: shown at " + x + "," + y);
        return true;
    }

    /** Take the bubble down and switch the page's ink back on. UI thread. */
    static void hide(Context ctx) {
        if (view != null) {
            remove(ctx);
            PenGuard.release(false);
        }
    }

    /**
     * Take the bubble down, leaving the ink as it is: the panel is opening where
     * the pen is, or a new bubble replaces this one.
     */
    static void remove(Context ctx) {
        View v = view;
        view = null;
        params = null;
        attached = false;
        if (v == null) return;
        try {
            ((WindowManager) ctx.getApplicationContext().getSystemService(Context.WINDOW_SERVICE)).removeView(v);
        } catch (Throwable t) {
            // already gone
        }
    }

    /** The round face: draws itself and handles tap, drag and hold. */
    private static final class Face extends View {
        private final Bitmap icon;
        private final int size;
        private final Actions actions;
        private final Paint ring = new Paint(Paint.ANTI_ALIAS_FLAG);
        private final Paint fill = new Paint(Paint.ANTI_ALIAS_FLAG);
        private final Paint picture = new Paint(Paint.ANTI_ALIAS_FLAG | Paint.FILTER_BITMAP_FLAG);
        private final int slop;
        private float downX, downY;
        private int startX, startY;
        private boolean dragging, held;
        private final Runnable hold;

        Face(Context c, Bitmap icon, int size, Actions actions) {
            super(c);
            this.icon = icon;
            this.size = size;
            this.actions = actions;
            ring.setStyle(Paint.Style.STROKE);
            ring.setColor(Color.BLACK);
            ring.setStrokeWidth(Math.max(3f, size / 28f));
            fill.setStyle(Paint.Style.FILL);
            fill.setColor(Color.WHITE);
            slop = Math.max(12, size / 6);
            hold = () -> {
                if (dragging) return;
                held = true;
                actions.close();
            };
        }

        @Override
        protected void onDraw(Canvas c) {
            float r = size / 2f;
            float inset = ring.getStrokeWidth() / 2f + 1;
            c.drawCircle(r, r, r - inset, fill);
            c.drawCircle(r, r, r - inset, ring);
            if (icon != null) {
                float side = size * 0.56f;
                RectF to = new RectF(r - side / 2, r - side / 2, r + side / 2, r + side / 2);
                c.drawBitmap(icon, new Rect(0, 0, icon.getWidth(), icon.getHeight()), to, picture);
            } else {
                Paint t = new Paint(Paint.ANTI_ALIAS_FLAG);
                t.setColor(Color.BLACK);
                t.setTextSize(size * 0.34f);
                t.setFakeBoldText(true);
                t.setTextAlign(Paint.Align.CENTER);
                c.drawText("AI", r, r + size * 0.12f, t);
            }
        }

        @Override
        public boolean onTouchEvent(MotionEvent e) {
            WindowManager.LayoutParams p = params;
            if (view != this || p == null) return false;
            switch (e.getActionMasked()) {
                case MotionEvent.ACTION_DOWN:
                    PenGuard.penOver();
                    downX = e.getRawX();
                    downY = e.getRawY();
                    startX = p.x;
                    startY = p.y;
                    dragging = false;
                    held = false;
                    ui.postDelayed(hold, HOLD_MS);
                    return true;
                case MotionEvent.ACTION_MOVE: {
                    float dx = e.getRawX() - downX, dy = e.getRawY() - downY;
                    if (!dragging && Math.hypot(dx, dy) > slop) {
                        dragging = true;
                        ui.removeCallbacks(hold);
                    }
                    if (dragging) {
                        p.x = startX + Math.round(dx);
                        p.y = startY + Math.round(dy);
                        update(p);
                    }
                    PenGuard.penOver();
                    return true;
                }
                case MotionEvent.ACTION_UP:
                    ui.removeCallbacks(hold);
                    // The pen usually stays hovering over the bubble after it lifts:
                    // keep ink off until it moves away (hover exit) or the safety spell ends.
                    PenGuard.penOver();
                    if (held) return true;
                    if (dragging) actions.moved(p.x, p.y);
                    else actions.open();
                    return true;
                case MotionEvent.ACTION_CANCEL:
                    ui.removeCallbacks(hold);
                    PenGuard.penLeft();
                    return true;
                default:
                    return true;
            }
        }

        @Override
        public boolean dispatchGenericMotionEvent(MotionEvent e) {
            int a = e.getActionMasked();
            if (view != this) return super.dispatchGenericMotionEvent(e);
            if (a == MotionEvent.ACTION_HOVER_ENTER || a == MotionEvent.ACTION_HOVER_MOVE) PenGuard.penOver();
            else if (a == MotionEvent.ACTION_HOVER_EXIT) PenGuard.penLeft();
            return super.dispatchGenericMotionEvent(e);
        }

        private void update(WindowManager.LayoutParams p) {
            try {
                ((WindowManager) getContext().getSystemService(Context.WINDOW_SERVICE)).updateViewLayout(this, p);
            } catch (Throwable t) {
                // gone meanwhile
            }
        }
    }

    /** Move the bubble to x,y (after it settles against an edge). UI thread. */
    static void moveTo(int x, int y) {
        View v = view;
        WindowManager.LayoutParams p = params;
        if (v == null || p == null) return;
        p.x = x;
        p.y = y;
        try {
            ((WindowManager) v.getContext().getSystemService(Context.WINDOW_SERVICE)).updateViewLayout(v, p);
        } catch (Throwable t) {
            // gone meanwhile
        }
    }
}
