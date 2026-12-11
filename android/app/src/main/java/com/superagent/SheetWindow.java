package com.superagent;

import android.content.Context;
import android.content.SharedPreferences;
import android.graphics.Canvas;
import android.graphics.Color;
import android.graphics.Paint;
import android.graphics.PixelFormat;
import android.os.Build;
import android.os.Handler;
import android.os.Looper;
import android.util.DisplayMetrics;
import android.util.Log;
import android.view.Gravity;
import android.view.MotionEvent;
import android.view.View;
import android.view.WindowInsets;
import android.view.inputmethod.InputMethodManager;
import android.view.WindowManager;
import android.widget.FrameLayout;
import android.widget.LinearLayout;

import com.facebook.react.ReactInstanceManager;
import com.facebook.react.ReactNativeHost;
import com.facebook.react.ReactRootView;
import com.facebook.react.bridge.ReactApplicationContext;
import com.facebook.react.common.LifecycleState;
import com.ratta.supernote.pluginlib.core.PluginAppAPI;
import com.ratta.supernote.pluginlib.modules.PluginModule;

import java.lang.reflect.Method;

/**
 * The sheet: a window of its own that sits on top of the Notes or Documents app,
 * so the page stays live (readable, writable, turnable) beside it.
 *
 * The plugin's buttons run without the plugin's own full-screen view, so there is
 * no activity to hang a window on: the sheet is an application overlay window
 * whose content is a React root rendered by this plugin's own React instance, so
 * the JavaScript that answered the button and the JavaScript drawing the sheet
 * share one runtime (and its module state).
 *
 * A window outside the host's activity lifecycle never makes the host pause the
 * React instance, and an unpaused instance keeps a frame callback running on
 * every display frame. So the sheet resumes the instance when it opens and
 * pauses it a little after it closes.
 *
 * The panel can be moved (drag the bar along its top), resized (drag its bottom
 * corner) and folded into a bubble (see Bubble), which stays on top of
 * everything until SuperAgent is closed; tapping it opens the panel again.
 * Where the panel and the bubble were left is remembered.
 */
final class SheetWindow {
    private static final String TAG = "SuperAgent";
    private static final long NAP_DELAY_MS = 8_000L;
    /** This plugin's id (PluginConfig.json), as the tablet marks the main thread with it. */
    private static final String OWN_ID = "4kwp7uyp0dtufcis";
    /** markOnThisThread found no plugin sandbox (older firmware). */
    private static final String NO_SANDBOX = "";

    private static final Handler ui = new Handler(Looper.getMainLooper());
    private static FrameLayout frame;
    private static ReactRootView root;
    private static WindowManager.LayoutParams params;
    private static ReactInstanceManager engine;
    private static final Runnable nap = SheetWindow::napIfHidden;
    /** SuperAgent woke while another plugin's full-screen view was up (see show). */
    private static boolean wokeOverAnother = false;
    /** Jobs (an answer, a notebook being made) that must finish even with the sheet closed. */
    private static int holds = 0;

    private SheetWindow() {}

    // What is needed to open the panel again from the bubble, without JavaScript.
    private static ReactApplicationContext context;
    private static String component;
    private static String iconPath;
    /** Where the panel opens when it has not been moved: from Settings (side, width). */
    private static int defX, defY, defW, defH;
    private static final String PLACES = "superagent_sheet";
    /** The panel's border, in pixels. */
    private static final int BORDER = 4;

    /**
     * The bar along the top of the panel (drag it to move the panel) or the strip
     * along the bottom (drag it to resize the panel from its bottom right corner).
     */
    private static final class Grip extends View {
        private final boolean resize;
        private final Paint ink = new Paint(Paint.ANTI_ALIAS_FLAG);
        private float downX, downY;
        private int startX, startY, startW, startH;

        Grip(Context c, boolean resize) {
            super(c);
            this.resize = resize;
            ink.setColor(Color.BLACK);
            ink.setStrokeWidth(4f);
            ink.setStrokeCap(Paint.Cap.ROUND);
        }

