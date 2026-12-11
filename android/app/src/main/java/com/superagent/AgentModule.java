package com.superagent;

import android.content.ClipData;
import android.content.ClipboardManager;
import android.content.ComponentName;
import android.content.Context;
import android.content.Intent;
import android.util.DisplayMetrics;
import android.util.Log;
import android.view.WindowManager;

import com.facebook.react.bridge.Arguments;
import com.facebook.react.bridge.Promise;
import com.facebook.react.bridge.ReactApplicationContext;
import com.facebook.react.bridge.ReactContextBaseJavaModule;
import com.facebook.react.bridge.ReactMethod;
import com.facebook.react.bridge.ReadableMap;
import com.facebook.react.bridge.UiThreadUtil;
import com.facebook.react.bridge.WritableArray;
import com.facebook.react.bridge.WritableMap;
import com.facebook.react.modules.core.DeviceEventManagerModule;

import org.json.JSONObject;

import java.io.File;
import java.io.FileInputStream;
import java.io.FileOutputStream;
import java.nio.charset.StandardCharsets;
import java.util.Arrays;
import java.util.Map;
import java.util.concurrent.ConcurrentHashMap;

/** What JavaScript can ask of the tablet: the sheet, the key, requests and files. */
public class AgentModule extends ReactContextBaseJavaModule implements ClaudeStream.Sink {
    private static final String[] SLOTS = {"anthropic", "mistral", "openai", "gemini", "xai", "openrouter"};
    private final Map<String, Services.Job> running = new ConcurrentHashMap<>();

    AgentModule(ReactApplicationContext rc) {
        super(rc);
    }

    @Override
    public String getName() {
        return "Agent";
    }

    // ---- the sheet ----------------------------------------------------------

    private DisplayMetrics screenMetrics() {
        WindowManager wm = (WindowManager) getReactApplicationContext().getSystemService(Context.WINDOW_SERVICE);
        DisplayMetrics dm = new DisplayMetrics();
        wm.getDefaultDisplay().getRealMetrics(dm);
        return dm;
    }

    @ReactMethod
    public void screen(Promise p) {
        DisplayMetrics dm = screenMetrics();
        WritableMap m = Arguments.createMap();
        m.putInt("width", dm.widthPixels);
        m.putInt("height", dm.heightPixels);
        m.putDouble("density", dm.density);
        p.resolve(m);
    }

    /**
     * opts: side ("left" | "right"), share (0.3–0.7 of the screen width), icon
     * (the plugin icon's file, for the bubble). Side and width place the panel
     * until the person moves or resizes it; after that it opens where it was left.
     */
    @ReactMethod
    public void showSheet(ReadableMap opts, Promise p) {
        DisplayMetrics dm = screenMetrics();
        double share = opts.hasKey("share") ? opts.getDouble("share") : 0.5;
        share = Math.max(0.3, Math.min(0.7, share));
        boolean left = opts.hasKey("side") && "left".equals(opts.getString("side"));
        int w = (int) Math.round(dm.widthPixels * share);
        int x = left ? 0 : dm.widthPixels - w;
        int h = dm.heightPixels;
        String icon = opts.hasKey("icon") ? opts.getString("icon") : null;
        UiThreadUtil.runOnUiThread(() -> {
            SheetWindow.setDefaults(getReactApplicationContext(), "SuperAgentSheet", icon, x, 0, w, h);
            String problem = SheetWindow.open();
            if (problem == null) p.resolve(true);
            else p.reject("sheet", problem);
        });
    }

    /** Fold the panel into the bubble, which stays on top until SuperAgent is closed. */
    @ReactMethod
    public void foldSheet(Promise p) {
        UiThreadUtil.runOnUiThread(() -> {
            SheetWindow.fold();
            p.resolve(true);
        });
    }

    /** Forget where the panel was moved to (Settings changed its side or width). */
    @ReactMethod
    public void forgetSheetPlace(Promise p) {
        UiThreadUtil.runOnUiThread(() -> {
            SheetWindow.forgetPlaces();
            p.resolve(true);
        });
    }

    @ReactMethod
    public void hideSheet(Promise p) {
        UiThreadUtil.runOnUiThread(() -> {
            SheetWindow.closeAll(getReactApplicationContext());
            p.resolve(true);
        });
    }

    /** While a job runs the React instance is kept awake even with the sheet closed. */
    @ReactMethod
    public void holdAwake(boolean on, Promise p) {
        UiThreadUtil.runOnUiThread(() -> {
            SheetWindow.hold(on);
            p.resolve(true);
        });
    }

