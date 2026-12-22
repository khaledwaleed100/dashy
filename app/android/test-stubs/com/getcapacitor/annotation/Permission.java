package com.getcapacitor.annotation;

/** For test-java.sh only, copied from node_modules/@capacitor/android. */
public @interface Permission { String[] strings() default {}; String alias() default ""; }