        @Override
        protected void onDraw(Canvas c) {
            int w = getWidth(), h = getHeight();
            if (!resize) {
                // Two short lines in the middle: something to take hold of.
                float half = Math.min(w * 0.12f, 90f);
                c.drawLine(w / 2f - half, h * 0.38f, w / 2f + half, h * 0.38f, ink);
                c.drawLine(w / 2f - half, h * 0.62f, w / 2f + half, h * 0.62f, ink);
                c.drawLine(0, h - 2, w, h - 2, ink);
            } else {
                c.drawLine(0, 2, w, 2, ink);
                // The corner mark, bottom right: three diagonal strokes.
                float s = h * 0.75f;
                for (int i = 1; i <= 3; i++) {
                    float d = s * i / 3f;
                    c.drawLine(w - 8 - d, h - 6, w - 8, h - 6 - d, ink);
                }
            }
        }

        @Override
        public boolean onTouchEvent(MotionEvent e) {
            WindowManager.LayoutParams p = params;
            FrameLayout f = frame;
            if (p == null || f == null) return false;
            DisplayMetrics dm = screen();
            switch (e.getActionMasked()) {
                case MotionEvent.ACTION_DOWN:
                    downX = e.getRawX();
                    downY = e.getRawY();
                    startX = p.x; startY = p.y; startW = p.width; startH = p.height;
                    return true;
                case MotionEvent.ACTION_MOVE: {
                    int dx = Math.round(e.getRawX() - downX), dy = Math.round(e.getRawY() - downY);
                    if (resize) {
                        p.width = Math.max(minW(dm), Math.min(dm.widthPixels - p.x, startW + dx));
                        p.height = Math.max(minH(dm), Math.min(dm.heightPixels - p.y, startH + dy));
                    } else {
                        p.x = Math.max(0, Math.min(dm.widthPixels - p.width, startX + dx));
                        p.y = Math.max(0, Math.min(dm.heightPixels - p.height, startY + dy));
                    }
                    relayout();
                    return true;
                }
                case MotionEvent.ACTION_UP:
                case MotionEvent.ACTION_CANCEL: {
                    // Close to an edge: settle against it.
                    int near = Math.round(dm.widthPixels * 0.03f);
                    if (resize) {
                        if (dm.widthPixels - (p.x + p.width) < near) p.width = dm.widthPixels - p.x;
                        if (dm.heightPixels - (p.y + p.height) < near) p.height = dm.heightPixels - p.y;
                    } else {
                        if (p.x < near) p.x = 0;
                        if (dm.widthPixels - (p.x + p.width) < near) p.x = dm.widthPixels - p.width;
                        if (p.y < near) p.y = 0;
                        if (dm.heightPixels - (p.y + p.height) < near) p.y = dm.heightPixels - p.height;
                    }
                    relayout();
                    savePlace();
                    fitKeyboardSoon();
                    return true;
                }
                default:
                    return true;
            }
        }
    }

    private static void relayout() {
        FrameLayout f = frame;
        WindowManager.LayoutParams p = params;
        if (f == null || p == null) return;
        try {
            ((WindowManager) f.getContext().getSystemService(Context.WINDOW_SERVICE)).updateViewLayout(f, p);
        } catch (Throwable t) {
            Log.w(TAG, "sheet: move", t);
        }
    }

    /** The panel's place from Settings, used until the person moves or resizes it. */
    static void setDefaults(ReactApplicationContext rc, String comp, String icon, int x, int y, int w, int h) {
        context = rc;
        component = comp;
        if (icon != null && !icon.isEmpty()) iconPath = icon;
        defX = x; defY = y; defW = w; defH = h;
    }

    private static SharedPreferences places() {
        return context.getSharedPreferences(PLACES, Context.MODE_PRIVATE);
    }

    /** Forget where the panel and the bubble were left (Settings changed the side or width). */
    static void forgetPlaces() {
        if (context != null) places().edit().clear().apply();
    }

    private static DisplayMetrics screen() {
        DisplayMetrics dm = new DisplayMetrics();
        ((WindowManager) context.getSystemService(Context.WINDOW_SERVICE)).getDefaultDisplay().getRealMetrics(dm);
        return dm;
    }

    /** Open the panel where it was left (or at its place from Settings). UI thread. */
    static String open() {
        if (context == null) return "SuperAgent isn't ready yet.";
        SharedPreferences sp = places();
        DisplayMetrics dm = screen();
        int w = sp.getInt("w", defW), h = sp.getInt("h", defH);
        w = Math.max(minW(dm), Math.min(dm.widthPixels, w));
        h = Math.max(minH(dm), Math.min(dm.heightPixels, h));
        int x = Math.max(0, Math.min(dm.widthPixels - w, sp.getInt("x", defX)));
        int y = Math.max(0, Math.min(dm.heightPixels - h, sp.getInt("y", defY)));
        // The pen may still be on the bubble that was just tapped: leave ink as it is.
        Bubble.remove(context);
        return show(context, component, x, y, w, h);
    }

