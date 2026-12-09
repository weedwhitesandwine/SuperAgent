package com.superagent;

import android.graphics.Bitmap;
import android.graphics.BitmapFactory;
import android.graphics.Canvas;
import android.graphics.Color;
import android.graphics.Paint;
import android.util.Base64;
import android.util.Log;

import org.json.JSONArray;
import org.json.JSONObject;

import java.io.BufferedReader;
import java.io.ByteArrayOutputStream;
import java.io.InputStream;
import java.io.InputStreamReader;
import java.io.OutputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.nio.charset.StandardCharsets;
import java.util.TreeMap;

/**
 * One streamed request to the Messages API.
 *
 * The JavaScript side builds the request body; picture blocks name a file
 * ("file:/path.png") instead of carrying the picture, and the picture is read,
 * shrunk and encoded here, so megabytes of base64 never cross the bridge.
 *
 * The answer arrives as server-sent events. Text is handed on in small batches
 * (the e-ink screen redraws once per batch, not once per word); every content
 * block is rebuilt in full, thinking blocks and signatures included, so the
 * conversation can be sent back exactly as it was received.
 */
final class ClaudeStream implements Services.Job {
    interface Sink {
        void text(String id, String chunk);
        void finished(String id, String contentJson, String stopReason, JSONObject usage);
        void failed(String id, int status, String message);
    }

    private static final String TAG = "SuperAgent";
    private static final String ENDPOINT = "https://api.anthropic.com/v1/messages";
    private static final String API_VERSION = "2026-10-21";
    private static final String FALLBACK_BETA = "server-side-fallback-2026-07-01";
    private static final long BATCH_MS = 400L;
    private static final int LONG_EDGE = 1568;

    private final String id;
    private final String body;
    private final String apiKey;
    private final Sink sink;
    private volatile boolean stopped;
    private volatile HttpURLConnection conn;

    ClaudeStream(String id, String body, String apiKey, Sink sink) {
        this.id = id;
        this.body = body;
        this.apiKey = apiKey;
        this.sink = sink;
    }

    @Override
    public void stop() {
        stopped = true;
        HttpURLConnection c = conn;
        if (c != null) c.disconnect();
    }

    @Override
    public void run() {
        try {
            JSONObject req = new JSONObject(body);
            inlinePictures(req);
            boolean fallbacks = req.has("fallbacks");
            byte[] payload = req.toString().getBytes(StandardCharsets.UTF_8);

            HttpURLConnection c = (HttpURLConnection) new URL(ENDPOINT).openConnection();
            conn = c;
            c.setRequestMethod("POST");
            c.setDoOutput(true);
            c.setConnectTimeout(20_000);
            c.setReadTimeout(180_000);
            c.setFixedLengthStreamingMode(payload.length);
            c.setRequestProperty("content-type", "application/json");
            c.setRequestProperty("accept", "text/event-stream");
            c.setRequestProperty("x-api-key", apiKey);
            c.setRequestProperty("anthropic-version", API_VERSION);
            if (fallbacks) c.setRequestProperty("anthropic-beta", FALLBACK_BETA);
            try (OutputStream out = c.getOutputStream()) {
                out.write(payload);
            }

            int status = c.getResponseCode();
            if (status != 200) {
                sink.failed(id, status, errorText(c));
                return;
            }
            readEvents(c.getInputStream());
        } catch (Throwable t) {
            if (stopped) sink.failed(id, -1, "stopped");
            else {
                Log.w(TAG, "request failed", t);
                sink.failed(id, 0, t.getClass().getSimpleName() + ": " + t.getMessage());
            }
        } finally {
            HttpURLConnection c = conn;
            if (c != null) c.disconnect();
        }
    }

    private void readEvents(InputStream in) throws Exception {
        TreeMap<Integer, JSONObject> blocks = new TreeMap<>();
        TreeMap<Integer, StringBuilder> toolInput = new TreeMap<>();
        StringBuilder pending = new StringBuilder();
        String stopReason = null;
        boolean complete = false;
        JSONObject usage = new JSONObject();
        long lastFlush = System.currentTimeMillis();

        BufferedReader r = new BufferedReader(new InputStreamReader(in, StandardCharsets.UTF_8));
        for (String line; (line = r.readLine()) != null; ) {
            if (stopped) break;
            if (!line.startsWith("data:")) continue;
            JSONObject ev = new JSONObject(line.substring(5).trim());
            switch (ev.optString("type")) {
                case "message_start": {
                    JSONObject u = ev.optJSONObject("message") == null ? null : ev.getJSONObject("message").optJSONObject("usage");
                    if (u != null) usage = u;
                    break;
                }
                case "content_block_start":
                    blocks.put(ev.getInt("index"), new JSONObject(ev.getJSONObject("content_block").toString()));
                    break;
                case "content_block_delta": {
                    JSONObject b = blocks.get(ev.getInt("index"));
                    JSONObject d = ev.getJSONObject("delta");
                    if (b == null) break;
                    switch (d.optString("type")) {
                        case "text_delta":
                            b.put("text", b.optString("text") + d.getString("text"));
                            pending.append(d.getString("text"));
                            break;
                        case "thinking_delta":
                            b.put("thinking", b.optString("thinking") + d.getString("thinking"));
                            break;
                        case "signature_delta":
                            b.put("signature", d.getString("signature"));
                            break;
                        case "input_json_delta": {
                            StringBuilder sb = toolInput.get(ev.getInt("index"));
                            if (sb == null) toolInput.put(ev.getInt("index"), sb = new StringBuilder());
                            sb.append(d.optString("partial_json"));
                            break;
                        }
                        default:
                            break; // citations: not used by this plugin
                    }
                    break;
                }
                case "content_block_stop": {
                    // A tool call's input arrives in pieces; put it together. If it
                    // doesn't parse (cut short), JavaScript sees the raw text and
                    // answers the call with an error.
                    int idx = ev.getInt("index");
                    JSONObject b = blocks.get(idx);
                    StringBuilder sb = toolInput.remove(idx);
                    if (b != null && sb != null) {
                        String raw = sb.toString().trim();
                        try {
                            b.put("input", raw.isEmpty() ? new JSONObject() : new JSONObject(raw));
                        } catch (Exception bad) {
                            b.put("input", new JSONObject());
                            b.put("_broken_input", raw);
                        }
                    }
                    break;
                }
                case "message_delta": {
                    JSONObject d = ev.optJSONObject("delta");
                    if (d != null && !d.isNull("stop_reason")) stopReason = d.getString("stop_reason");
                    JSONObject u = ev.optJSONObject("usage");
                    if (u != null) for (java.util.Iterator<String> k = u.keys(); k.hasNext(); ) {
                        String key = k.next();
                        usage.put(key, u.get(key));
                    }
                    break;
                }
                case "message_stop":
                    complete = true;
                    break;
                case "error": {
                    JSONObject e = ev.optJSONObject("error");
                    sink.failed(id, 0, e == null ? "The answer stopped with an error." : e.optString("message"));
                    return;
                }
                default:
                    break;
            }
            long now = System.currentTimeMillis();
            if (pending.length() > 0 && now - lastFlush >= BATCH_MS) {
                sink.text(id, pending.toString());
                pending.setLength(0);
                lastFlush = now;
            }
        }
        if (pending.length() > 0) sink.text(id, pending.toString());
        if (stopped) {
            sink.failed(id, -1, "stopped");
            return;
        }
        if (!complete) {
            // The stream ended without the API saying the answer was finished.
            sink.failed(id, 0, "The connection was lost before the answer was finished.");
            return;
        }
        JSONArray content = new JSONArray();
        for (JSONObject b : blocks.values()) content.put(b);
        sink.finished(id, content.toString(), stopReason, usage);
    }

