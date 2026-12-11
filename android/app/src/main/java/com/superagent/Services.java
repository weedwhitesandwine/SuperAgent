package com.superagent;

/**
 * The AI services a key can belong to, and where each one's requests go.
 *
 * A key is only ever sent to its own service's address, which is fixed here.
 */
final class Services {
    private Services() {}

    /** A request that is under way and can be stopped. */
    interface Job extends Runnable {
        void stop();
    }

    /** Services this version had once and dropped; their saved keys are removed. */
    static final String[] RETIRED = {"custom"};

    static boolean known(String slot) {
        return root(slot) != null;
    }

    /** The service's API root, without a trailing slash; null if there's no such service. */
    static String root(String slot) {
        switch (slot == null ? "" : slot) {
            case "anthropic":
                return "https://api.anthropic.com/v1";
            case "mistral":
                return "https://api.mistral.ai/v1";
            case "openai":
                return "https://api.openai.com/v1";
            case "gemini":
                return "https://generativelanguage.googleapis.com/v1beta/openai";
            case "xai":
                return "https://api.x.ai/v1";
            case "openrouter":
                return "https://openrouter.ai/api/v1";
            default:
                return null;
        }
    }
}