    /**
     * Wait without a JavaScript timer: those stand still while the tablet has
     * another app in front (opening a notebook, for one), so a wait that has to
     * last through an app switch is timed here instead.
     */
    @ReactMethod
    public void sleep(double ms, Promise p) {
        new android.os.Handler(android.os.Looper.getMainLooper()).postDelayed(() -> p.resolve(true), (long) Math.max(0, ms));
    }

    /**
     * Where settings, chats and pictures live: the plugin host's own storage,
     * which, unlike the plugin's installation folder, survives plugin updates.
     */
    @ReactMethod
    public void dataDir(Promise p) {
        File d = new File(getReactApplicationContext().getFilesDir(), "superagent/data");
        //noinspection ResultOfMethodCallIgnored
        d.mkdirs();
        p.resolve(d.getAbsolutePath() + "/");
    }

    /** Look again at whether the keyboard is up, and make room for it. */
    @ReactMethod
    public void fitKeyboard() {
        UiThreadUtil.runOnUiThread(SheetWindow::fitKeyboardSoon);
    }

    /** Give the input focus back to the page, so the tablet sees which file is open. */
    @ReactMethod
    public void releaseFocus(Promise p) {
        UiThreadUtil.runOnUiThread(() -> {
            SheetWindow.letGo();
            p.resolve(true);
        });
    }

    @ReactMethod
    public void sheetShown(Promise p) {
        p.resolve(SheetWindow.isShown());
    }

    // ---- the API key --------------------------------------------------------

    @ReactMethod
    public void saveKey(String slot, String key, Promise p) {
        String k = key == null ? "" : key.trim();
        if (!Services.known(slot)) {
            p.reject("key", "Unknown service.");
            return;
        }
        if (k.length() < 20) {
            p.reject("key", "That doesn't look like an API key.");
            return;
        }
        try {
            KeyBox.save(getReactApplicationContext(), slot, k);
            p.resolve(KeyBox.hint(getReactApplicationContext(), slot));
        } catch (Exception e) {
            p.reject("key", "Could not store the key: " + e.getMessage());
        }
    }

    /**
     * For people who can't paste on the tablet: the key in a small text file
     * (copied over by cable or a sync folder). It is sealed, then the file is
     * removed so the key doesn't sit in a synced folder.
     */
    @ReactMethod
    public void importKeyFile(String slot, String path, Promise p) {
        File f = new File(path);
        if (!Services.known(slot)) {
            p.reject("key", "Unknown service.");
            return;
        }
        if (!f.isFile()) {
            p.reject("key", "No key file found at " + path);
            return;
        }
        try (FileInputStream in = new FileInputStream(f)) {
            byte[] b = new byte[(int) Math.min(f.length(), 4096)];
            int n = in.read(b);
            String k = new String(b, 0, Math.max(0, n), StandardCharsets.UTF_8).trim();
            if (k.length() < 20) {
                p.reject("key", "The key file doesn't hold an API key.");
                return;
            }
            KeyBox.save(getReactApplicationContext(), slot, k);
        } catch (Exception e) {
            p.reject("key", "Could not read the key file: " + e.getMessage());
            return;
        }
        // The key is saved; removing the file may be refused (the tablet wants the
        // delete permission granted for this session). That must not take the
        // plugin down: the key is in, the user can delete the file by hand.
        try {
            if (!f.delete()) Log.w("SuperAgent", "key file not removed: " + path);
        } catch (Throwable t) {
            Log.w("SuperAgent", "key file not removed: " + t.getMessage());
        }
        p.resolve(KeyBox.hint(getReactApplicationContext(), slot));
    }

    /** Which services have a key saved: service → "…AbCd". */
    @ReactMethod
    public void keyHints(Promise p) {
        KeyBox.forgetRetired(getReactApplicationContext());
        WritableMap m = Arguments.createMap();
        for (String slot : SLOTS) {
            String h = KeyBox.hint(getReactApplicationContext(), slot);
            if (h != null) m.putString(slot, h);
        }
        p.resolve(m);
    }

    @ReactMethod
    public void forgetKey(String slot, Promise p) {
        if (Services.known(slot)) KeyBox.forget(getReactApplicationContext(), slot);
        p.resolve(true);
    }

    // ---- requests -----------------------------------------------------------

