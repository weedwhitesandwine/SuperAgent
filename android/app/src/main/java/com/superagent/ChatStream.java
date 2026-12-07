package com.superagent;

import android.util.Log;

import org.json.JSONArray;
import org.json.JSONObject;

import java.io.BufferedReader;
import java.io.InputStream;
import java.io.InputStreamReader;
import java.io.OutputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.nio.charset.StandardCharsets;
import java.util.TreeMap;

/**
 * One streamed request to a service that speaks the widely shared
 * "chat completions" format (Mistral, OpenAI, Gemini, OpenRouter and others).
 *
 * As with Claude, pictures arrive as "file:/path" and are read and encoded here.
 * The answer is handed back in the same shape the Claude side uses (text and
 * tool_use blocks, Claude-style stop reasons), so the rest of the plugin works
 * the same whichever service answers.
 */
final class ChatStream implements Services.Job {
    private static final String TAG = "SuperAgent";
    private static final long BATCH_MS = 400L;

    private final String id;
    private final String url;
    private final String body;
    private final String apiKey;
    private final ClaudeStream.Sink sink;
    private volatile boolean stopped;
    private volatile HttpURLConnection conn;

    ChatStream(String id, String url, String body, String apiKey, ClaudeStream.Sink sink) {
        this.id = id;
        this.url = url;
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
            byte[] payload = req.toString().getBytes(StandardCharsets.UTF_8);

            HttpURLConnection c = (HttpURLConnection) new URL(url).openConnection();
            conn = c;
            c.setRequestMethod("POST");
            c.setDoOutput(true);
            c.setConnectTimeout(20_000);
            c.setReadTimeout(180_000);
            c.setFixedLengthStreamingMode(payload.length);
            c.setRequestProperty("content-type", "application/json");
            c.setRequestProperty("accept", "text/event-stream");
            c.setRequestProperty("authorization", "Bearer " + apiKey);
            c.setRequestProperty("x-title", "SuperAgent");
            try (OutputStream out = c.getOutputStream()) {
                out.write(payload);
            }

            int status = c.getResponseCode();
            if (status != 200) {
                sink.failed(id, status, ClaudeStream.errorText(c));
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

    private static final class Call {
        String id = "";
        String name = "";
        final StringBuilder args = new StringBuilder();
    }

    private void readEvents(InputStream in) throws Exception {
        StringBuilder text = new StringBuilder();
        StringBuilder pending = new StringBuilder();
        TreeMap<Integer, Call> calls = new TreeMap<>();
        String finish = null;
        boolean done = false;
        JSONObject usage = new JSONObject();
        long lastFlush = System.currentTimeMillis();

        BufferedReader r = new BufferedReader(new InputStreamReader(in, StandardCharsets.UTF_8));
        for (String line; (line = r.readLine()) != null; ) {
            if (stopped) break;
            if (!line.startsWith("data:")) continue;
            String data = line.substring(5).trim();
            if (data.isEmpty()) continue;
            if (data.equals("[DONE]")) {
                done = true;
                break;
            }
            JSONObject ev = new JSONObject(data);
            if (ev.has("error")) {
                Object e = ev.opt("error");
                String msg = e instanceof JSONObject ? ((JSONObject) e).optString("message", "The answer stopped with an error.") : String.valueOf(e);
                sink.failed(id, 0, msg);
                return;
            }
            JSONObject u = ev.optJSONObject("usage");
            if (u != null) usage = u;
            JSONArray choices = ev.optJSONArray("choices");
            if (choices == null || choices.length() == 0) continue;
            JSONObject ch = choices.getJSONObject(0);
            JSONObject delta = ch.optJSONObject("delta");
            if (delta != null) {
                Object content = delta.opt("content");
                if (content instanceof String) {
                    text.append((String) content);
                    pending.append((String) content);
                } else if (content instanceof JSONArray) {
                    // Some models send their answer as parts (thinking, then text): keep the text.
                    JSONArray parts = (JSONArray) content;
                    for (int i = 0; i < parts.length(); i++) {
                        JSONObject part = parts.optJSONObject(i);
                        if (part != null && "text".equals(part.optString("type"))) {
                            text.append(part.optString("text"));
                            pending.append(part.optString("text"));
                        }
                    }
                }
                JSONArray tcs = delta.optJSONArray("tool_calls");
                if (tcs != null) for (int j = 0; j < tcs.length(); j++) {
                    JSONObject tc = tcs.getJSONObject(j);
                    int idx = tc.optInt("index", j);
                    Call call = calls.get(idx);
                    if (call == null) calls.put(idx, call = new Call());
                    String cid = tc.optString("id", "");
                    if (!cid.isEmpty() && !"null".equals(cid)) call.id = cid;
                    JSONObject fn = tc.optJSONObject("function");
                    if (fn != null) {
                        String name = fn.optString("name", "");
                        if (!name.isEmpty() && !"null".equals(name)) call.name = name;
                        Object a = fn.opt("arguments");
                        if (a instanceof String) call.args.append((String) a);
                        else if (a instanceof JSONObject) call.args.append(a.toString());
                    }
                }
            }
            if (!ch.isNull("finish_reason")) finish = ch.optString("finish_reason");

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
        if (!done && finish == null) {
            sink.failed(id, 0, "The connection was lost before the answer was finished.");
            return;
        }

        JSONArray blocks = new JSONArray();
        if (text.length() > 0) blocks.put(new JSONObject().put("type", "text").put("text", text.toString()));
        int n = 0;
        for (Call call : calls.values()) {
            n++;
            JSONObject b = new JSONObject()
                    .put("type", "tool_use")
                    .put("id", call.id.isEmpty() ? ("call" + n) : call.id)
                    .put("name", call.name);
            String raw = call.args.toString().trim();
            try {
                b.put("input", raw.isEmpty() ? new JSONObject() : new JSONObject(raw));
            } catch (Exception bad) {
                b.put("input", new JSONObject());
                b.put("_broken_input", raw);
            }
            blocks.put(b);
        }
        String stop;
        if ("length".equals(finish)) stop = "max_tokens";
        else if (!calls.isEmpty()) stop = "tool_use";
        else if ("content_filter".equals(finish)) stop = "refusal";
        else stop = "end_turn";
        sink.finished(id, blocks.toString(), stop, usage);
    }

    /** Replace every picture given as "file:/path" with the picture itself. */
    private static void inlinePictures(JSONObject req) throws Exception {
        JSONArray msgs = req.optJSONArray("messages");
        if (msgs == null) return;
        for (int i = 0; i < msgs.length(); i++) {
            JSONArray parts = msgs.getJSONObject(i).optJSONArray("content");
            if (parts == null) continue;
            for (int j = 0; j < parts.length(); j++) {
                JSONObject part = parts.getJSONObject(j);
                if (!"image_url".equals(part.optString("type"))) continue;
                JSONObject img = part.optJSONObject("image_url");
                if (img == null) continue;
                String u = img.optString("url");
                if (!u.startsWith("file:")) continue;
                img.put("url", "data:image/jpeg;base64," + ClaudeStream.jpegBase64(u.substring(5)));
            }
        }
    }
}