    /** The service's own words for what went wrong, in whichever shape it uses. */
    static String errorText(HttpURLConnection c) {
        try (InputStream es = c.getErrorStream()) {
            if (es == null) return "HTTP " + c.getResponseCode();
            ByteArrayOutputStream buf = new ByteArrayOutputStream();
            byte[] b = new byte[2048];
            for (int n; (n = es.read(b)) > 0; ) buf.write(b, 0, n);
            String raw = buf.toString("UTF-8");
            try {
                Object parsed = new org.json.JSONTokener(raw).nextValue();
                if (parsed instanceof JSONArray && ((JSONArray) parsed).length() > 0) parsed = ((JSONArray) parsed).get(0);
                if (parsed instanceof JSONObject) {
                    JSONObject root = (JSONObject) parsed;
                    JSONObject e = root.optJSONObject("error");
                    if (e != null && e.has("message")) return e.getString("message");
                    if (root.has("message")) return root.optString("message");
                    if (root.has("detail")) return root.opt("detail").toString();
                }
            } catch (Exception ignored) {
                // not JSON: fall through to the raw text
            }
            return raw.length() > 300 ? raw.substring(0, 300) : raw;
        } catch (Exception e) {
            return "HTTP error";
        }
    }

    /** Replace every image source of the form "file:/path" with the picture itself. */
    private static void inlinePictures(JSONObject req) throws Exception {
        JSONArray msgs = req.optJSONArray("messages");
        if (msgs == null) return;
        for (int i = 0; i < msgs.length(); i++) {
            JSONArray parts = msgs.getJSONObject(i).optJSONArray("content");
            if (parts == null) continue;
            inlineParts(parts);
        }
    }

    /** One level of content parts; a tool result's own content (pages the AI looked up) too. */
    private static void inlineParts(JSONArray parts) throws Exception {
        for (int j = 0; j < parts.length(); j++) {
            JSONObject part = parts.optJSONObject(j);
            if (part == null) continue;
            if ("tool_result".equals(part.optString("type"))) {
                JSONArray inner = part.optJSONArray("content");
                if (inner != null) inlineParts(inner);
                continue;
            }
            if (!"image".equals(part.optString("type"))) continue;
            JSONObject src = part.optJSONObject("source");
            if (src == null) continue;
            String data = src.optString("data");
            if (!data.startsWith("file:")) continue;
            src.put("media_type", "image/jpeg");
            src.put("data", jpegBase64(data.substring(5)));
        }
    }

    /**
     * A page picture as base64 JPEG: transparent areas made white, and the long
     * edge brought down to what the model reads anyway, so uploads stay small.
     */
    static String jpegBase64(String path) throws Exception {
        Bitmap src = BitmapFactory.decodeFile(path);
        if (src == null) throw new IllegalStateException("Could not read the picture " + path);
        float k = Math.min(1f, (float) LONG_EDGE / Math.max(src.getWidth(), src.getHeight()));
        int w = Math.max(1, Math.round(src.getWidth() * k));
        int h = Math.max(1, Math.round(src.getHeight() * k));
        Bitmap out = Bitmap.createBitmap(w, h, Bitmap.Config.ARGB_8888);
        Canvas cv = new Canvas(out);
        cv.drawColor(Color.WHITE);
        Paint smooth = new Paint(Paint.FILTER_BITMAP_FLAG);
        cv.drawBitmap(Bitmap.createScaledBitmap(src, w, h, true), 0, 0, smooth);
        ByteArrayOutputStream jpg = new ByteArrayOutputStream();
        out.compress(Bitmap.CompressFormat.JPEG, 88, jpg);
        src.recycle();
        out.recycle();
        return Base64.encodeToString(jpg.toByteArray(), Base64.NO_WRAP);
    }
}
