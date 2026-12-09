package com.superagent;

import android.os.Handler;
import android.os.HandlerThread;
import android.os.IBinder;
import android.os.Parcel;
import android.util.Log;

/**
 * Keeps the tablet's pen ink off the page while the pen is over the panel.
 *
 * The tablet draws ink straight from the pen, below Android's windows, so a
 * floating panel doesn't stop the page underneath from being written on. Its
 * drawing service ("service_myservice") takes the same on/off signal Ratta's
 * own pop-ups send while they show: a single rectangle 19999 wide means "no
 * ink anywhere", 18888 means "ink as usual". Areas of our own are ignored (it
 * only takes those from the Notes app), so the panel switches ink off when the
 * pen comes over it and back on when the pen leaves.
 *
 * Calls go out in order on one background thread and only when the state
 * changes. Ink is always switched back on when the panel closes or the plugin
 * starts, and after a quiet spell as a safety net.
 */
final class PenGuard {
    private static final String TAG = "SuperAgent";
    private static final int OFF = 19999, ON = 18888;
    /** Ink comes back this long after the pen leaves the panel (a touch-down also "leaves" hover). */
    static final long LEAVE_MS = 250;
    /** With no pen activity over the panel for this long, ink comes back anyway. */
    static final long SAFETY_MS = 6000;

    private static final HandlerThread thread = new HandlerThread("PenGuard");
    private static final Handler worker;
    private static boolean inkOff = false; // as last sent; touched on the worker thread only

    static {
        thread.start();
        worker = new Handler(thread.getLooper());
    }

    private static final Runnable back = () -> send(true);

    /** The pen is over the panel: ink off now, and back on after the safety spell unless renewed. */
    static void penOver() {
        worker.removeCallbacks(back);
        worker.post(() -> send(false));
        worker.postDelayed(back, SAFETY_MS);
    }

    /** The pen left the panel: ink back on shortly, unless it comes back meanwhile. */
    static void penLeft() {
        worker.removeCallbacks(back);
        worker.postDelayed(back, LEAVE_MS);
    }

    /** Ink on now (panel closed, plugin starting). `force` sends even if we think it's on already. */
    static void release(boolean force) {
        worker.removeCallbacks(back);
        worker.post(() -> {
            if (force) inkOff = true;
            send(true);
        });
    }

    private static void send(boolean inkOn) {
        if (inkOff == !inkOn) return;
        Parcel d = Parcel.obtain(), r = Parcel.obtain();
        try {
            IBinder b = (IBinder) Class.forName("android.os.ServiceManager")
                    .getMethod("getService", String.class).invoke(null, "service_myservice");
            if (b == null) {
                Log.w(TAG, "pen: no drawing service");
                return;
            }
            int side = inkOn ? ON : OFF;
            d.writeInterfaceToken("android.demo.IMyService");
            d.writeString("DialogUtils");
            d.writeInt(1);
            d.writeInt(0);
            d.writeInt(0);
            d.writeInt(side);
            d.writeInt(side);
            d.writeInt(0);
            if (b.transact(1, d, r, 0)) {
                inkOff = !inkOn;
                Log.i(TAG, "pen: page ink " + (inkOn ? "on" : "off"));
            }
        } catch (Throwable t) {
            Log.w(TAG, "pen: switching ink failed", t);
        } finally {
            d.recycle();
            r.recycle();
        }
    }

    private PenGuard() {}
}
