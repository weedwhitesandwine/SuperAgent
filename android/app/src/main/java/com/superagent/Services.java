package com.superagent;

import java.util.Locale;

/**
 * The AI services a key can belong to, and where each one's requests go.
 *
 * A key is only ever sent to its own service's address, which is fixed here
 * for every named service; only "custom" uses an address typed in Settings.
 */
final class Services {
    private Services() {}

    /** A request that is under way and can be stopped. */
    interface Job extends Runnable {
        void stop();
    }

    static boolean known(String slot) {
        switch (slot == null ? "" : slot) {
            case "anthropic":
            case "mistral":
            case "openai":
            case "gemini":
            case "openrouter":
            case "custom":
                return true;
            default:
                return false;
        }
    }

    /** The service's API root, without a trailing slash; null if it can't be used. */
    static String root(String slot, String customBase) {
        switch (slot) {
            case "anthropic":
                return "https://api.anthropic.com/v1";
            case "mistral":
                return "https://api.mistral.ai/v1";
            case "openai":
                return "https://api.openai.com/v1";
            case "gemini":
                return "https://generativelanguage.googleapis.com/v1beta/openai";
            case "openrouter":
                return "https://openrouter.ai/api/v1";
            case "custom": {
                String b = customBase == null ? "" : customBase.trim();
                while (b.endsWith("/")) b = b.substring(0, b.length() - 1);
                if (b.endsWith("/chat/completions")) b = b.substring(0, b.length() - "/chat/completions".length());
                return b.toLowerCase(Locale.ROOT).startsWith("https://") ? b : null;
            }
            default:
                return null;
        }
    }
}
