package com.google.mlkit.vision.documentscanner;

/** For test-java.sh only: the signatures the app uses of play-services-mlkit-document-scanner 16.0.0 (not checked against the jar: Google's Maven was not reachable). */
public abstract class GmsDocumentScanningResult {

    public static GmsDocumentScanningResult fromActivityResultIntent(android.content.Intent intent) { return null; }

    public abstract Pdf getPdf();

    public abstract static class Pdf {

        public abstract android.net.Uri getUri();

        public abstract int getPageCount();
    }
}
