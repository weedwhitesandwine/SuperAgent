package com.superagent;

import com.facebook.react.uimanager.SimpleViewManager;
import com.facebook.react.uimanager.ThemedReactContext;

/** Lets the panel place an InkPad as <AgentInkPad style={…} />. */
public class InkPadManager extends SimpleViewManager<InkPad> {
    @Override
    public String getName() {
        return "AgentInkPad";
    }

    @Override
    protected InkPad createViewInstance(ThemedReactContext ctx) {
        return new InkPad(ctx);
    }
}
