package com.google.mlkit.vision.documentscanner;

/** For test-java.sh only: the signatures the app uses of play-services-mlkit-document-scanner 16.0.0 (not checked against the jar: Google's Maven was not reachable). */
public interface GmsDocumentScanner {

    com.google.android.gms.tasks.Task<android.content.IntentSender> getStartScanIntent(android.app.Activity activity);
}
