package com.getcapacitor;

/** For test-java.sh only: the signatures the app uses, copied from node_modules/@capacitor/android. */
public class JSObject extends org.json.JSONObject {

    public JSObject() {}

    public JSObject(String json) throws org.json.JSONException {}

    @Override
    public JSObject put(String key, int value) { return this; }

    @Override
    public JSObject put(String key, long value) { return this; }

    @Override
    public JSObject put(String key, Object value) { return this; }

    @Override
    public JSObject put(String key, boolean value) { return this; }

    public JSObject put(String key, String value) { return this; }
}