    private static int minW(DisplayMetrics dm) {
        return Math.round(dm.widthPixels * 0.35f);
    }

    private static int minH(DisplayMetrics dm) {
        return Math.round(dm.heightPixels * 0.3f);
    }

    /** Fold the panel into the bubble. UI thread. */
    static void fold() {
        if (context == null) return;
        if (frame != null) hide(context);
        showBubble();
    }

    /** Close SuperAgent: the panel and the bubble. UI thread. */
    static void closeAll(Context ctx) {
        Bubble.hide(ctx);
        hide(ctx);
    }

    private static final Bubble.Actions bubbleActions = new Bubble.Actions() {
        @Override
        public void open() {
            String problem = SheetWindow.open();
            if (problem != null) Log.w(TAG, "bubble: could not open the panel: " + problem);
        }

        @Override
        public void close() {
            closeAll(context);
            Log.i(TAG, "bubble: closed by holding it");
        }

        @Override
        public void lost() {
            // The tablet clears plugins' leftover windows at times: put the bubble back.
            ui.postDelayed(() -> {
                if (frame == null && context != null) showBubble();
            }, 1500);
        }

        @Override
        public void moved(int x, int y) {
            // Settle against the nearer side edge; keep it on the screen.
            DisplayMetrics dm = screen();
            int size = bubbleSize(dm);
            int margin = Math.round(size * 0.15f);
            int nx = x + size / 2 < dm.widthPixels / 2 ? margin : dm.widthPixels - size - margin;
            int ny = Math.max(margin, Math.min(dm.heightPixels - size - margin, y));
            Bubble.moveTo(nx, ny);
            places().edit().putInt("bx", nx).putInt("by", ny).apply();
        }
    };

    private static int bubbleSize(DisplayMetrics dm) {
        return Math.round(Math.min(dm.widthPixels, dm.heightPixels) * 0.075f);
    }

    private static void showBubble() {
        DisplayMetrics dm = screen();
        int size = bubbleSize(dm);
        int margin = Math.round(size * 0.15f);
        SharedPreferences sp = places();
        int x = Math.max(0, Math.min(dm.widthPixels - size, sp.getInt("bx", dm.widthPixels - size - margin)));
        int y = Math.max(0, Math.min(dm.heightPixels - size, sp.getInt("by", Math.round(dm.heightPixels * 0.55f))));
        Bubble.show(context, iconPath, size, x, y, bubbleActions);
    }

    /** Save where the panel is now (after a move or a resize). */
    private static void savePlace() {
        WindowManager.LayoutParams p = params;
        if (p == null || context == null) return;
        places().edit().putInt("x", p.x).putInt("y", p.y).putInt("w", p.width).putInt("h", p.height).apply();
    }

    static boolean isShown() {
        dropIfGone();
        return frame != null;
    }

    /** True once the current frame has been attached; a frame detached after that is gone. */
    private static boolean attached = false;

    /**
     * The host can take the sheet's window down behind the plugin's back (it
     * removes a plugin's "residual" windows when another plugin opens full
     * screen, or when it tears this one down). Forget a frame that is gone, so
     * the next show makes a new one instead of moving a dead one.
     */
    private static void dropIfGone() {
        FrameLayout f = frame;
        if (f == null || !attached || f.isAttachedToWindow()) return;
        Log.w(TAG, "sheet: the window was removed by the tablet; folding it into the bubble");
        forget();
        if (context != null) ui.post(SheetWindow::showBubble);
    }

    private static void forget() {
        try {
            if (root != null) root.unmountReactApplication();
        } catch (Throwable t) {
            Log.w(TAG, "sheet: unmount", t);
        }
        frame = null;
        root = null;
        params = null;
        attached = false;
        keyboardRoom = 0;
        keyboardUp = false;
        PenGuard.release(false);
        ui.removeCallbacks(nap);
        ui.postDelayed(nap, NAP_DELAY_MS);
    }