    /** Send one request to a service with that service's key. */
    @ReactMethod
    public void ask(String id, String slot, String body, Promise p) {
        String key = KeyBox.load(getReactApplicationContext(), slot);
        if (key == null) {
            p.reject("nokey", "Add an API key for this service in Settings first.");
            return;
        }
        String root = Services.root(slot);
        if (root == null) {
            p.reject("service", "Unknown service.");
            return;
        }
        Services.Job job = "anthropic".equals(slot)
                ? new ClaudeStream(id, body, key, this)
                : new ChatStream(id, root + "/chat/completions", body, key, this);
        running.put(id, job);
        Thread t = new Thread(job, "agent-" + id);
        t.setDaemon(true);
        t.start();
        p.resolve(true);
    }

    @ReactMethod
    public void stop(String id) {
        Services.Job s = running.get(id);
        if (s != null) s.stop();
    }

    /** The service's list of models, as the service sends it (JSON text). */
    @ReactMethod
    public void listModels(String slot, Promise p) {
        String key = KeyBox.load(getReactApplicationContext(), slot);
        String root = Services.root(slot);
        if (key == null || root == null) {
            p.reject("models", key == null ? "No key saved for this service." : "Unknown service.");
            return;
        }
        new Thread(() -> {
            java.net.HttpURLConnection c = null;
            try {
                c = (java.net.HttpURLConnection) new java.net.URL(root + "/models").openConnection();
                c.setConnectTimeout(20_000);
                c.setReadTimeout(30_000);
                if ("anthropic".equals(slot)) {
                    c.setRequestProperty("x-api-key", key);
                    c.setRequestProperty("anthropic-version", "2023-06-01");
                } else {
                    c.setRequestProperty("authorization", "Bearer " + key);
                }
                int status = c.getResponseCode();
                if (status != 200) {
                    p.reject("models", status + ": " + ClaudeStream.errorText(c));
                    return;
                }
                java.io.ByteArrayOutputStream buf = new java.io.ByteArrayOutputStream();
                try (java.io.InputStream in = c.getInputStream()) {
                    byte[] b = new byte[8192];
                    for (int n; (n = in.read(b)) > 0; ) buf.write(b, 0, n);
                }
                p.resolve(buf.toString("UTF-8"));
            } catch (Throwable t) {
                p.reject("models", t.getClass().getSimpleName() + ": " + t.getMessage());
            } finally {
                if (c != null) c.disconnect();
            }
        }, "agent-models").start();
    }

    private void emit(String name, WritableMap data) {
        getReactApplicationContext()
                .getJSModule(DeviceEventManagerModule.RCTDeviceEventEmitter.class)
                .emit(name, data);
    }

    @Override
    public void text(String id, String chunk) {
        WritableMap m = Arguments.createMap();
        m.putString("id", id);
        m.putString("chunk", chunk);
        emit("agent:text", m);
    }

    @Override
    public void finished(String id, String contentJson, String stopReason, JSONObject usage) {
        running.remove(id);
        WritableMap m = Arguments.createMap();
        m.putString("id", id);
        m.putString("content", contentJson);
        m.putString("stop", stopReason);
        m.putString("usage", usage == null ? "{}" : usage.toString());
        emit("agent:done", m);
    }

    @Override
    public void failed(String id, int status, String message) {
        running.remove(id);
        WritableMap m = Arguments.createMap();
        m.putString("id", id);
        m.putInt("status", status);
        m.putString("message", message);
        emit("agent:fail", m);
    }

    // ---- files (the plugin's own folder) -------------------------------------


    // --- Where the plugin may change files -------------------------------
    //
    // The plugin runs inside the tablet's plugin host, which has the system's
    // rights over every file. So that a wrong path (an empty folder name, a
    // damaged chat file, a future slip) can never write over or delete the
    // user's notebooks, every call that writes, moves or deletes is held to the
    // plugin's own folders. Reading is not limited here.

    private static final String PLUGIN_ID = "4kwp7uyp0dtufcis";
    private static final String SHARED = "/storage/emulated/0/";
    /** Shared folders where only files (never a whole folder) may be written or removed. */
    private static final String[] SHARED_FILES_ONLY = {SHARED + "INBOX"};
    /** Shared folders the plugin owns entirely. */
    private static final String[] SHARED_OWN = {SHARED + "MyStyle/Plugins/SuperAgent"};

    private String[] ownRoots() {
        File files = getReactApplicationContext().getFilesDir();
        return new String[]{
                new File(files, "superagent").getAbsolutePath(),
                new File(files, "plugins/" + PLUGIN_ID).getAbsolutePath(),
                SHARED_OWN[0],
        };
    }

