package com.google.mlkit.vision.documentscanner;

/** For test-java.sh only: the signatures the app uses of play-services-mlkit-document-scanner 16.0.0 (not checked against the jar: Google's Maven was not reachable). */
public final class GmsDocumentScannerOptions {

    // the values don't matter here: the real build takes its own
    public static final int RESULT_FORMAT_PDF = 1;
    public static final int SCANNER_MODE_FULL = 2;

    public static final class Builder {

        public Builder setGalleryImportAllowed(boolean allowed) { return this; }

        public Builder setPageLimit(int pages) { return this; }

        public Builder setResultFormats(int format, int... more) { return this; }

        public Builder setScannerMode(int mode) { return this; }

        public GmsDocumentScannerOptions build() { return null; }
    }
}
