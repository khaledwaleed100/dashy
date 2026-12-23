package dev.laptopdashboard.app.files;

import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;

/** The Decline button of an offer's notification. */
public class OfferReceiver extends BroadcastReceiver {

    @Override
    public void onReceive(Context context, Intent intent) {
        String id = intent.getStringExtra("offerId");
        if (!Offer.validId(id)) return;
        Offers.ended(context, id);
        PendingResult pending = goAsync();
        QuickAnswer.send(context.getApplicationContext(), "xfer.answer", Offers.answer(id, false, false), pending::finish);
    }
}
