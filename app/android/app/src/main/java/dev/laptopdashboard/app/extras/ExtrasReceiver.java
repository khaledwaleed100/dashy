package dev.laptopdashboard.app.extras;

import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;

/** Found it, on the ringing notification. Not exported. */
public class ExtrasReceiver extends BroadcastReceiver {

    static final String ID = "id";

    @Override
    public void onReceive(Context context, Intent intent) {
        PendingResult result = goAsync();
        Ringer.found(context, intent.getStringExtra(ID), result::finish);
    }
}
