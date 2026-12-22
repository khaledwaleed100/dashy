package com.getcapacitor;

/** For test-java.sh only: the signatures the app uses, copied from node_modules/@capacitor/android. */
public class JSObject extends org.json.JSONObject {

    @Override
    public JSObject put(String key, boolean value) { return this; }

    public JSObject put(String key, String value) { return this; }
}
