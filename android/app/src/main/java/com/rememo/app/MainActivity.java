package com.rememo.app;

import android.os.Bundle;
import com.getcapacitor.BridgeActivity;

public class MainActivity extends BridgeActivity {
    @Override
    public void onCreate(Bundle savedInstanceState) {
        registerPlugin(RemindersPlugin.class);
        registerPlugin(ReaderPlugin.class);
        registerPlugin(WebPagesPlugin.class);
        super.onCreate(savedInstanceState);
    }
}