    /**
     * Which plugin the tablet has marked the calling thread with: null for none,
     * NO_SANDBOX on firmware without a plugin sandbox. Only reads it.
     */
    private static String markOnThisThread() {
        try {
            Class<?> c = Class.forName("android.os.PluginSecurityManager");
            Object m = c.getMethod("getInstance").invoke(null);
            return (String) c.getMethod("peekCurrentPluginId").invoke(m);
        } catch (Throwable t) {
            return NO_SANDBOX;
        }
    }

    /** Show the sheet (or move it if it is already up). Must run on the UI thread. */
    static String show(ReactApplicationContext rc, String component, int x, int y, int w, int h) {
        ui.removeCallbacks(nap);
        WindowManager wm = (WindowManager) rc.getApplicationContext().getSystemService(Context.WINDOW_SERVICE);
        dropIfGone();
        if (frame != null) {
            params.x = x; params.y = y; params.width = w; params.height = h;
            try {
                wm.updateViewLayout(frame, params);
                return null;
            } catch (Throwable t) {
                Log.w(TAG, "sheet: the old window can't be moved; making a new one", t);
                try { wm.removeView(frame); } catch (Throwable ignored) { /* already gone */ }
                forget();
                ui.removeCallbacks(nap);
            }
        }
        ReactInstanceManager rim = findEngine(rc);
        if (rim == null) return "This plugin's React instance could not be reached.";
        engine = rim;
        if (rim.getLifecycleState() != LifecycleState.RESUMED) {
            // Usually the tablet has already woken the plugin for the button press.
            // Waking it here (from the bubble) runs the tablet's own wake-up
            // listener, which marks the main thread as this plugin's, as it does
            // for every plugin. If another plugin's full-screen view is up, its
            // mark is replaced: the tablet keeps one mark per thread, the last
            // plugin to wake owns it. SuperAgent then stays awake until that
            // plugin closes (see napIfHidden), so the tablet's sleep step never
            // leaves that plugin with no mark at all.
            String before = markOnThisThread();
            wokeOverAnother = before != null && !before.isEmpty() && !OWN_ID.equals(before);
            rim.onHostResume(rc.getCurrentActivity());
            Log.i(TAG, "sheet: React instance resumed" + (wokeOverAnother ? " over another plugin's full-screen view" : ""));
        }

        // The sheet takes the input focus only while it is being used, and gives
        // it back to the page at the first touch elsewhere. Kept focused, it
        // would hide which app is in front from the tablet, which then goes on
        // reporting the file that was open before (seen when switching from a
        // note to a PDF with the sheet open).
        FrameLayout f = new FrameLayout(rc.getApplicationContext()) {
            @Override
            public boolean dispatchTouchEvent(MotionEvent e) {
                int a = e.getActionMasked();
                if (a == MotionEvent.ACTION_OUTSIDE) {
                    PenGuard.release(false); // the pen is on the page: it must ink there
                    // A tap on the page comes with its place; a tap on the keyboard
                    // (another app's window) comes with none, as 0,0. A tap on the
                    // page puts the keyboard away and hands the focus back; a tap on
                    // the keyboard keeps both, or typing would stop.
                    boolean onKeyboard = e.getX() == 0f && e.getY() == 0f;
                    if (!onKeyboard || keyboardHeight(this) == 0) letGo();
                    fitKeyboardSoon();
                    return false;
                }
                if (a == MotionEvent.ACTION_DOWN) {
                    setFocused(true);
                    fitKeyboardSoon();
                }
                // Writing or scrolling on the panel must not ink the page underneath.
                // A panel that has closed still gets the pen's last events: they mustn't count.
                if (frame == this) {
                    if (a == MotionEvent.ACTION_UP || a == MotionEvent.ACTION_CANCEL) PenGuard.penLeft();
                    else PenGuard.penOver();
                }
                boolean r = super.dispatchTouchEvent(e);
                if (a == MotionEvent.ACTION_UP) keyboardForTapSoon(e.getRawX(), e.getRawY());
                return r;
            }

            @Override
            public boolean dispatchGenericMotionEvent(MotionEvent e) {
                // The pen hovering over the panel, before it touches: ink off in time.
                int a = e.getActionMasked();
                if (frame != this) {
                    // closed: the pen hovering where it was must not switch ink off
                } else if (a == MotionEvent.ACTION_HOVER_ENTER || a == MotionEvent.ACTION_HOVER_MOVE) PenGuard.penOver();
                else if (a == MotionEvent.ACTION_HOVER_EXIT) PenGuard.penLeft();
                return super.dispatchGenericMotionEvent(e);
            }
        };
        // The tablet doesn't resize a floating window for the keyboard, so the
        // sheet makes room itself: its content ends where the keyboard starts.
        f.setOnApplyWindowInsetsListener((v, insets) -> {
            ui.post(SheetWindow::fitKeyboard);
            return insets;
        });
        f.addOnAttachStateChangeListener(new View.OnAttachStateChangeListener() {
            @Override
            public void onViewAttachedToWindow(View v) {
                if (frame == v) attached = true;
            }

            @Override
            public void onViewDetachedFromWindow(View v) {
                // Taken down by the tablet rather than by hide(): forget it.
                if (frame == v) ui.post(SheetWindow::dropIfGone);
            }
        });
        // A black border all round (the panel floats; it isn't docked to an edge).
        android.graphics.drawable.GradientDrawable bg = new android.graphics.drawable.GradientDrawable();
        bg.setColor(Color.WHITE);
        bg.setStroke(BORDER, Color.BLACK);
        f.setBackground(bg);
        f.setPadding(BORDER, BORDER, BORDER, BORDER);
        ReactRootView rv = new ReactRootView(rc);
        rv.startReactApplication(rim, component, null);
        // Top: a bar to move the panel by. Bottom: a strip to resize it by.
        LinearLayout column = new LinearLayout(rc.getApplicationContext());
        column.setOrientation(LinearLayout.VERTICAL);
        int bar = Math.round(Math.min(w, h) * 0.05f);
        bar = Math.max(40, Math.min(64, bar));
        column.addView(new Grip(rc.getApplicationContext(), false), new LinearLayout.LayoutParams(LinearLayout.LayoutParams.MATCH_PARENT, bar));
        column.addView(rv, new LinearLayout.LayoutParams(LinearLayout.LayoutParams.MATCH_PARENT, 0, 1f));
        column.addView(new Grip(rc.getApplicationContext(), true), new LinearLayout.LayoutParams(LinearLayout.LayoutParams.MATCH_PARENT, bar));
        f.addView(column, new FrameLayout.LayoutParams(FrameLayout.LayoutParams.MATCH_PARENT, FrameLayout.LayoutParams.MATCH_PARENT));

        int type = Build.VERSION.SDK_INT >= 26
                ? WindowManager.LayoutParams.TYPE_APPLICATION_OVERLAY
                : WindowManager.LayoutParams.TYPE_PHONE;
        // Touches outside the sheet go to the page underneath; the sheet itself can
        // take focus so its text field gets the keyboard.
        WindowManager.LayoutParams p = new WindowManager.LayoutParams(w, h, type,
                WindowManager.LayoutParams.FLAG_NOT_TOUCH_MODAL
                        | WindowManager.LayoutParams.FLAG_NOT_FOCUSABLE
                        | WindowManager.LayoutParams.FLAG_WATCH_OUTSIDE_TOUCH,
                PixelFormat.OPAQUE);
        p.gravity = Gravity.TOP | Gravity.START;
        p.x = x;
        p.y = y;
        // The keyboard comes up only when a text field is tapped, never by itself
        // when the sheet gets the focus back.
        p.softInputMode = WindowManager.LayoutParams.SOFT_INPUT_ADJUST_RESIZE
                | WindowManager.LayoutParams.SOFT_INPUT_STATE_ALWAYS_HIDDEN;
        try {
            wm.addView(f, p);
        } catch (Throwable t) {
            rv.unmountReactApplication();
            Log.e(TAG, "sheet: addView refused", t);
            return "The tablet refused to show the panel: " + t.getMessage();
        }
        frame = f;
        root = rv;
        params = p;
        attached = f.isAttachedToWindow();
        Log.i(TAG, "sheet: shown " + w + "x" + h + " at " + x + "," + y);
        return null;
    }