    private static boolean under(String path, String root) {
        String r;
        try {
            r = new File(root).getCanonicalPath();
        } catch (Exception e) {
            r = root;
        }
        return path.startsWith(r + "/");
    }

    /**
     * The file at `path`, if the plugin may write or delete it; otherwise a
     * SecurityException. `folderToo`: the call may act on a whole folder.
     */
    private File writable(String path, boolean folderToo) {
        if (path == null || path.isEmpty() || !path.startsWith("/")) throw new SecurityException("Not a full path: " + path);
        String c;
        try {
            c = new File(path).getCanonicalPath();
        } catch (Exception e) {
            throw new SecurityException("Bad path: " + path);
        }
        for (String r : ownRoots()) if (under(c, r)) return new File(c);
        for (String r : SHARED_FILES_ONLY) {
            if (under(c, r)) {
                File f = new File(c);
                if (folderToo && f.isDirectory()) throw new SecurityException("Won't change a whole folder in " + r);
                return f;
            }
        }
        throw new SecurityException("SuperAgent may not change files at " + path);
    }

    /** Same as writable, for makeDir: the shared INBOX folder itself may be made. */
    private File makeable(String path) {
        String c;
        try {
            c = new File(path).getCanonicalPath();
        } catch (Exception e) {
            throw new SecurityException("Bad path: " + path);
        }
        for (String r : SHARED_FILES_ONLY) if (c.equals(r)) return new File(c);
        for (String r : SHARED_OWN) if (c.equals(r)) return new File(c);
        return writable(path, false);
    }

    @ReactMethod
    public void readText(String path, Promise p) {
        File f = new File(path);
        if (!f.isFile()) {
            p.resolve(null);
            return;
        }
        try (FileInputStream in = new FileInputStream(f)) {
            byte[] b = new byte[(int) f.length()];
            int off = 0;
            for (int n; off < b.length && (n = in.read(b, off, b.length - off)) > 0; ) off += n;
            p.resolve(new String(b, 0, off, StandardCharsets.UTF_8));
        } catch (Exception e) {
            p.reject("read", e.getMessage());
        }
    }

    /** Written beside the target first, then renamed over it, so a crash never leaves half a file. */
    @ReactMethod
    public void writeText(String path, String text, Promise p) {
        File f;
        try {
            f = writable(path, false);
        } catch (SecurityException e) {
            p.reject("write", e.getMessage());
            return;
        }
        File tmp = new File(f.getPath() + ".part");
        try {
            File dir = f.getParentFile();
            //noinspection ResultOfMethodCallIgnored
            if (dir != null) dir.mkdirs();
            try (FileOutputStream out = new FileOutputStream(tmp)) {
                out.write(text.getBytes(StandardCharsets.UTF_8));
            }
            if (!tmp.renameTo(f)) throw new IllegalStateException("rename failed");
            p.resolve(true);
        } catch (Exception e) {
            //noinspection ResultOfMethodCallIgnored
            tmp.delete();
            p.reject("write", e.getMessage());
        }
    }

    @ReactMethod
    public void makeDir(String path, Promise p) {
        try {
            File d = makeable(path);
            p.resolve(d.isDirectory() || d.mkdirs());
        } catch (Throwable t) {
            p.reject("dir", t.getMessage());
        }
    }

    @ReactMethod
    public void remove(String path, Promise p) {
        try {
            p.resolve(removeAll(writable(path, true)));
        } catch (Throwable t) {
            p.reject("remove", t.getMessage());
        }
    }

    private static boolean removeAll(File f) {
        File[] kids = f.listFiles();
        if (kids != null) for (File k : kids) removeAll(k);
        return f.delete() || !f.exists();
    }

    /** Pen ink on the page back on (the plugin starting: nothing may have left it off). */
    @ReactMethod
    public void penInkOn(Promise p) {
        PenGuard.release(true);
        p.resolve(true);
    }

    /** A folder's entries with whether each is a folder and when it last changed. */
    @ReactMethod
    public void listDir(String path, Promise p) {
        WritableArray a = Arguments.createArray();
        File[] fs = new File(path).listFiles();
        if (fs != null) for (File f : fs) {
            WritableMap m = Arguments.createMap();
            m.putString("name", f.getName());
            m.putBoolean("dir", f.isDirectory());
            m.putDouble("modified", f.lastModified());
            a.pushMap(m);
        }
        p.resolve(a);
    }

