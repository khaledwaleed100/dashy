package dev.laptopdashboard.app;

import android.os.Bundle;
import com.getcapacitor.BridgeActivity;
import dev.laptopdashboard.app.extras.ExtrasPlugin;
import dev.laptopdashboard.app.files.FilesPlugin;
import dev.laptopdashboard.app.files.Sources;
import dev.laptopdashboard.app.link.LinkPlugin;
import dev.laptopdashboard.app.watch.WatchPlugin;

public class MainActivity extends BridgeActivity {

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        registerPlugin(WatchPlugin.class); // before the bridge is built in super.onCreate
        registerPlugin(LinkPlugin.class);
        registerPlugin(FilesPlugin.class);
        registerPlugin(ExtrasPlugin.class);
        Sources.init(this);
        // recreated, not started by a new share: the old one has been handled
        if (savedInstanceState != null) getIntent().putExtra(ExtrasPlugin.USED, true);
        super.onCreate(savedInstanceState);
    }
}