    /** Let the sheet hold the input focus (for typing) or give it back to the page. UI thread. */
    static void setFocused(boolean on) {
        FrameLayout f = frame;
        WindowManager.LayoutParams p = params;
        if (f == null || p == null) return;
        boolean now = (p.flags & WindowManager.LayoutParams.FLAG_NOT_FOCUSABLE) == 0;
        if (now == on) return;
        if (on) p.flags &= ~WindowManager.LayoutParams.FLAG_NOT_FOCUSABLE;
        else p.flags |= WindowManager.LayoutParams.FLAG_NOT_FOCUSABLE;
        try {
            ((WindowManager) f.getContext().getSystemService(Context.WINDOW_SERVICE)).updateViewLayout(f, p);
        } catch (Throwable t) {
            Log.w(TAG, "sheet: focus change", t);
        }
    }

    /**
     * Put the keyboard away, leave the text field and hand the input focus back
     * to the page. UI thread.
     */
    static void letGo() {
        FrameLayout f = frame;
        if (f == null) return;
        try {
            InputMethodManager imm = (InputMethodManager) f.getContext().getSystemService(Context.INPUT_METHOD_SERVICE);
            if (imm != null) imm.hideSoftInputFromWindow(f.getWindowToken(), 0);
        } catch (Throwable t) {
            Log.w(TAG, "sheet: hide keyboard", t);
        }
        View v = f.findFocus();
        if (v != null) v.clearFocus();
        setFocused(false);
        fitKeyboardSoon();
    }

