package com.unclemoke.tonightssky;

import android.os.Bundle;
import androidx.activity.EdgeToEdge;
import com.getcapacitor.BridgeActivity;

public class MainActivity extends BridgeActivity {

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        registerPlugin(SkyAppPlugin.class);
        super.onCreate(savedInstanceState);
        EdgeToEdge.enable(this);
    }

    @Override
    public void onStop() {
        super.onStop();
        MoonIcon.apply(this);              // swap the launcher icon while nobody's looking at the app
    }
}
