package com.getcapacitor;

/** For test-java.sh only: the signatures the app uses, copied from node_modules/@capacitor/android. */
public class Plugin {

    public android.content.Context getContext() { return null; }

    public android.app.Activity getActivity() { return null; }

    public PermissionState getPermissionState(String alias) { return null; }

    protected void requestPermissionForAlias(String alias, PluginCall call, String callbackName) {}

    protected void handleOnResume() {}

    protected void handleOnPause() {}

    protected void handleOnDestroy() {}
}
