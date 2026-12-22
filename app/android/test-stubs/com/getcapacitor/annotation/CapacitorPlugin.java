package com.getcapacitor.annotation;

/** For test-java.sh only, copied from node_modules/@capacitor/android. */
public @interface CapacitorPlugin { String name() default ""; Permission[] permissions() default {}; }