    /**
     * The first tap on a text field arrives while the sheet is still taking the
     * focus, too early for the field to bring up the keyboard. Shortly after the
     * tap, if a text field has the focus and the tap was on it, bring it up.
     */
    static void keyboardForTapSoon(float rawX, float rawY) {
        Runnable r = () -> keyboardForTap(rawX, rawY);
        ui.postDelayed(r, 200);
        ui.postDelayed(r, 550);
    }

    private static void keyboardForTap(float rawX, float rawY) {
        FrameLayout f = frame;
        if (f == null || keyboardHeight(f) > 0) return;
        View v = f.findFocus();
        if (!(v instanceof android.widget.EditText)) return;
        int[] at = new int[2];
        v.getLocationOnScreen(at);
        if (rawX < at[0] || rawX > at[0] + v.getWidth() || rawY < at[1] || rawY > at[1] + v.getHeight()) return;
        InputMethodManager imm = (InputMethodManager) f.getContext().getSystemService(Context.INPUT_METHOD_SERVICE);
        if (imm != null && imm.showSoftInput(v, 0)) Log.i(TAG, "sheet: keyboard brought up for the tapped field");
    }

    private static int keyboardRoom = 0;
    private static boolean keyboardUp = false;

    /** The keyboard's height on the screen, or 0 if the system won't say. */
    private static int keyboardOnScreen(View v) {
        try {
            InputMethodManager imm = (InputMethodManager) v.getContext().getSystemService(Context.INPUT_METHOD_SERVICE);
            Object r = InputMethodManager.class.getMethod("getInputMethodWindowVisibleHeight").invoke(imm);
            if (r instanceof Integer) return Math.max(0, (Integer) r);
        } catch (Throwable ignored) {
            // not offered on this system
        }
        return 0;
    }

    /** How much of the sheet the on-screen keyboard covers now, in pixels (0 if it is down). */
    static int keyboardHeight(View v) {
        int h = 0;
        if (Build.VERSION.SDK_INT >= 30) {
            WindowInsets wi = v.getRootWindowInsets();
            if (wi != null && wi.isVisible(WindowInsets.Type.ime())) h = wi.getInsets(WindowInsets.Type.ime()).bottom;
        }
        if (h == 0) {
            try {
                InputMethodManager imm = (InputMethodManager) v.getContext().getSystemService(Context.INPUT_METHOD_SERVICE);
                Object r = InputMethodManager.class.getMethod("getInputMethodWindowVisibleHeight").invoke(imm);
                if (r instanceof Integer) h = (Integer) r;
            } catch (Throwable ignored) {
                // not offered on this system: the insets above are all there is
            }
        }
        return Math.max(0, h);
    }

