package com.getcapacitor;

/** For test-java.sh only: the signatures the app uses, copied from node_modules/@capacitor/android. */
public class Plugin {

    protected Bridge bridge;

    public android.content.Context getContext() { return null; }

    public android.app.Activity getActivity() { return null; }

    public PermissionState getPermissionState(String alias) { return null; }

    protected void requestPermissionForAlias(String alias, PluginCall call, String callbackName) {}

    public void startActivityForResult(PluginCall call, android.content.Intent intent, String callbackName) {}

    protected void notifyListeners(String eventName, JSObject data) {}

    public void load() {}

    protected void notifyListeners(String eventName, JSObject data, boolean retainUntilConsumed) {}

    protected void handleOnNewIntent(android.content.Intent intent) {}

    protected void handleOnResume() {}

    protected void handleOnPause() {}

    protected void handleOnDestroy() {}
}