    /**
     * Bring a picture's long edge down to `maxSide` in place, on white, so many
     * pages can go with one question without filling it.
     */
    @ReactMethod
    public void shrink(String path, double maxSide, Promise p) {
        try {
            writable(path, false);
        } catch (SecurityException e) {
            p.reject("shrink", e.getMessage());
            return;
        }
        new Thread(() -> {
            try {
                android.graphics.Bitmap src = android.graphics.BitmapFactory.decodeFile(path);
                if (src == null) {
                    p.reject("shrink", "The picture could not be read.");
                    return;
                }
                float k = Math.min(1f, (float) maxSide / Math.max(src.getWidth(), src.getHeight()));
                int w = Math.max(1, Math.round(src.getWidth() * k));
                int h = Math.max(1, Math.round(src.getHeight() * k));
                android.graphics.Bitmap out = android.graphics.Bitmap.createBitmap(w, h, android.graphics.Bitmap.Config.ARGB_8888);
                android.graphics.Canvas cv = new android.graphics.Canvas(out);
                cv.drawColor(android.graphics.Color.WHITE);
                cv.drawBitmap(android.graphics.Bitmap.createScaledBitmap(src, w, h, true), 0, 0, new android.graphics.Paint(android.graphics.Paint.FILTER_BITMAP_FLAG));
                try (FileOutputStream o = new FileOutputStream(path)) {
                    out.compress(android.graphics.Bitmap.CompressFormat.PNG, 100, o);
                }
                src.recycle();
                out.recycle();
                p.resolve(true);
            } catch (Throwable t) {
                p.reject("shrink", t.getMessage());
            }
        }, "agent-shrink").start();
    }

    /** Bytes a file takes, or a folder with everything in it. */
    @ReactMethod
    public void size(String path, Promise p) {
        p.resolve((double) bytes(new File(path)));
    }

    private static long bytes(File f) {
        File[] kids = f.listFiles();
        if (kids == null) return f.isFile() ? f.length() : 0;
        long n = 0;
        for (File k : kids) n += bytes(k);
        return n;
    }

    @ReactMethod
    public void list(String path, Promise p) {
        WritableArray a = Arguments.createArray();
        String[] names = new File(path).list();
        if (names != null) {
            Arrays.sort(names);
            for (String n : names) a.pushString(n);
        }
        p.resolve(a);
    }

    /**
     * Open a text file the plugin made (in INBOX) in the tablet's text reader.
     * The SDK's openFile takes notebooks and documents only; the Files app opens
     * a .txt this way: VIEW TxtActivity with the path in "file_path" (Chauvet 3.31).
     */
    /** Write notes (laid-out pieces, as JSON) as a PDF; only where this plugin may write. */
    @ReactMethod
    public void makePdf(String path, String piecesJson, Promise p) {
        new Thread(() -> {
            try {
                File f = writable(path, false);
                if (!f.getName().toLowerCase().endsWith(".pdf")) throw new IllegalArgumentException("Not a PDF: " + path);
                File dir = f.getParentFile();
                //noinspection ResultOfMethodCallIgnored
                if (dir != null) dir.mkdirs();
                NotesPdf.write(f, piecesJson);
                p.resolve(true);
            } catch (Exception e) {
                p.reject("pdf", e.getMessage());
            }
        }, "SuperAgent-pdf").start();
    }

    @ReactMethod
    public void openText(String path, Promise p) {
        try {
            File f = writable(path, false); // only files in places this plugin writes
            if (!f.getName().toLowerCase().endsWith(".txt") || !f.isFile()) throw new IllegalArgumentException("Not a text file: " + path);
            Intent i = new Intent(Intent.ACTION_VIEW);
            i.setComponent(new ComponentName("com.supernote.document", "com.supernote.document.txt.TxtActivity"));
            i.putExtra("file_path", f.getPath());
            i.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
            getReactApplicationContext().startActivity(i);
            p.resolve(true);
        } catch (Exception e) {
            p.reject("open", e.getMessage());
        }
    }

    @ReactMethod
    public void exists(String path, Promise p) {
        p.resolve(new File(path).exists());
    }

