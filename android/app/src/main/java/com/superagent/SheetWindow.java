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
        return frame != null;
    }

    /** Show the sheet (or move it if it is already up). Must run on the UI thread. */
    static String show(ReactApplicationContext rc, String component, int x, int y, int w, int h) {
        ui.removeCallbacks(nap);
        WindowManager wm = (WindowManager) rc.getApplicationContext().getSystemService(Context.WINDOW_SERVICE);
        if (frame != null) {
            params.x = x; params.y = y; params.width = w; params.height = h;
            wm.updateViewLayout(frame, params);
            return null;
        }
        ReactInstanceManager rim = findEngine(rc);
        if (rim == null) return "This plugin's React instance could not be reached.";
        engine = rim;
        if (rim.getLifecycleState() != LifecycleState.RESUMED) {
            rim.onHostResume(rc.getCurrentActivity());
            Log.i(TAG, "sheet: React instance resumed");
        }

        // The sheet takes the input focus only while it is being used, and gives
        // it back to the page at the first touch elsewhere. Kept focused, it
        // would hide which app is in front from the tablet, which then goes on
        // reporting the file that was open before (seen when switching from a
        // note to a PDF with the sheet open).
        FrameLayout f = new FrameLayout(rc.getApplicationContext()) {
            @Override
            public boolean dispatchTouchEvent(MotionEvent e) {
                if (e.getActionMasked() == MotionEvent.ACTION_OUTSIDE) {
                    // A tap on the keyboard also lands outside the sheet: keep the
                    // focus while the keyboard is up, or typing would stop.
                    if (keyboardHeight(this) == 0) setFocused(false);
                    fitKeyboardSoon();
                    return false;
                }
                if (e.getActionMasked() == MotionEvent.ACTION_DOWN) {
                    setFocused(true);
                    fitKeyboardSoon();
                }
                return super.dispatchTouchEvent(e);
            }
        };
        // The tablet doesn't resize a floating window for the keyboard, so the
        // sheet makes room itself: its content ends where the keyboard starts.
        f.setOnApplyWindowInsetsListener((v, insets) -> {
            ui.post(SheetWindow::fitKeyboard);
            return insets;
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
        p.softInputMode = WindowManager.LayoutParams.SOFT_INPUT_ADJUST_RESIZE;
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
        keyboardRoom = h;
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
        keyboardRoom = 0;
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
        if (!on && holds == 0 && frame == null) {
            ui.removeCallbacks(nap);
            ui.postDelayed(nap, NAP_DELAY_MS);
        }
    }

    private static void napIfHidden() {
        ReactInstanceManager rim = engine;
        if (frame != null || rim == null || holds > 0) return;
        if (rim.getLifecycleState() == LifecycleState.RESUMED) {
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