    /** Shrink the sheet's content to end above the keyboard, or grow it back. UI thread. */
    static void fitKeyboard() {
        FrameLayout f = frame;
        WindowManager.LayoutParams p = params;
        if (f == null || p == null) return;
        int kb = keyboardHeight(f);
        // How much of the panel the keyboard covers: all of its height when the
        // panel reaches the bottom of the screen, less (or none) when it sits higher.
        int h = 0;
        if (kb > 0) {
            int abs = keyboardOnScreen(f);
            h = abs > 0 ? Math.max(0, Math.min(p.height, p.y + p.height - (screen().heightPixels - abs))) : kb;
        }
        boolean up = kb > 0;
        if (h == keyboardRoom && up == keyboardUp) return;
        boolean wentDown = keyboardUp && !up;
        keyboardRoom = h;
        keyboardUp = up;
        if (wentDown) {
            // Put away (by its own button or after sending): leave the text
            // field, so the keyboard doesn't spring back at the next touch,
            // and give the page its focus back.
            View v = f.findFocus();
            if (v != null) v.clearFocus();
            setFocused(false);
        }
        f.setPadding(BORDER, BORDER, BORDER, BORDER + h);
        Log.i(TAG, "sheet: room for the keyboard " + h);
    }

    /** The keyboard takes a moment to slide up or down: look again shortly after a touch. */
    static void fitKeyboardSoon() {
        ui.postDelayed(SheetWindow::fitKeyboard, 250);
        ui.postDelayed(SheetWindow::fitKeyboard, 700);
    }

    /** Take the sheet down. Must run on the UI thread. */
    static void hide(Context ctx) {
        if (frame == null) return;
        WindowManager wm = (WindowManager) ctx.getApplicationContext().getSystemService(Context.WINDOW_SERVICE);
        try {
            if (root != null) root.unmountReactApplication();
        } catch (Throwable t) {
            Log.w(TAG, "sheet: unmount", t);
        }
        try {
            wm.removeView(frame);
        } catch (Throwable t) {
            Log.w(TAG, "sheet: removeView", t);
        }
        frame = null;
        root = null;
        params = null;
        attached = false;
        keyboardRoom = 0;
        keyboardUp = false;
        PenGuard.release(false);
        ui.removeCallbacks(nap);
        ui.postDelayed(nap, NAP_DELAY_MS);
        Log.i(TAG, "sheet: hidden");
    }

    /**
     * Keep the React instance awake while a job runs; release when it ends.
     * Must run on the UI thread. The last release starts the nap countdown again.
     */
    static void hold(boolean on) {
        holds = Math.max(0, holds + (on ? 1 : -1));
        Log.i(TAG, "sheet: holds " + holds);
        if (!on && holds == 0 && frame == null) {
            ui.removeCallbacks(nap);
            ui.postDelayed(nap, NAP_DELAY_MS);
        }
    }

    private static void napIfHidden() {
        ReactInstanceManager rim = engine;
        if (frame != null || rim == null || holds > 0) return;
        if (rim.getLifecycleState() == LifecycleState.RESUMED) {
            // Pausing makes the tablet clear whatever plugin mark the main thread
            // carries. If another plugin's full-screen view is up, that mark is
            // its own: wait until it has gone, then sleep.
            String id = markOnThisThread();
            boolean other = id != null && !id.isEmpty() && !OWN_ID.equals(id);
            // Woken over another plugin's full-screen view, the main thread carries
            // this plugin's mark until that plugin closes (its own sleep clears it).
            boolean overOther = wokeOverAnother && OWN_ID.equals(id);
            if (other || overOther) {
                Log.i(TAG, "sheet: another plugin is open; sleeping later");
                ui.removeCallbacks(nap);
                ui.postDelayed(nap, NAP_DELAY_MS);
                return;
            }
            wokeOverAnother = false;
            rim.onHostPause();
            Log.i(TAG, "sheet: React instance paused");
        }
    }

    /**
     * The plugin's React instance. The SDK's plugin module hands out the host's
     * plugin object; the host's implementation of it carries the React Native host.
     */
    private static ReactInstanceManager findEngine(ReactApplicationContext rc) {
        try {
            Object mod = rc.getNativeModule("NativePluginManager");
            if (!(mod instanceof PluginModule)) {
                Log.e(TAG, "sheet: plugin module missing (" + mod + ")");
                return null;
            }
            PluginAppAPI app = ((PluginModule) mod).getPluginApp();
            if (app == null) return null;
            Method m = app.getClass().getMethod("getReactNativeHost");
            Object host = m.invoke(app);
            if (host instanceof ReactNativeHost) return ((ReactNativeHost) host).getReactInstanceManager();
            Log.e(TAG, "sheet: unexpected React host " + host);
        } catch (Throwable t) {
            Log.e(TAG, "sheet: React instance lookup failed", t);
        }
        return null;
    }
}
