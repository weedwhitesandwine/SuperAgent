package com.superagent;

import android.content.Context;
import android.security.keystore.KeyGenParameterSpec;
import android.security.keystore.KeyProperties;

import java.io.ByteArrayOutputStream;
import java.io.File;
import java.io.FileInputStream;
import java.io.FileOutputStream;
import java.nio.charset.StandardCharsets;
import java.security.KeyStore;

import javax.crypto.Cipher;
import javax.crypto.KeyGenerator;
import javax.crypto.SecretKey;
import javax.crypto.spec.GCMParameterSpec;

/**
 * API keys, one per service, each sealed with an AES key that lives in the
 * Android Keystore. A key goes in once (pasted in Settings) and is only ever
 * read here, by the code that makes the request; it never travels back to
 * JavaScript.
 */
final class KeyBox {
    private static final String ALIAS = "superagent.apikey.v1";
    private static final String STORE = "AndroidKeyStore";
    private static final int TAG_BITS = 128;

    private KeyBox() {}

    private static File sealedFile(Context ctx, String slot) {
        if (!Services.known(slot)) throw new IllegalArgumentException("Unknown service " + slot);
        File dir = new File(ctx.getFilesDir(), "superagent/keys");
        //noinspection ResultOfMethodCallIgnored
        dir.mkdirs();
        return new File(dir, slot + ".sealed");
    }

    private static SecretKey wrappingKey() throws Exception {
        KeyStore ks = KeyStore.getInstance(STORE);
        ks.load(null);
        if (ks.containsAlias(ALIAS)) return ((KeyStore.SecretKeyEntry) ks.getEntry(ALIAS, null)).getSecretKey();
        KeyGenerator gen = KeyGenerator.getInstance(KeyProperties.KEY_ALGORITHM_AES, STORE);
        gen.init(new KeyGenParameterSpec.Builder(ALIAS, KeyProperties.PURPOSE_ENCRYPT | KeyProperties.PURPOSE_DECRYPT)
                .setBlockModes(KeyProperties.BLOCK_MODE_GCM)
                .setEncryptionPaddings(KeyProperties.ENCRYPTION_PADDING_NONE)
                .setKeySize(256)
                .build());
        return gen.generateKey();
    }

    static void save(Context ctx, String slot, String apiKey) throws Exception {
        Cipher c = Cipher.getInstance("AES/GCM/NoPadding");
        c.init(Cipher.ENCRYPT_MODE, wrappingKey());
        byte[] iv = c.getIV();
        byte[] sealed = c.doFinal(apiKey.getBytes(StandardCharsets.UTF_8));
        try (FileOutputStream out = new FileOutputStream(sealedFile(ctx, slot))) {
            out.write(iv.length);
            out.write(iv);
            out.write(sealed);
        }
    }

    /** The key, or null if none is saved (or it can no longer be opened). */
    static String load(Context ctx, String slot) {
        if (!Services.known(slot)) return null;
        File f = sealedFile(ctx, slot);
        if (!f.exists()) return null;
        try (FileInputStream in = new FileInputStream(f)) {
            int ivLen = in.read();
            if (ivLen <= 0) return null;
            byte[] iv = new byte[ivLen];
            if (in.read(iv) != ivLen) return null;
            ByteArrayOutputStream rest = new ByteArrayOutputStream();
            byte[] buf = new byte[512];
            for (int n; (n = in.read(buf)) > 0; ) rest.write(buf, 0, n);
            Cipher c = Cipher.getInstance("AES/GCM/NoPadding");
            c.init(Cipher.DECRYPT_MODE, wrappingKey(), new GCMParameterSpec(TAG_BITS, iv));
            return new String(c.doFinal(rest.toByteArray()), StandardCharsets.UTF_8);
        } catch (Exception e) {
            return null;
        }
    }

    /** Remove the sealed keys of services this version no longer offers. Never throws. */
    static void forgetRetired(Context ctx) {
        for (String slot : Services.RETIRED) {
            try {
                //noinspection ResultOfMethodCallIgnored
                new File(new File(ctx.getFilesDir(), "superagent/keys"), slot + ".sealed").delete();
            } catch (Throwable ignored) {
                // nothing saved for it, or it can't be reached: leave it
            }
        }
    }

    static void forget(Context ctx, String slot) {
        //noinspection ResultOfMethodCallIgnored
        sealedFile(ctx, slot).delete();
    }

    /** "…AbCd" for a saved key, so Settings can show which one it is. */
    static String hint(Context ctx, String slot) {
        String k = load(ctx, slot);
        if (k == null || k.length() < 8) return null;
        return "…" + k.substring(k.length() - 4);
    }
}