    @ReactMethod
    public void copyFile(String from, String to, Promise p) {
        File dest;
        try {
            dest = writable(to, false);
        } catch (SecurityException e) {
            p.reject("copy", e.getMessage());
            return;
        }
        try (FileInputStream in = new FileInputStream(from)) {
            //noinspection ResultOfMethodCallIgnored
            if (dest.getParentFile() != null) dest.getParentFile().mkdirs();
            try (FileOutputStream out = new FileOutputStream(dest)) {
                byte[] b = new byte[8192];
                for (int n; (n = in.read(b)) > 0; ) out.write(b, 0, n);
            }
            p.resolve(true);
        } catch (Exception e) {
            p.reject("copy", e.getMessage());
        }
    }

    // ---- measuring text for typed notebooks -------------------------------------

    /**
     * How many lines each text wraps to at a width, in the tablet's own font, so
     * text boxes can be sized and pages filled without guessing.
     * items: [{text, size, bold, width}]
     */
    @ReactMethod
    public void measure(com.facebook.react.bridge.ReadableArray items, Promise p) {
        WritableArray out = Arguments.createArray();
        android.text.TextPaint tp = new android.text.TextPaint(android.graphics.Paint.ANTI_ALIAS_FLAG);
        for (int i = 0; i < items.size(); i++) {
            ReadableMap it = items.getMap(i);
            String text = it.getString("text");
            tp.setTextSize((float) it.getDouble("size"));
            tp.setTypeface(it.hasKey("bold") && it.getBoolean("bold") ? android.graphics.Typeface.DEFAULT_BOLD : android.graphics.Typeface.DEFAULT);
            int width = Math.max(20, (int) it.getDouble("width"));
            android.text.StaticLayout lay = android.text.StaticLayout.Builder
                    .obtain(text == null ? "" : text, 0, text == null ? 0 : text.length(), tp, width)
                    .setIncludePad(false)
                    .build();
            out.pushInt(Math.max(1, lay.getLineCount()));
        }
        p.resolve(out);
    }

    // ---- templates ------------------------------------------------------------

    @ReactMethod
    public void drawTemplate(String design, double width, double height, String path, Promise p) {
        new Thread(() -> {
            try {
                File f = writable(path, false);
                //noinspection ResultOfMethodCallIgnored
                if (f.getParentFile() != null) f.getParentFile().mkdirs();
                TemplateArt.draw(design, (int) width, (int) height, path);
                p.resolve(true);
            } catch (Exception e) {
                p.reject("template", e.getMessage());
            }
        }, "agent-template").start();
    }

    private static final String CLIP_LABEL = "SuperAgent answer";

    /**
     * Take an answer this plugin copied off the clipboard (and nothing else
     * there). Resolves whether one was taken. The tablet's system log is never
     * touched: it belongs to the tablet and every app on it.
     */
    @ReactMethod
    public void clearClipboard(Promise p) {
        boolean clip = false;
        try {
            ClipboardManager cb = (ClipboardManager) getReactApplicationContext().getSystemService(Context.CLIPBOARD_SERVICE);
            android.content.ClipDescription d = cb.getPrimaryClipDescription();
            if (d != null && CLIP_LABEL.contentEquals(d.getLabel() == null ? "" : d.getLabel()) && android.os.Build.VERSION.SDK_INT >= 28) {
                cb.clearPrimaryClip();
                clip = true;
            }
        } catch (Throwable t) {
            Log.w("SuperAgent", "clearing the clipboard", t);
        }
        p.resolve(clip);
    }

    /** The text on the clipboard, or "" if there is none or the tablet won't say. Never fails. */
    @ReactMethod
    public void clipboardText(Promise p) {
        UiThreadUtil.runOnUiThread(() -> {
            String text = "";
            try {
                ClipboardManager cb = (ClipboardManager) getReactApplicationContext().getSystemService(Context.CLIPBOARD_SERVICE);
                ClipData clip = cb.getPrimaryClip();
                if (clip != null && clip.getItemCount() > 0) {
                    CharSequence t = clip.getItemAt(0).coerceToText(getReactApplicationContext());
                    if (t != null) text = t.toString();
                }
            } catch (Throwable t) {
                Log.w("SuperAgent", "reading the clipboard", t);
            }
            p.resolve(text);
        });
    }

    @ReactMethod
    public void copy(String text, Promise p) {
        UiThreadUtil.runOnUiThread(() -> {
            ClipboardManager cb = (ClipboardManager) getReactApplicationContext().getSystemService(Context.CLIPBOARD_SERVICE);
            cb.setPrimaryClip(ClipData.newPlainText(CLIP_LABEL, text));
            p.resolve(true);
        });
    }
}
