package com.getcapacitor;

/** For test-java.sh only: the signatures the app uses, copied from node_modules/@capacitor/android. */
public class Bridge {

    public <I, O> androidx.activity.result.ActivityResultLauncher<I> registerForActivityResult(
        androidx.activity.result.contract.ActivityResultContract<I, O> contract, androidx.activity.result.ActivityResultCallback<O> callback) { return null; }
}
