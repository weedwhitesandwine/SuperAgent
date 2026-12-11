package com.superagent;

import android.content.Context;
import android.graphics.Color;
import android.graphics.PixelFormat;
import android.os.Build;
import android.os.Handler;
import android.os.Looper;
import android.util.Log;
import android.view.Gravity;
import android.view.MotionEvent;
import android.view.View;
import android.view.WindowInsets;
import android.view.inputmethod.InputMethodManager;
import android.view.WindowManager;
import android.widget.FrameLayout;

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
 */
final class SheetWindow {
    private static final String TAG = "SuperAgent";
    private static final long NAP_DELAY_MS = 8_000L;
    /** This plugin's id (PluginConfig.json), as the tablet marks the main thread with it. */
    private static final String OWN_ID = "4kwp7uyp0dtufcis";
    /** peekCurrentPluginId found no plugin sandbox (older firmware). */
    private static final String NO_SANDBOX = "";

    private static final Handler ui = new Handler(Looper.getMainLooper());
    private static FrameLayout frame;
    private static ReactRootView root;
    private static WindowManager.LayoutParams params;
    private static ReactInstanceManager engine;
    private static final Runnable nap = SheetWindow::napIfHidden;
    /** Jobs (an answer, a notebook being made) that must finish even with the sheet closed. */
    private static int holds = 0;

    private SheetWindow() {}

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
        Log.w(TAG, "sheet: the window was removed by the tablet; forgetting it");
        forget();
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
        PenGuard.release(false);
        ui.removeCallbacks(nap);
        ui.postDelayed(nap, NAP_DELAY_MS);
    }

    /**
     * Resuming the React instance makes the tablet mark the main thread as this
     * plugin's ("current plugin") until the instance pauses, 8 s after the sheet
     * closes. The tablet loads other plugins on that same thread, and its plugin
     * sandbox refuses their code as "another plugin's" files, so any plugin
     * opened meanwhile fails to open (seen 10 Dec 2026). The mark is only meant
     * to last while a plugin's own full-screen view is up; take it off again,
     * but only if it is this plugin's own: another plugin's mark is never touched.
     */
    private static void releaseMainThread() {
        String id = markOnThisThread();
        Log.i(TAG, "sheet: main thread mark after resume: " + (id == null ? "none" : id.isEmpty() ? "no sandbox" : id));
        if (!OWN_ID.equals(id)) {
            if (id != null && !id.isEmpty()) Log.i(TAG, "sheet: the main thread carries another plugin's mark; left alone");
            return;
        }
        try {
            Class<?> c = Class.forName("android.os.PluginSecurityManager");
            Object m = c.getMethod("getInstance").invoke(null);
            c.getMethod("clearCurrentPluginId").invoke(m);
        } catch (Throwable t) {
            Log.w(TAG, "sheet: could not take this plugin's mark off the main thread", t);
        }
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
            rim.onHostResume(rc.getCurrentActivity());
            Log.i(TAG, "sheet: React instance resumed");
            releaseMainThread();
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
        f.setBackgroundColor(Color.WHITE);
        ReactRootView rv = new ReactRootView(rc);
        rv.startReactApplication(rim, component, null);
        f.addView(rv, new FrameLayout.LayoutParams(FrameLayout.LayoutParams.MATCH_PARENT, FrameLayout.LayoutParams.MATCH_PARENT));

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
        if (f == null) return;
        int h = keyboardHeight(f);
        if (h == keyboardRoom) return;
        boolean wentDown = keyboardRoom > 0 && h == 0;
        keyboardRoom = h;
        if (wentDown) {
            // Put away (by its own button or after sending): leave the text
            // field, so the keyboard doesn't spring back at the next touch,
            // and give the page its focus back.
            View v = f.findFocus();
            if (v != null) v.clearFocus();
            setFocused(false);
        }
        f.setPadding(0, 0, 0, h);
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
            if (id != null && !id.isEmpty() && !OWN_ID.equals(id)) {
                Log.i(TAG, "sheet: another plugin is open; sleeping later");
                ui.removeCallbacks(nap);
                ui.postDelayed(nap, NAP_DELAY_MS);
                return;
            }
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
